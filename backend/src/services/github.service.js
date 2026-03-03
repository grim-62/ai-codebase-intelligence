const path = require('path');
const fs = require('fs-extra');
const simpleGit = require('simple-git');
const mongoose = require('mongoose');

const logger = require('../config/logger');
const Repo = require('../models/Repo.model');
const Chunk = require('../models/Chunk.model');
const { parseRepositoryFiles } = require('./fileParser.service');
const { chunkRepositoryFiles, buildChunksForFiles } = require('./chunking.service');
const { embedRepoChunks } = require('./embedding.service');

const MAX_REPO_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB cap for safety

function sha256(content) {
  const crypto = require('crypto');
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

async function getHeadCommitHash(localPath) {
  const git = simpleGit({ baseDir: localPath });
  const head = await git.revparse(['HEAD']);
  return String(head).trim();
}

async function cloneOrUpdateRepo({ githubUrl, localPath }) {
  const gitDir = path.join(localPath, '.git');
  const exists = await fs.pathExists(gitDir);

  if (!exists) {
    const git = simpleGit();
    await fs.remove(localPath);
    await fs.ensureDir(path.dirname(localPath));
    await git.clone(githubUrl, localPath, ['--depth=1', '--single-branch', '--no-tags']);
    return;
  }

  const git = simpleGit({ baseDir: localPath });
  // Fetch latest snapshot shallowly and reset working tree to it
  await git.fetch(['--depth=1', '--no-tags', 'origin']);
  await git.reset(['--hard', 'FETCH_HEAD']);
  await git.clean('f', ['-d']);
}

async function computeDbFileHashes(repoId) {
  const repoObjectId = new mongoose.Types.ObjectId(repoId);
  const grouped = await Chunk.aggregate([
    { $match: { repoId: repoObjectId } },
    {
      $group: {
        _id: '$filePath',
        fileHash: { $first: '$fileHash' },
      },
    },
  ]);

  const map = new Map();
  grouped.forEach((row) => {
    map.set(row._id, row.fileHash || null);
  });
  return map;
}

function diffFiles({ parsedFiles, dbFileHashByPath }) {
  const fsPaths = new Set(parsedFiles.map((f) => f.filePath));
  const dbPaths = new Set(dbFileHashByPath.keys());

  const filesToAdd = [];
  const filesToUpdate = [];
  const filesUnchanged = [];

  for (const file of parsedFiles) {
    const fileHash = sha256(file.content || '');
    const dbHash = dbFileHashByPath.get(file.filePath);

    if (!dbPaths.has(file.filePath)) {
      filesToAdd.push(file);
      continue;
    }

    // If old chunks don't have fileHash yet, force update once.
    if (!dbHash || dbHash !== fileHash) {
      filesToUpdate.push(file);
      continue;
    }

    filesUnchanged.push(file);
  }

  const filesToDelete = [];
  for (const dbPath of dbPaths) {
    if (!fsPaths.has(dbPath)) {
      filesToDelete.push(dbPath);
    }
  }

  return { filesToAdd, filesToUpdate, filesToDelete, filesUnchanged };
}

async function cloneAndIndexRepo(repoId, githubUrl) {
  const repo = await Repo.findById(repoId);
  if (!repo) {
    throw new Error(`Repo not found: ${repoId}`);
  }

  const baseDir = path.resolve(__dirname, '../../tmp/repos');
  await fs.ensureDir(baseDir);

  const localPath = path.join(baseDir, String(repoId));

  try {
    await Repo.findByIdAndUpdate(repoId, { status: 'indexing', localPath });

    logger.info('Cloning repository', { repoId, githubUrl, localPath });
    await cloneOrUpdateRepo({ githubUrl, localPath });
    const headCommitHash = await getHeadCommitHash(localPath);

    const { files, totalSizeBytes } = await parseRepositoryFiles(localPath, {
      maxFileSizeBytes: 1 * 1024 * 1024,
      maxTotalSizeBytes: MAX_REPO_SIZE_BYTES,
      maxFiles: 10000,
    });

    logger.info('Repository parsed', {
      repoId,
      fileCount: files.length,
      totalSizeBytes,
    });

    const { stats } = await chunkRepositoryFiles(repoId, files);

    logger.info('Repository chunked', {
      repoId,
      totalChunks: stats.totalChunks,
      avgTokensPerChunk: stats.avgTokensPerChunk,
      maxTokens: stats.maxTokens,
    });

    await Repo.findByIdAndUpdate(repoId, {
      status: 'chunked',
      totalFiles: files.length,
      localPath,
      chunkCount: stats.totalChunks,
    });

    // Embedding phase
    await Repo.findByIdAndUpdate(repoId, {
      status: 'embedding',
    });

    const embeddingStats = await embedRepoChunks(repoId);

    logger.info('Repository embeddings completed', {
      repoId,
      totalEmbedded: embeddingStats.totalEmbedded,
      totalTokens: embeddingStats.totalTokens,
      elapsedMs: embeddingStats.elapsedMs,
      totalCostUsd: embeddingStats.totalCostUsd,
    });

    await Repo.findByIdAndUpdate(repoId, {
      status: 'ready',
      latestCommitHash: headCommitHash,
      lastSyncedAt: new Date(),
      lastEmbeddingTimeMs: embeddingStats.elapsedMs,
      totalEmbeddingTokens: embeddingStats.totalTokens,
      totalEmbeddingCostUsd: embeddingStats.totalCostUsd,
    });

    return files;
  } catch (err) {
    logger.error('Failed to clone/index repo', {
      repoId,
      githubUrl,
      error: err.message,
      code: err.code,
    });

    await Repo.findByIdAndUpdate(repoId, {
      status: 'failed',
    });

    throw err;
  }
}

async function syncRepoIncremental(repoId) {
  const repo = await Repo.findById(repoId);
  if (!repo) {
    throw new Error(`Repo not found: ${repoId}`);
  }

  const githubUrl = repo.githubUrl;
  const baseDir = path.resolve(__dirname, '../../tmp/repos');
  await fs.ensureDir(baseDir);
  const localPath = path.join(baseDir, String(repoId));

  try {
    await Repo.findByIdAndUpdate(repoId, { status: 'indexing', localPath });

    logger.info('Syncing repository', { repoId, githubUrl, localPath });
    await cloneOrUpdateRepo({ githubUrl, localPath });

    const headCommitHash = await getHeadCommitHash(localPath);
    if (repo.latestCommitHash && repo.latestCommitHash === headCommitHash) {
      logger.info('No new commits; skipping sync', { repoId, headCommitHash });
      await Repo.findByIdAndUpdate(repoId, { status: 'ready', lastSyncedAt: new Date() });
      return { skipped: true };
    }

    const { files, totalSizeBytes } = await parseRepositoryFiles(localPath, {
      maxFileSizeBytes: 1 * 1024 * 1024,
      maxTotalSizeBytes: MAX_REPO_SIZE_BYTES,
      maxFiles: 10000,
    });

    const dbFileHashByPath = await computeDbFileHashes(repoId);
    const { filesToAdd, filesToUpdate, filesToDelete, filesUnchanged } = diffFiles({
      parsedFiles: files,
      dbFileHashByPath,
    });

    logger.info('Sync diff computed', {
      repoId,
      headCommitHash,
      totalFiles: files.length,
      totalSizeBytes,
      toAdd: filesToAdd.length,
      toUpdate: filesToUpdate.length,
      toDelete: filesToDelete.length,
      unchanged: filesUnchanged.length,
    });

    // Deleted files: remove all chunks
    if (filesToDelete.length) {
      await Chunk.deleteMany({
        repoId: new mongoose.Types.ObjectId(repoId),
        filePath: { $in: filesToDelete },
      });
    }

    // Updated files: delete old chunks before inserting new ones
    if (filesToUpdate.length) {
      await Chunk.deleteMany({
        repoId: new mongoose.Types.ObjectId(repoId),
        filePath: { $in: filesToUpdate.map((f) => f.filePath) },
      });
    }

    const filesToProcess = [...filesToAdd, ...filesToUpdate];
    if (filesToProcess.length) {
      const newChunks = buildChunksForFiles(repoId, filesToProcess);
      await Chunk.insertMany(newChunks);

      await Repo.findByIdAndUpdate(repoId, { status: 'chunked' });
      await Repo.findByIdAndUpdate(repoId, { status: 'embedding' });
      const embeddingStats = await embedRepoChunks(repoId);
      await Repo.findByIdAndUpdate(repoId, {
        lastEmbeddingTimeMs: embeddingStats.elapsedMs,
        totalEmbeddingTokens: (repo.totalEmbeddingTokens || 0) + embeddingStats.totalTokens,
        totalEmbeddingCostUsd: (repo.totalEmbeddingCostUsd || 0) + embeddingStats.totalCostUsd,
      });
    }

    const chunkCount = await Chunk.countDocuments({ repoId: new mongoose.Types.ObjectId(repoId) });

    await Repo.findByIdAndUpdate(repoId, {
      status: 'ready',
      totalFiles: files.length,
      chunkCount,
      latestCommitHash: headCommitHash,
      lastSyncedAt: new Date(),
    });

    return {
      skipped: false,
      headCommitHash,
      toAdd: filesToAdd.length,
      toUpdate: filesToUpdate.length,
      toDelete: filesToDelete.length,
      chunkCount,
    };
  } catch (err) {
    logger.error('Failed to sync repo incrementally', {
      repoId,
      githubUrl: repo.githubUrl,
      error: err.message,
      code: err.code,
    });

    await Repo.findByIdAndUpdate(repoId, { status: 'failed' });
    throw err;
  }
}

module.exports = {
  cloneAndIndexRepo,
  syncRepoIncremental,
  MAX_REPO_SIZE_BYTES,
};


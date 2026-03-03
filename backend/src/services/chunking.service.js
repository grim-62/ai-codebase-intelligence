const crypto = require('crypto');

const Chunk = require('../models/Chunk.model');
const { countTokens } = require('../utils/tokenizer');
const logger = require('../config/logger');

const TARGET_MIN_TOKENS = 300;
const TARGET_MAX_TOKENS = 800;
const HARD_MAX_TOKENS = 1200;
const HARD_MAX_CHUNKS_PER_REPO = 20000;

function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function splitByLanguageBlocks(file) {
  const { language, content } = file;
  if (!content) return [];

  if (language === 'javascript' || language === 'typescript') {
    return splitJsTs(content);
  }
  if (language === 'python') {
    return splitPython(content);
  }
  if (language === 'markdown') {
    return splitMarkdown(content);
  }

  return splitGeneric(content);
}

function splitJsTs(content) {
  const lines = content.split('\n');
  const blocks = [];
  let current = [];

  const headerRegex =
    /^\s*(export\s+(default\s+)?(class|function|const|let|var)|class\s+\w+|function\s+\w+)/;

  for (const line of lines) {
    if (headerRegex.test(line) && current.length) {
      blocks.push(current.join('\n').trim());
      current = [line];
    } else {
      current.push(line);
    }
  }

  if (current.length) {
    blocks.push(current.join('\n').trim());
  }

  return blocks.filter(Boolean);
}

function splitPython(content) {
  const lines = content.split('\n');
  const blocks = [];
  let current = [];

  const headerRegex = /^\s*(def|class)\s+\w+/;

  for (const line of lines) {
    if (headerRegex.test(line) && current.length) {
      blocks.push(current.join('\n').trim());
      current = [line];
    } else {
      current.push(line);
    }
  }

  if (current.length) {
    blocks.push(current.join('\n').trim());
  }

  return blocks.filter(Boolean);
}

function splitMarkdown(content) {
  const lines = content.split('\n');
  const blocks = [];
  let current = [];

  const headingRegex = /^#{1,6}\s+/;

  for (const line of lines) {
    if (headingRegex.test(line) && current.length) {
      blocks.push(current.join('\n').trim());
      current = [line];
    } else {
      current.push(line);
    }
  }

  if (current.length) {
    blocks.push(current.join('\n').trim());
  }

  return blocks.filter(Boolean);
}

function splitGeneric(content) {
  return content.split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
}

function furtherSplitLargeBlock(block) {
  const paragraphs = block.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  const results = [];

  for (const para of paragraphs) {
    const tokens = countTokens(para);
    if (tokens <= HARD_MAX_TOKENS) {
      results.push(para);
      continue;
    }

    const approxTokensPerChar = 1 / 4;
    const maxChars = Math.floor(HARD_MAX_TOKENS / approxTokensPerChar);
    for (let i = 0; i < para.length; i += maxChars) {
      results.push(para.slice(i, i + maxChars));
    }
  }

  return results;
}

function buildChunksForFile(file, repoId) {
  const baseBlocks = splitByLanguageBlocks(file);
  const blocks = [];
  const fileHash = sha256(file.content || '');

  for (const block of baseBlocks) {
    const tokens = countTokens(block);
    if (tokens > 1500) {
      blocks.push(...furtherSplitLargeBlock(block));
    } else {
      blocks.push(block);
    }
  }

  const chunks = [];
  let current = '';
  let currentTokens = 0;

  for (const block of blocks) {
    const blockTokens = countTokens(block);

    if (!current) {
      if (blockTokens > HARD_MAX_TOKENS) {
        const split = furtherSplitLargeBlock(block);
        for (const s of split) {
          const t = countTokens(s);
          if (t <= HARD_MAX_TOKENS) {
            chunks.push(s);
          }
        }
        continue;
      }
      current = block;
      currentTokens = blockTokens;
      continue;
    }

    if (currentTokens + blockTokens > TARGET_MAX_TOKENS) {
      chunks.push(current);
      current = block;
      currentTokens = blockTokens;
    } else {
      current = `${current}\n\n${block}`;
      currentTokens += blockTokens;
    }

    if (currentTokens > HARD_MAX_TOKENS) {
      const split = furtherSplitLargeBlock(current);
      for (const s of split) {
        const t = countTokens(s);
        if (t <= HARD_MAX_TOKENS) {
          chunks.push(s);
        }
      }
      current = '';
      currentTokens = 0;
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.map((content) => {
    const tokenCount = countTokens(content);
    return {
      repoId,
      filePath: file.filePath,
      fileHash,
      language: file.language,
      content,
      tokenCount,
      hash: sha256(content),
      embedding: [],
    };
  });
}

function buildChunksForFiles(repoId, files) {
  const allChunks = [];

  for (const file of files) {
    const fileChunks = buildChunksForFile(file, repoId);
    allChunks.push(...fileChunks);

    if (allChunks.length > HARD_MAX_CHUNKS_PER_REPO) {
      const err = new Error('Repository exceeds maximum allowed chunk count');
      err.code = 'TOO_MANY_CHUNKS';
      throw err;
    }
  }

  return allChunks;
}

async function chunkRepositoryFiles(repoId, files) {
  const allChunks = buildChunksForFiles(repoId, files);

  if (!allChunks.length) {
    return {
      chunks: [],
      stats: {
        totalChunks: 0,
        avgTokensPerChunk: 0,
        maxTokens: 0,
      },
    };
  }

  const tokenCounts = allChunks.map((c) => c.tokenCount);
  const totalTokens = tokenCounts.reduce((sum, n) => sum + n, 0);
  const maxTokens = Math.max(...tokenCounts);
  const avgTokensPerChunk = totalTokens / allChunks.length;

  logger.info('Chunking stats', {
    repoId,
    totalChunks: allChunks.length,
    avgTokensPerChunk,
    maxTokens,
  });

  await Chunk.insertMany(allChunks);

  return {
    chunks: allChunks,
    stats: {
      totalChunks: allChunks.length,
      avgTokensPerChunk,
      maxTokens,
    },
  };
}

module.exports = {
  chunkRepositoryFiles,
  buildChunksForFile,
  buildChunksForFiles,
  TARGET_MIN_TOKENS,
  TARGET_MAX_TOKENS,
  HARD_MAX_TOKENS,
  HARD_MAX_CHUNKS_PER_REPO,
};


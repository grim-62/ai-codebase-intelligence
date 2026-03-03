const path = require('path');
const fs = require('fs-extra');

const DEFAULT_ALLOWED_EXTENSIONS = new Set([
  '.js',
  '.ts',
  '.jsx',
  '.tsx',
  '.py',
  '.java',
  '.go',
  '.md',
]);

const DEFAULT_IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next']);

function inferLanguage(extension) {
  switch (extension) {
    case '.js':
    case '.jsx':
      return 'javascript';
    case '.ts':
    case '.tsx':
      return 'typescript';
    case '.py':
      return 'python';
    case '.java':
      return 'java';
    case '.go':
      return 'go';
    case '.md':
      return 'markdown';
    default:
      return 'unknown';
  }
}

async function walkDirectory(rootDir, options, currentDir, files, state) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relativePath = path.relative(rootDir, fullPath);

    if (entry.isDirectory()) {
      if (DEFAULT_IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      // Safety: skip deeply nested node_modules-like patterns as well
      if (relativePath.includes(`node_modules${path.sep}`)) {
        continue;
      }

      await walkDirectory(rootDir, options, fullPath, files, state);
      continue;
    }

    const stats = await fs.stat(fullPath);

    if (stats.size > options.maxFileSizeBytes) {
      continue;
    }

    state.totalSizeBytes += stats.size;
    if (state.totalSizeBytes > options.maxTotalSizeBytes) {
      const err = new Error('Repository exceeds maximum allowed size');
      err.code = 'REPO_TOO_LARGE';
      throw err;
    }

    const ext = path.extname(entry.name).toLowerCase();
    if (!DEFAULT_ALLOWED_EXTENSIONS.has(ext)) {
      continue;
    }

    const content = await fs.readFile(fullPath, 'utf8');

    files.push({
      filePath: relativePath.replace(/\\/g, '/'),
      language: inferLanguage(ext),
      content,
      size: stats.size,
    });
  }
}

async function parseRepositoryFiles(rootDir, options = {}) {
  const effectiveOptions = {
    maxFileSizeBytes: options.maxFileSizeBytes || 1 * 1024 * 1024,
    maxTotalSizeBytes: options.maxTotalSizeBytes || 200 * 1024 * 1024,
    maxFiles: options.maxFiles || 10000,
  };

  const files = [];
  const state = { totalSizeBytes: 0 };

  await walkDirectory(rootDir, effectiveOptions, rootDir, files, state);

  if (files.length > effectiveOptions.maxFiles) {
    const err = new Error('Repository has too many files');
    err.code = 'TOO_MANY_FILES';
    throw err;
  }

  return {
    files,
    totalSizeBytes: state.totalSizeBytes,
  };
}

module.exports = {
  parseRepositoryFiles,
};


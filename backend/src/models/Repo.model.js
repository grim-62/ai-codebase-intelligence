const mongoose = require('mongoose');

const RepoSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    githubUrl: { type: String, required: true },
    localPath: { type: String },
    status: {
      type: String,
      enum: ['pending', 'indexing', 'chunked', 'embedding', 'ready', 'failed'],
      default: 'pending',
      index: true,
    },
    totalFiles: { type: Number, default: 0 },
    chunkCount: { type: Number, default: 0 },
    latestCommitHash: { type: String },
    lastSyncedAt: { type: Date },
    lastEmbeddingTimeMs: { type: Number, default: 0 },
    totalEmbeddingTokens: { type: Number, default: 0 },
    totalEmbeddingCostUsd: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Repo', RepoSchema);


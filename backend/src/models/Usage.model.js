const mongoose = require('mongoose');

const UsageSchema = new mongoose.Schema(
  {
    repoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Repo', required: true, index: true },
    question: { type: String, required: true },
    normalizedQuestion: { type: String },
    cacheKey: { type: String },
    cacheHit: { type: Boolean, default: false, index: true },
    model: { type: String },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    costPromptUsd: { type: Number, default: 0 },
    costCompletionUsd: { type: Number, default: 0 },
    costTotalUsd: { type: Number, default: 0 },
    // Backwards compatibility (older UI fields)
    estimatedCostUsd: { type: Number, default: 0 },
    responseTimeMs: { type: Number, default: 0 },
    retrievalTimeMs: { type: Number, default: 0 },
    llmTimeMs: { type: Number, default: 0 },
    contextTokens: { type: Number, default: 0 },
    sourcesCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

UsageSchema.index({ repoId: 1, createdAt: -1 });

module.exports = mongoose.model('Usage', UsageSchema);


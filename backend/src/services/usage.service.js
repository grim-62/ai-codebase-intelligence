const Usage = require('../models/Usage.model');
const { llmModel, llmPromptCostPer1kUsd, llmCompletionCostPer1kUsd } = require('../config/env');

function calculateCost({ promptTokens, completionTokens }) {
  const promptCostUsd = (Number(promptTokens || 0) / 1000) * llmPromptCostPer1kUsd;
  const completionCostUsd = (Number(completionTokens || 0) / 1000) * llmCompletionCostPer1kUsd;
  return {
    model: llmModel,
    promptCostUsd,
    completionCostUsd,
    totalCostUsd: promptCostUsd + completionCostUsd,
  };
}

async function recordUsage({
  repoId,
  question,
  normalizedQuestion,
  cacheKey,
  cacheHit,
  model,
  promptTokens,
  completionTokens,
  totalTokens,
  responseTimeMs,
  retrievalTimeMs,
  llmTimeMs,
  contextTokens,
  sourcesCount,
}) {
  const costs = calculateCost({ promptTokens, completionTokens });
  const usedModel = model || costs.model;

  return Usage.create({
    repoId,
    question,
    normalizedQuestion,
    cacheKey,
    cacheHit: Boolean(cacheHit),
    model: usedModel,
    promptTokens: promptTokens || 0,
    completionTokens: completionTokens || 0,
    totalTokens: totalTokens || 0,
    costPromptUsd: costs.promptCostUsd,
    costCompletionUsd: costs.completionCostUsd,
    costTotalUsd: costs.totalCostUsd,
    // Backwards-compat field for older UI; now equals real total cost.
    estimatedCostUsd: costs.totalCostUsd,
    responseTimeMs: responseTimeMs || 0,
    retrievalTimeMs: retrievalTimeMs || 0,
    llmTimeMs: llmTimeMs || 0,
    contextTokens: contextTokens || 0,
    sourcesCount: sourcesCount || 0,
  });
}

module.exports = {
  recordUsage,
  calculateCost,
};


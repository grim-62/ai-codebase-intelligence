const OpenAI = require('openai');

const Chunk = require('../models/Chunk.model');
const { countTokens } = require('../utils/tokenizer');
const logger = require('../config/logger');
const { openAiApiKey, openAiEmbeddingModel, embeddingDim, embeddingCostPer1kUsd } = require('../config/env');

if (!openAiApiKey) {
  // eslint-disable-next-line no-console
  console.warn('[embedding] OPENAI_API_KEY is not set; embedding calls will fail until configured.');
}

let cachedClient = null;
function getOpenAIClient() {
  if (cachedClient) return cachedClient;
  if (!openAiApiKey) {
    throw new Error('OPENAI_API_KEY is not configured');
  }
  cachedClient = new OpenAI({ apiKey: openAiApiKey });
  return cachedClient;
}

const DEFAULT_BATCH_SIZE = 50;

async function generateEmbeddingsBatch(texts) {
  const cleaned = texts.map((t) => (t || '').trim());
  const nonEmpty = cleaned.map((t, idx) => ({ text: t, idx })).filter((x) => x.text.length > 0);

  if (!nonEmpty.length) {
    return cleaned.map(() => null);
  }

  const inputs = nonEmpty.map((x) => x.text);

  const openai = getOpenAIClient();
  const response = await openai.embeddings.create({
    model: openAiEmbeddingModel,
    input: inputs,
  });

  const result = cleaned.map(() => null);

  response.data.forEach((item, i) => {
    const originalIdx = nonEmpty[i].idx;
    if (!item.embedding || item.embedding.length !== embeddingDim) {
      throw new Error(
        `Embedding dimension mismatch: expected ${embeddingDim}, got ${item.embedding?.length}`
      );
    }
    result[originalIdx] = item.embedding;
  });

  return {
    embeddings: result,
    usage: response.usage || null,
  };
}

async function generateEmbedding(text) {
  const res = await generateEmbeddingsBatch([text]);
  return res.embeddings[0];
}

async function embedRepoChunks(repoId, options = {}) {
  const batchSize = options.batchSize || DEFAULT_BATCH_SIZE;

  const startTime = Date.now();
  let totalEmbedded = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;

  // Find chunks that have not been embedded yet
  const query = { repoId, embeddedAt: { $exists: false } };

  // Simple paging loop
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const chunks = await Chunk.find(query)
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean();

    if (!chunks.length) {
      break;
    }

    const texts = chunks.map((c) => c.content || '');
    const tokenCounts = texts.map((t) => countTokens(t));
    const batchTokens = tokenCounts.reduce((sum, n) => sum + n, 0);

    const batchRes = await generateEmbeddingsBatch(texts);
    const embeddings = batchRes.embeddings;
    const apiTokens = Number(batchRes.usage?.total_tokens || 0);
    // Prefer API tokens if available, else fallback to tokenizer estimate.
    const usedTokens = apiTokens > 0 ? apiTokens : batchTokens;
    const batchCostUsd = (usedTokens / 1000) * embeddingCostPer1kUsd;

    const bulkOps = [];
    chunks.forEach((chunk, idx) => {
      const embedding = embeddings[idx];
      if (!embedding) {
        return;
      }

      bulkOps.push({
        updateOne: {
          filter: { _id: chunk._id },
          update: {
            $set: {
              embedding,
              embeddedAt: new Date(),
            },
          },
        },
      });
    });

    if (bulkOps.length) {
      await Chunk.bulkWrite(bulkOps);
    }

    totalEmbedded += bulkOps.length;
    totalTokens += usedTokens;
    totalCostUsd += batchCostUsd;

    logger.info('Embedded batch of chunks', {
      repoId,
      batchSize: bulkOps.length,
      batchTokens: usedTokens,
      totalEmbedded,
      totalTokens,
      batchCostUsd,
      totalCostUsd,
    });
  }

  const elapsedMs = Date.now() - startTime;

  logger.info('Embedding completed for repo', {
    repoId,
    totalEmbedded,
    totalTokens,
    elapsedMs,
    totalCostUsd,
  });

  return {
    totalEmbedded,
    totalTokens,
    elapsedMs,
    totalCostUsd,
  };
}

module.exports = {
  generateEmbedding,
  generateEmbeddingsBatch,
  embedRepoChunks,
};


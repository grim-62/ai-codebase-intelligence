const path = require('path');
const dotenv = require('dotenv');

const envPath = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: envPath });

const requiredVars = ['PORT', 'MONGO_URI'];

requiredVars.forEach((name) => {
  if (!process.env[name]) {
    // Do not throw here; allow app to start but log clearly.
    // Mongo connection code will fail fast if MONGO_URI is missing.
    // eslint-disable-next-line no-console
    console.warn(`[env] Missing expected environment variable: ${name}`);
  }
});

module.exports = {
  port: process.env.PORT || 5000,
  mongoUri: process.env.MONGO_URI,
  nodeEnv: process.env.NODE_ENV || 'development',
  openAiApiKey: process.env.OPENAI_API_KEY,
  openAiEmbeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
  embeddingDim: Number(process.env.EMBEDDING_DIM || '1536'),
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  queryCacheTtlSeconds: Number(process.env.QUERY_CACHE_TTL_SECONDS || '86400'),
  maxDailyQueriesPerRepo: Number(process.env.MAX_DAILY_QUERIES_PER_REPO || '500'),
  maxDailyCostUsdPerRepo: Number(process.env.MAX_DAILY_COST_USD_PER_REPO || '2'),
  llmModel: process.env.MODEL_NAME || process.env.LLM_MODEL || 'gpt-4o-mini',
  llmPromptCostPer1kUsd: Number(process.env.LLM_PROMPT_COST_PER_1K_USD || '0'),
  llmCompletionCostPer1kUsd: Number(process.env.LLM_COMPLETION_COST_PER_1K_USD || '0'),
  embeddingCostPer1kUsd: Number(process.env.EMBEDDING_COST_PER_1K_USD || '0'),
};


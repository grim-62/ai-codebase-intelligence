const crypto = require('crypto');
const IORedis = require('ioredis');

const logger = require('../config/logger');
const {
  redisUrl,
  queryCacheTtlSeconds,
  maxDailyQueriesPerRepo,
  maxDailyCostUsdPerRepo,
} = require('../config/env');

let cachedRedis = null;
function getRedis() {
  if (cachedRedis) return cachedRedis;
  cachedRedis = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  cachedRedis.on('error', (err) => {
    logger.error('Redis error', { error: err.message });
  });
  return cachedRedis;
}

function normalizeQuery(q) {
  return String(q || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function makeCacheKey(repoId, normalizedQuery) {
  return `qcache:${sha256(`${repoId}:${normalizedQuery}`)}`;
}

async function getCachedAnswer(cacheKey) {
  const redis = getRedis();
  const raw = await redis.get(cacheKey);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function setCachedAnswer(cacheKey, payload, ttlSeconds = queryCacheTtlSeconds) {
  const redis = getRedis();
  await redis.set(cacheKey, JSON.stringify(payload), 'EX', ttlSeconds);
}

async function recordCacheHit(repoId) {
  const redis = getRedis();
  await redis.incr(`cache:hits:${repoId}`);
  await redis.incr(`cache:hits:global`);
}

async function recordCacheMiss(repoId) {
  const redis = getRedis();
  await redis.incr(`cache:misses:${repoId}`);
  await redis.incr(`cache:misses:global`);
}

async function getCacheStats(repoId) {
  const redis = getRedis();
  const [hitsRaw, missesRaw] = await redis.mget(`cache:hits:${repoId}`, `cache:misses:${repoId}`);
  const hits = Number(hitsRaw || 0);
  const misses = Number(missesRaw || 0);
  const total = hits + misses;
  const hitRate = total > 0 ? hits / total : 0;
  return { hits, misses, hitRate };
}

async function getGlobalCacheStats() {
  const redis = getRedis();
  const [hitsRaw, missesRaw] = await redis.mget(`cache:hits:global`, `cache:misses:global`);
  const hits = Number(hitsRaw || 0);
  const misses = Number(missesRaw || 0);
  const total = hits + misses;
  const hitRate = total > 0 ? hits / total : 0;
  return { hits, misses, hitRate };
}

function getDailyBucketKeyUTC() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

async function enforceDailyLimitsOrThrow({ repoId }) {
  const redis = getRedis();
  const bucket = getDailyBucketKeyUTC();
  const keyQueries = `limits:${bucket}:${repoId}:queries`;

  const current = await redis.incr(keyQueries);
  if (current === 1) {
    // expire after ~25h (simple rolling day bucket)
    await redis.expire(keyQueries, 25 * 60 * 60);
  }

  if (current > maxDailyQueriesPerRepo) {
    const err = new Error('Daily query limit exceeded for this repo');
    err.status = 429;
    err.code = 'DAILY_QUERY_LIMIT';
    throw err;
  }

  const keyCost = `limits:${bucket}:${repoId}:costUsd`;
  const costRaw = await redis.get(keyCost);
  const cost = Number(costRaw || 0);
  if (cost > maxDailyCostUsdPerRepo) {
    const err = new Error('Daily cost limit exceeded for this repo');
    err.status = 429;
    err.code = 'DAILY_COST_LIMIT';
    throw err;
  }
}

async function addDailyCost({ repoId, costUsd }) {
  const redis = getRedis();
  const bucket = getDailyBucketKeyUTC();
  const keyCost = `limits:${bucket}:${repoId}:costUsd`;
  const next = await redis.incrbyfloat(keyCost, Number(costUsd || 0));
  // keep same expiry behavior
  const ttl = await redis.ttl(keyCost);
  if (ttl < 0) {
    await redis.expire(keyCost, 25 * 60 * 60);
  }
  return next;
}

module.exports = {
  getRedis,
  normalizeQuery,
  makeCacheKey,
  getCachedAnswer,
  setCachedAnswer,
  recordCacheHit,
  recordCacheMiss,
  getCacheStats,
  getGlobalCacheStats,
  enforceDailyLimitsOrThrow,
  addDailyCost,
};


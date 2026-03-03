const mongoose = require('mongoose');

const Repo = require('../models/Repo.model');
const Chunk = require('../models/Chunk.model');
const Usage = require('../models/Usage.model');
const { repoQueue } = require('../queues/repo.queue');
const { getGlobalCacheStats } = require('../services/cache.service');

exports.getMetrics = async (req, res, next) => {
  try {
    const [
      totalRepos,
      totalChunks,
      totalQueries,
      avgQueryTimeAgg,
      tokenAgg,
      costAgg,
      avgEmbeddingAgg,
    ] = await Promise.all([
      Repo.countDocuments({}),
      Chunk.countDocuments({}),
      Usage.countDocuments({}),
      Usage.aggregate([
        { $group: { _id: null, avg: { $avg: '$responseTimeMs' } } },
      ]),
      Usage.aggregate([{ $group: { _id: null, sum: { $sum: '$totalTokens' } } }]),
      Usage.aggregate([{ $group: { _id: null, sum: { $sum: '$costTotalUsd' } } }]),
      Repo.aggregate([
        { $match: { lastEmbeddingTimeMs: { $gt: 0 } } },
        { $group: { _id: null, avg: { $avg: '$lastEmbeddingTimeMs' } } },
      ]),
    ]);

    const avgQueryTimeMs = Number(avgQueryTimeAgg?.[0]?.avg || 0);
    const avgEmbeddingTimeMs = Number(avgEmbeddingAgg?.[0]?.avg || 0);
    const totalTokensUsed = Number(tokenAgg?.[0]?.sum || 0);
    const totalEstimatedCostUSD = Number(costAgg?.[0]?.sum || 0);

    const cache = await getGlobalCacheStats();

    const queueDepth = await repoQueue.getWaitingCount();
    const activeJobs = await repoQueue.getActiveCount();
    const failedJobs = await repoQueue.getFailedCount();

    return res.json({
      totalRepos,
      totalChunks,
      totalQueries,
      avgQueryTimeMs,
      avgEmbeddingTimeMs,
      totalTokensUsed,
      totalEstimatedCostUSD,
      cacheHitRate: cache.hitRate,
      cacheHits: cache.hits,
      cacheMisses: cache.misses,
      queueDepth,
      activeJobs,
      failedJobs,
    });
  } catch (err) {
    next(err);
  }
};

exports.getDailyMetrics = async (req, res, next) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days || 7), 1), 30);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const series = await Usage.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: {
            y: { $year: '$createdAt' },
            m: { $month: '$createdAt' },
            d: { $dayOfMonth: '$createdAt' },
          },
          queries: { $sum: 1 },
          tokens: { $sum: '$totalTokens' },
          costUsd: { $sum: '$costTotalUsd' },
          avgResponseTimeMs: { $avg: '$responseTimeMs' },
        },
      },
      { $sort: { '_id.y': 1, '_id.m': 1, '_id.d': 1 } },
      {
        $project: {
          _id: 0,
          date: {
            $dateToString: { format: '%Y-%m-%d', date: { $dateFromParts: { year: '$_id.y', month: '$_id.m', day: '$_id.d' } } },
          },
          queries: 1,
          tokens: 1,
          costUsd: 1,
          avgResponseTimeMs: 1,
        },
      },
    ]);

    return res.json({
      windowDays: days,
      since,
      series,
    });
  } catch (err) {
    next(err);
  }
};


const mongoose = require('mongoose');
const Usage = require('../models/Usage.model');
const { getCacheStats } = require('../services/cache.service');

exports.getRepoUsage = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Valid repo id is required' });
    }

    const repoId = new mongoose.Types.ObjectId(id);

    const [totals] = await Usage.aggregate([
      { $match: { repoId } },
      {
        $group: {
          _id: '$repoId',
          totalQueries: { $sum: 1 },
          totalTokens: { $sum: '$totalTokens' },
          totalCostUsd: { $sum: '$costTotalUsd' },
          avgResponseTimeMs: { $avg: '$responseTimeMs' },
        },
      },
    ]);

    const recent = await Usage.find({ repoId })
      .sort({ createdAt: -1 })
      .limit(25)
      .select('question totalTokens costTotalUsd cacheHit responseTimeMs createdAt')
      .lean();

    const cache = await getCacheStats(String(repoId));

    return res.json({
      repoId: String(repoId),
      cache,
      totals: totals || {
        totalQueries: 0,
        totalTokens: 0,
        totalCostUsd: 0,
        avgResponseTimeMs: 0,
      },
      recent,
    });
  } catch (err) {
    next(err);
  }
};


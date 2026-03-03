const mongoose = require('mongoose');
const Repo = require('../models/Repo.model');
const logger = require('../config/logger');
const { answerQuestion, streamAnswerQuestion } = require('../services/qa.service');
const { enqueueIndexRepo, enqueueSyncRepo } = require('../queues/repo.queue');
const {
  normalizeQuery,
  makeCacheKey,
  getCachedAnswer,
  setCachedAnswer,
  recordCacheHit,
  recordCacheMiss,
  enforceDailyLimitsOrThrow,
} = require('../services/cache.service');
const { recordUsage } = require('../services/usage.service');

function isValidGithubUrl(url) {
  const pattern = /^https:\/\/github\.com\/[^\/]+\/[^\/]+\/?$/i;
  return pattern.test(url);
}

function getRepoNameFromUrl(url) {
  try {
    const parts = url.split('/');
    const last = parts.filter(Boolean).pop();
    return last?.replace(/\.git$/i, '') || 'unknown-repo';
  } catch {
    return 'unknown-repo';
  }
}

exports.createRepo = async (req, res, next) => {
  try {
    const { githubUrl } = req.body || {};

    if (!githubUrl || typeof githubUrl !== 'string') {
      return res.status(400).json({ message: 'githubUrl is required' });
    }

    if (!isValidGithubUrl(githubUrl)) {
      return res.status(400).json({ message: 'Invalid GitHub repository URL' });
    }

    const name = getRepoNameFromUrl(githubUrl);

    const repo = await Repo.create({
      name,
      githubUrl,
      status: 'pending',
    });

    // Respond immediately; cloning and parsing happen in background.
    res.status(202).json({
      id: repo.id,
      status: repo.status,
      githubUrl: repo.githubUrl,
      name: repo.name,
      createdAt: repo.createdAt,
    });

    // Enqueue async indexing job (BullMQ/Redis).
    enqueueIndexRepo({ repoId: repo.id, githubUrl }).catch((err) => {
      logger.error('Failed to enqueue repo indexing job', {
        repoId: repo.id,
        githubUrl,
        error: err.message,
      });
    });
  } catch (err) {
    next(err);
  }
};

exports.getRepoById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const repo = await Repo.findById(id).select(
      'name githubUrl status totalFiles chunkCount latestCommitHash lastSyncedAt createdAt updatedAt'
    );

    if (!repo) {
      return res.status(404).json({ message: 'Repo not found' });
    }

    res.json(repo);
  } catch (err) {
    next(err);
  }
};

// NOTE: debug/test search endpoint removed for production discipline

exports.queryRepo = async (req, res, next) => {
  try {
    const { repoId } = req.params;
    const { question } = req.body || {};

    if (!repoId || !mongoose.Types.ObjectId.isValid(repoId)) {
      return res.status(400).json({ message: 'Valid repoId is required' });
    }

    if (!question || typeof question !== 'string') {
      return res.status(400).json({ message: 'question is required' });
    }

    const repo = await Repo.findById(repoId);
    if (!repo) {
      return res.status(404).json({ message: 'Repo not found' });
    }

    if (repo.status !== 'ready') {
      return res
        .status(400)
        .json({ message: `Repo is not ready for queries (status=${repo.status})` });
    }

    const normalized = normalizeQuery(question);
    const cacheKey = makeCacheKey(repoId, normalized);

    // Daily guardrails (query count + cost cap)
    await enforceDailyLimitsOrThrow({ repoId });

    const cached = await getCachedAnswer(cacheKey);
    if (cached) {
      await recordCacheHit(repoId);
      logger.info('CACHE_HIT', { repoId, cacheKey });

      await recordUsage({
        repoId,
        question,
        normalizedQuestion: normalized,
        cacheKey,
        cacheHit: true,
        model: cached.model || undefined,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        responseTimeMs: 0,
        retrievalTimeMs: 0,
        llmTimeMs: 0,
        contextTokens: 0,
        sourcesCount: Array.isArray(cached.sources) ? cached.sources.length : 0,
      });

      return res.json({
        ...cached,
        cache: { hit: true },
      });
    }

    await recordCacheMiss(repoId);
    logger.info('CACHE_MISS', { repoId, cacheKey });

    const result = await answerQuestion(repo, question);

    const payload = {
      answer: result.answer,
      sources: result.sources,
      tokenUsage: result.meta.llmUsage || null,
      timings: result.meta.timings,
      context: result.meta.context,
      model: (result.meta.llmUsage && result.meta.llmUsage.model) || undefined,
    };

    await setCachedAnswer(cacheKey, payload);

    return res.json({
      ...payload,
      cache: { hit: false, ttlSeconds: undefined },
    });
  } catch (err) {
    next(err);
  }
};

exports.queryRepoStream = async (req, res, next) => {
  try {
    const { repoId } = req.params;
    const { question } = req.query;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendEvent = (event, data) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    if (!repoId || !mongoose.Types.ObjectId.isValid(repoId)) {
      sendEvent('error', 'Valid repoId is required');
      res.end();
      return;
    }

    if (!question || typeof question !== 'string') {
      sendEvent('error', 'question is required');
      res.end();
      return;
    }

    const repo = await Repo.findById(repoId);
    if (!repo) {
      sendEvent('error', 'Repo not found');
      res.end();
      return;
    }

    if (repo.status !== 'ready') {
      sendEvent('error', `Repo is not ready for queries (status=${repo.status})`);
      res.end();
      return;
    }

    const normalized = normalizeQuery(question);
    const cacheKey = makeCacheKey(repoId, normalized);

    await enforceDailyLimitsOrThrow({ repoId });

    const cached = await getCachedAnswer(cacheKey);
    if (cached) {
      await recordCacheHit(repoId);
      logger.info('CACHE_HIT', { repoId, cacheKey });

      sendEvent('start', { repoId, question });
      sendEvent('token', { token: cached.answer || '' });
      sendEvent('done', {
        answer: cached.answer || '',
        sources: cached.sources || [],
        timings: cached.timings || null,
        context: cached.context || null,
        cache: { hit: true },
      });
      res.end();

      await recordUsage({
        repoId,
        question,
        normalizedQuestion: normalized,
        cacheKey,
        cacheHit: true,
        model: cached.model || undefined,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        responseTimeMs: 0,
        retrievalTimeMs: 0,
        llmTimeMs: 0,
        contextTokens: 0,
        sourcesCount: Array.isArray(cached.sources) ? cached.sources.length : 0,
      });

      return;
    }

    await recordCacheMiss(repoId);
    logger.info('CACHE_MISS', { repoId, cacheKey });

    sendEvent('start', { repoId, question });

    const result = await streamAnswerQuestion(repo, question, {
      onToken: (token) => {
        sendEvent('token', { token });
      },
    });

    const payload = {
      answer: result.answer,
      sources: result.sources,
      timings: result.meta.timings,
      context: result.meta.context,
      model: (result.meta.llmUsage && result.meta.llmUsage.model) || undefined,
    };
    await setCachedAnswer(cacheKey, payload);

    sendEvent('done', {
      answer: result.answer,
      sources: result.sources,
      timings: result.meta.timings,
      context: result.meta.context,
    });

    res.end();
  } catch (err) {
    try {
      res.write(`event: error\ndata: ${JSON.stringify(err.message || 'Unexpected error')}\n\n`);
      res.end();
    } catch (e) {
      // ignore
    }
    next(err);
  }
};

exports.syncRepo = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Valid repo id is required' });
    }

    const repo = await Repo.findById(id);
    if (!repo) {
      return res.status(404).json({ message: 'Repo not found' });
    }

    // Don’t enqueue if already mid-processing
    if (['indexing', 'chunked', 'embedding', 'pending'].includes(repo.status)) {
      return res.status(409).json({ message: `Repo is busy (status=${repo.status})` });
    }

    await enqueueSyncRepo({ repoId: repo.id });

    return res.status(202).json({
      id: repo.id,
      status: 'pending',
      message: 'Sync enqueued',
    });
  } catch (err) {
    next(err);
  }
};





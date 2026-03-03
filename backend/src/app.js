const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const repoRoutes = require('./routes/repo.routes');
const adminRoutes = require('./routes/admin.routes');
const mongoose = require('mongoose');
const { getRedis } = require('./services/cache.service');
const { repoQueue } = require('./queues/repo.queue');

const app = express();

app.use(
  cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  })
);
app.use(express.json({ limit: '1mb' }));

// Global rate limit (basic protection)
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.get('/api/health', (req, res) => {
  const uptimeSeconds = Math.floor(process.uptime());

  const dbState = mongoose.connection.readyState;
  const dbStatus =
    dbState === 1 ? 'connected' : dbState === 2 ? 'connecting' : dbState === 0 ? 'disconnected' : 'unknown';

  Promise.allSettled([
    getRedis().ping(),
    repoQueue.getWaitingCount(),
    repoQueue.getActiveCount(),
    repoQueue.getFailedCount(),
  ]).then((results) => {
    const redisOk = results[0].status === 'fulfilled';
    const queueDepth = results[1].status === 'fulfilled' ? results[1].value : null;
    const activeJobs = results[2].status === 'fulfilled' ? results[2].value : null;
    const failedJobs = results[3].status === 'fulfilled' ? results[3].value : null;

    res.json({
      status: 'ok',
      uptimeSeconds,
      db: { status: dbStatus, readyState: dbState },
      redis: { status: redisOk ? 'ok' : 'error' },
      queue: { waiting: queueDepth, active: activeJobs, failed: failedJobs },
    });
  }).catch(() => {
    res.json({
      status: 'ok',
      uptimeSeconds,
      db: { status: dbStatus, readyState: dbState },
      redis: { status: 'error' },
      queue: { waiting: null, active: null, failed: null },
    });
  });
});

app.use('/api/repos', repoRoutes);
app.use('/api/admin', adminRoutes);

// Basic 404 handler
app.use((req, res) => {
  res.status(404).json({ message: 'Not found' });
});

// Error middleware is registered last
const errorMiddleware = require('./middleware/error.middleware');
app.use(errorMiddleware);

module.exports = app;


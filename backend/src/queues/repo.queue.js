const { Queue } = require('bullmq');
const IORedis = require('ioredis');

const { redisUrl } = require('../config/env');
const logger = require('../config/logger');

const connection = new IORedis(redisUrl, {
  maxRetriesPerRequest: null,
});

connection.on('error', (err) => {
  logger.error('Redis connection error', { error: err.message });
});

const repoQueue = new Queue('repo-indexing', {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: 100,
    removeOnFail: 100,
  },
});

async function enqueueIndexRepo({ repoId, githubUrl }) {
  const job = await repoQueue.add(
    'index-repo',
    { repoId, githubUrl },
    {
      jobId: `index:${repoId}`,
    }
  );

  logger.info('Enqueued repo indexing job', { repoId, githubUrl, jobId: job.id });
  return job;
}

async function enqueueSyncRepo({ repoId }) {
  const job = await repoQueue.add(
    'sync-repo',
    { repoId },
    {
      jobId: `sync:${repoId}`,
    }
  );

  logger.info('Enqueued repo sync job', { repoId, jobId: job.id });
  return job;
}

module.exports = {
  repoQueue,
  enqueueIndexRepo,
  enqueueSyncRepo,
  connection,
};


const { Worker } = require('bullmq');
const IORedis = require('ioredis');

const logger = require('../config/logger');
const { redisUrl } = require('../config/env');
const { connectToDatabase } = require('../config/db');
const { cloneAndIndexRepo, syncRepoIncremental } = require('../services/github.service');

async function startWorker() {
  await connectToDatabase();

  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });

  const worker = new Worker(
    'repo-indexing',
    async (job) => {
      const { repoId, githubUrl } = job.data;

      logger.info('Worker started job', { jobId: job.id, name: job.name, repoId, githubUrl });

      const start = Date.now();
      try {
        if (job.name === 'index-repo') {
          await cloneAndIndexRepo(repoId, githubUrl);
        } else if (job.name === 'sync-repo') {
          await syncRepoIncremental(repoId);
        } else {
          throw new Error(`Unknown job type: ${job.name}`);
        }
        const elapsedMs = Date.now() - start;
        logger.info('Worker completed job', { jobId: job.id, repoId, elapsedMs });
      } catch (err) {
        const elapsedMs = Date.now() - start;
        logger.error('Worker failed job', {
          jobId: job.id,
          repoId,
          elapsedMs,
          error: err.message,
        });
        throw err;
      }
    },
    {
      connection,
      concurrency: 2,
    }
  );

  worker.on('failed', (job, err) => {
    logger.error('Job failed event', { jobId: job?.id, error: err.message });
  });

  worker.on('completed', (job) => {
    logger.info('Job completed event', { jobId: job?.id });
  });

  logger.info('Repo indexing worker is running');
}

startWorker().catch((err) => {
  logger.error('Worker failed to start', { error: err.message });
  process.exit(1);
});


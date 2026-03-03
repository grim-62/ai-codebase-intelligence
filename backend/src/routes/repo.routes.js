const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');

const repoController = require('../controllers/repo.controller');
const { listRepos } = require('../controllers/repoList.controller');
const { getRepoUsage } = require('../controllers/usage.controller');

router.get('/', listRepos);
router.post('/', repoController.createRepo);
router.get('/:id', repoController.getRepoById);
router.get('/:id/usage', getRepoUsage);
router.post('/:id/sync', repoController.syncRepo);

const queryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

router.post('/:repoId/query', queryLimiter, repoController.queryRepo);
router.get('/:repoId/query-stream', queryLimiter, repoController.queryRepoStream);

module.exports = router;


const logger = require('../config/logger');

function errorMiddleware(err, req, res, next) {
  logger.error('Unhandled error', { error: err.message, stack: err.stack });

  const status = err.status || 500;
  const message = status === 500 ? 'Internal server error' : err.message;

  res.status(status).json({
    message,
  });
}

module.exports = errorMiddleware;


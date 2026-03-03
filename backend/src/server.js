const http = require('http');
const app = require('./app');
const { connectToDatabase } = require('./config/db');
const { port, nodeEnv } = require('./config/env');
const logger = require('./config/logger');

async function start() {
  try {
    await connectToDatabase();

    const server = http.createServer(app);
    server.listen(port, () => {
      logger.info(`Server listening`, { port, nodeEnv });
    });
  } catch (err) {
    logger.error('Server failed to start', { error: err.message });
    process.exit(1);
  }
}

start();


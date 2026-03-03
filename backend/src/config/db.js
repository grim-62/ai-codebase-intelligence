const mongoose = require('mongoose');
const { mongoUri } = require('./env');
const logger = require('./logger');

async function connectToDatabase() {
  if (!mongoUri) {
    throw new Error('MONGO_URI is not defined in environment');
  }

  try {
    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 10000,
    });
    logger.info('Connected to MongoDB');
  } catch (err) {
    logger.error('Failed to connect to MongoDB', { error: err.message });
    throw err;
  }
}

module.exports = {
  connectToDatabase,
};


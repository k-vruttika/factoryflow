import mongoose from 'mongoose';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Connect to MongoDB, retrying with a linear backoff. Never logs the URI (it holds credentials). */
export async function connectWithRetry({ uri, maxAttempts, retryMs, logger }) {
  for (let attempt = 1; ; attempt++) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      logger.info('MongoDB connected');
      return;
    } catch (err) {
      if (attempt >= maxAttempts) {
        logger.error({ err, attempt }, 'MongoDB connection failed, giving up');
        throw err;
      }
      const delay = retryMs * attempt;
      logger.warn(
        { err: err.message, attempt, maxAttempts, delay },
        'MongoDB connection failed, retrying',
      );
      await sleep(delay);
    }
  }
}

export const isDbConnected = () => mongoose.connection.readyState === 1;

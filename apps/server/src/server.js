import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { ConfigError, loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { connectWithRetry } from './db.js';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env'), quiet: true });

let config;
try {
  config = loadConfig();
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(err.message);
  console.error('Copy apps/server/.env.example to apps/server/.env and fill it in.');
  process.exit(1);
}

const logger = createLogger(config);
const app = createApp({ config, logger });

const server = app.listen(config.PORT, () => {
  logger.info(`API listening on http://localhost:${config.PORT}`);
});

connectWithRetry({
  uri: config.MONGODB_URI,
  maxAttempts: config.DB_CONNECT_MAX_ATTEMPTS,
  retryMs: config.DB_CONNECT_RETRY_MS,
  logger,
}).catch(() => {
  // connectWithRetry already logged; the API cannot do useful work without the database.
  process.exit(1);
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  server.close();
  await mongoose.disconnect().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

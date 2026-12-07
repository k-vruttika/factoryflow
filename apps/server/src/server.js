import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { ConfigError, loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { connectWithRetry } from './db.js';
import { createApp } from './app.js';
import { createJobQueue } from './jobs/queue.js';
import { attachRealtime } from './realtime/socket.js';
import { startMachineWatch } from './services/machine-watch.js';
import { recoverOptimiserJobs, stopOptimiserWorkers } from './services/optimiser.js';
import { flushMonitoring, initMonitoring } from './services/monitoring.js';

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
initMonitoring(config, logger);
const jobs = createJobQueue({ config, logger });
const app = createApp({ config, logger, jobs });

const server = app.listen(config.PORT, () => {
  logger.info(`API listening on http://localhost:${config.PORT}`);
});
// Socket.IO shares the HTTP server (same port, path /socket.io).
const realtime = attachRealtime({ httpServer: server, config, logger });
let machineWatch = null;

connectWithRetry({
  uri: config.MONGODB_URI,
  maxAttempts: config.DB_CONNECT_MAX_ATTEMPTS,
  retryMs: config.DB_CONNECT_RETRY_MS,
  logger,
})
  .then(() => jobs.start(mongoose.connection.db))
  .then(() => {
    // Breakdowns open work orders through a change stream (module 16).
    machineWatch = startMachineWatch({ logger });
    // Optimisations cut off by a restart are marked failed; queued ones start (module 08).
    if (config.JOB_PROCESSING) return recoverOptimiserJobs(logger);
  })
  .then(() => logger.info({ jobs: jobs.state, workers: config.SIM_WORKERS }, 'Job queue started'))
  .catch((err) => {
    // connectWithRetry already logged; the API cannot do useful work without the database.
    logger.error({ err }, 'Start-up failed');
    process.exit(1);
  });

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  await machineWatch?.stop().catch(() => {});
  await realtime.close().catch(() => {});
  server.close();
  await jobs.stop().catch(() => {});
  await stopOptimiserWorkers();
  await mongoose.disconnect().catch(() => {});
  await flushMonitoring().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

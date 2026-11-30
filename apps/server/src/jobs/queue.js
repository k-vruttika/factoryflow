import { Agenda, exponential } from 'agenda';
import { MongoBackend } from '@agendajs/mongo-backend';
import { ERROR_CODES } from '@factoryflow/shared';
import { AppError } from '../errors.js';
import { processRun, recoverRuns } from '../services/simulations.js';
import { planPreventive } from '../services/maintenance.js';
import { sendWeeklyReports } from '../services/reports.js';
import { retrainLines } from '../services/prediction/index.js';
import { createSimPool } from './sim-pool.js';

export const SIM_JOB = 'simulation.run';
/** Daily: open preventive work orders that fall due (module 16). */
export const PREVENTIVE_JOB = 'maintenance.preventive';
export const WEEKLY_REPORT_JOB = 'reports.weekly';
/** Mondays 02:30 UTC (08:00 in India): last week's OEE report to every plant manager. */
export const WEEKLY_REPORT_CRON = '30 2 * * 1';
/** Nightly 01:00 UTC: retrain the prediction model of every line with new runs (module 07). */
export const RETRAIN_JOB = 'prediction.retrain';
export const RETRAIN_CRON = '0 1 * * *';
export const JOB_COLLECTION = 'agendaJobs';
/** Agenda retries an attempt that failed for an infrastructure reason this many times. */
export const MAX_JOB_RETRIES = 2;
const LOCK_LIFETIME_MS = 10 * 60_000;

const notRunning = () =>
  new AppError(
    503,
    ERROR_CODES.SERVICE_UNAVAILABLE,
    'The simulation queue is not running. Try again shortly.',
  );

/**
 * The simulation job queue (module 04): Agenda jobs stored in MongoDB, executed in a
 * worker-thread pool. `start(db)` needs a connected database; until then `enqueue` is a 503.
 * With JOB_PROCESSING=false this instance only queues and another instance runs the jobs.
 */
export function createJobQueue({ config, logger }) {
  let agenda = null;
  let pool = null;
  let state = 'stopped';
  /** AbortControllers of the runs executing in this process, by run id. */
  const local = new Map();

  const queue = {
    get state() {
      return state;
    },

    async start(db) {
      if (agenda) return;
      agenda = new Agenda({
        backend: new MongoBackend({ mongo: db, collection: JOB_COLLECTION }),
        processEvery: config.JOB_POLL_INTERVAL,
        maxConcurrency: config.SIM_WORKERS,
      });
      agenda.on('error', (err) => logger.error({ err }, 'Job queue error'));
      if (config.JOB_PROCESSING) {
        pool = createSimPool({ size: config.SIM_WORKERS, logger });
        agenda.define(
          SIM_JOB,
          (job) => processRun({ job, pool, local, logger, maxRetries: MAX_JOB_RETRIES }),
          {
            concurrency: config.SIM_WORKERS,
            lockLimit: config.SIM_WORKERS,
            lockLifetime: LOCK_LIFETIME_MS,
            backoff: exponential({ delay: 2000, factor: 2, maxRetries: MAX_JOB_RETRIES }),
            removeOnComplete: true,
          },
        );
        agenda.define(PREVENTIVE_JOB, async () => {
          const created = await planPreventive();
          if (created.length)
            logger.info({ created: created.length }, 'Preventive work orders planned');
        });
        agenda.define(WEEKLY_REPORT_JOB, async () => {
          const sent = await sendWeeklyReports();
          logger.info({ plants: sent.length }, 'Weekly reports sent');
        });
        agenda.define(RETRAIN_JOB, async () => {
          const lines = await retrainLines(logger);
          logger.info({ lines: lines.length }, 'Prediction models retrained');
        });
        await agenda.start();
        // One recurring job for all instances (Agenda keeps a single document per name).
        await agenda.every('24 hours', PREVENTIVE_JOB);
        await agenda.every(WEEKLY_REPORT_CRON, WEEKLY_REPORT_JOB, undefined, { timezone: 'UTC' });
        await agenda.every(RETRAIN_CRON, RETRAIN_JOB, undefined, { timezone: 'UTC' });
        state = 'running';
      } else {
        await agenda.ready;
        state = 'api-only';
      }
      await recoverRuns(queue, logger);
    },

    /** Add the job of a run attempt. Safe to call twice: the job key is unique, insert-only. */
    async enqueue(run) {
      if (!agenda) throw notRunning();
      await agenda
        .create(SIM_JOB, { runId: String(run._id), attempt: run.attempt, jobKey: run.jobKey })
        .unique({ 'data.jobKey': run.jobKey }, { insertOnly: true })
        .save();
    },

    /**
     * Stop a run's work: abort its worker if it executes here, and remove the job if it had not
     * started. Elsewhere, the executing instance notices on its next progress write.
     */
    async cancel(runId, { wasQueued = false } = {}) {
      local.get(String(runId))?.abort();
      if (agenda && wasQueued)
        await agenda.cancel({ name: SIM_JOB, data: { runId: String(runId) } });
    },

    stats: () => ({ state, executing: local.size, pool: pool?.stats() ?? null }),

    /** Stop polling and the workers. Running attempts are unlocked and picked up again later. */
    async stop() {
      state = 'stopped';
      const current = agenda;
      agenda = null;
      await current?.stop().catch((err) => logger.warn({ err }, 'Job queue stop failed'));
      await pool?.close();
      pool = null;
    },
  };
  return queue;
}

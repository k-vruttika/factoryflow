import { randomInt } from 'node:crypto';
import mongoose from 'mongoose';
import { ACTIVE_RUN_STATUSES, RUN_STATUSES } from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import { RunEvent, Scenario, SimulationRun, jobKeyOf } from '../models/index.js';
import { SimulationCancelled, SimulationInputError } from '../jobs/sim-pool.js';

const PROGRESS_WRITE_MS = 250;
const EVENT_CHUNK = 2000;

const round = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
const roundAll = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, round(v)]));

/** runEvents documents for the stored replication: per-minute samples and incidents. */
export function buildRunEvents(run, first) {
  const base = new Date(run.queuedAt).getTime();
  const meta = (machineId, type) => ({ runId: run._id, lineId: run.lineId, machineId, type });
  const docs = [];
  for (const m of first?.timeline?.machines ?? []) {
    for (const { t, ...sample } of m.samples) {
      docs.push({
        t: new Date(base + t * 1000),
        meta: meta(m.id, 'sample'),
        sec: t,
        data: roundAll(sample),
      });
    }
  }
  for (const { t, type, machineId, ...data } of first?.log ?? []) {
    docs.push({
      t: new Date(base + t * 1000),
      meta: meta(machineId, type),
      sec: round(t),
      data: roundAll(data),
    });
  }
  return docs;
}

async function replaceRunEvents(run, docs) {
  await RunEvent.deleteMany({ 'meta.runId': run._id });
  for (let i = 0; i < docs.length; i += EVENT_CHUNK) {
    await RunEvent.insertMany(docs.slice(i, i + EVENT_CHUNK), { ordered: false, lean: true });
  }
}

/**
 * Agenda job handler for one attempt of a run. Idempotent: it first claims the run with a
 * conditional update (same attempt, still queued or running), so a duplicate, stale or
 * cancelled job does nothing. Progress is written at most every 250 ms; a progress write that
 * no longer matches (the run was cancelled, perhaps by another API instance) aborts the worker.
 * Infrastructure errors are rethrown so Agenda retries with backoff; engine input errors and
 * the last retry mark the run failed.
 */
export async function processRun({ job, pool, local, logger, maxRetries }) {
  const { runId, attempt } = job.attrs.data;
  const run = await SimulationRun.findOneAndUpdate(
    { _id: runId, attempt, status: { $in: ACTIVE_RUN_STATUSES } },
    { $set: { status: RUN_STATUSES.RUNNING, startedAt: new Date(), error: null } },
    { returnDocument: 'after' },
  ).lean();
  if (!run) return;

  const ctrl = new AbortController();
  local.set(String(runId), ctrl);
  const started = Date.now();
  const mine = { _id: run._id, attempt, status: RUN_STATUSES.RUNNING };
  let lastWrite = 0;
  let writing = Promise.resolve();

  const onProgress = ({ completed, total }) => {
    const now = Date.now();
    if (completed < total && now - lastWrite < PROGRESS_WRITE_MS) return;
    lastWrite = now;
    writing = writing
      .then(async () => {
        const res = await SimulationRun.updateOne(mine, {
          $set: { progress: { completed, total } },
        });
        if (res.matchedCount === 0) ctrl.abort();
        await job.touch(Math.round((100 * completed) / total)).catch(() => {});
      })
      .catch((err) => logger?.warn({ err, runId }, 'Could not record simulation progress'));
  };

  try {
    const result = await pool.run(
      {
        config: run.config,
        seed: run.seed,
        replications: run.replications,
        shiftMinutes: run.shiftMinutes,
      },
      { onProgress, signal: ctrl.signal },
    );
    await writing;
    if (ctrl.signal.aborted) return;
    await replaceRunEvents(run, buildRunEvents(run, result.first));
    const kpis = Object.fromEntries(Object.entries(result.kpis).map(([k, s]) => [k, s.mean]));
    const saved = await SimulationRun.updateOne(mine, {
      $set: {
        status: RUN_STATUSES.SUCCEEDED,
        kpis,
        ci: result.kpis,
        machines: result.machines,
        perReplication: result.perReplication,
        progress: { completed: result.replications, total: run.replications },
        finishedAt: new Date(),
        durationMs: Date.now() - started,
        error: null,
      },
    });
    // Cancelled while the results were being written: drop the events again.
    if (saved.matchedCount === 0) await RunEvent.deleteMany({ 'meta.runId': run._id });
  } catch (err) {
    await writing.catch(() => {});
    if (err instanceof SimulationCancelled || ctrl.signal.aborted) return;
    const final = err instanceof SimulationInputError || (job.attrs.failCount ?? 0) >= maxRetries;
    await SimulationRun.updateOne(
      mine,
      final
        ? {
            $set: {
              status: RUN_STATUSES.FAILED,
              error: err.message,
              finishedAt: new Date(),
              durationMs: Date.now() - started,
            },
          }
        : { $set: { status: RUN_STATUSES.QUEUED, error: `Retrying after: ${err.message}` } },
    );
    logger?.warn({ err, runId, attempt, final }, 'Simulation attempt failed');
    if (!final) throw err;
  } finally {
    local.delete(String(runId));
  }
}

/** Queue a run of a scenario. With an idempotency key, a repeat returns the first run. */
export async function createRun(req, body, jobs) {
  const { scenarioId, seed, replications, shiftMinutes, idempotencyKey } = body;
  const scenario = await Scenario.scoped(req.plantScope).findById(scenarioId).lean();
  if (!scenario) throw notFound('Scenario not found');

  const existing = async () =>
    idempotencyKey && SimulationRun.findOne({ plantId: scenario.plantId, idempotencyKey }).lean();
  const before = await existing();
  if (before) return { run: before, created: false };

  const _id = new mongoose.Types.ObjectId();
  const doc = {
    _id,
    plantId: scenario.plantId,
    lineId: scenario.lineId,
    scenarioId: scenario._id,
    scenarioName: scenario.name,
    scenarioVersion: scenario.version,
    config: scenario.config,
    seed: seed ?? randomInt(0, 2 ** 32),
    replications,
    shiftMinutes,
    status: RUN_STATUSES.QUEUED,
    progress: { completed: 0, total: replications },
    attempt: 1,
    jobKey: jobKeyOf(_id, 1),
    idempotencyKey,
    createdBy: req.user.id,
    queuedAt: new Date(),
  };
  try {
    await SimulationRun.create(doc);
  } catch (err) {
    const raced = err?.code === 11000 && (await existing());
    if (raced) return { run: raced, created: false };
    throw err;
  }
  try {
    await jobs.enqueue(doc);
  } catch (err) {
    await SimulationRun.updateOne(
      { _id },
      {
        $set: {
          status: RUN_STATUSES.FAILED,
          error: 'Could not queue the run',
          finishedAt: new Date(),
        },
      },
    );
    throw err;
  }
  return { run: doc, created: true };
}

/** Cancel a queued or running run. Finished runs are a 409. */
export async function cancelRun(req, id, jobs) {
  const run = await SimulationRun.scoped(req.plantScope).findById(id).lean();
  if (!run) throw notFound('Simulation not found');
  if (!ACTIVE_RUN_STATUSES.includes(run.status)) {
    throw conflict(`The run has already ${run.status === 'succeeded' ? 'finished' : run.status}`);
  }
  const cancelled = await SimulationRun.findOneAndUpdate(
    { _id: run._id, attempt: run.attempt, status: { $in: ACTIVE_RUN_STATUSES } },
    { $set: { status: RUN_STATUSES.CANCELLED, finishedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!cancelled) throw conflict('The run finished before it could be cancelled');
  await jobs.cancel(run._id, { wasQueued: run.status === RUN_STATUSES.QUEUED });
  return cancelled;
}

/** Queue a failed or cancelled run again as a new attempt (same seed, so same results). */
export async function retryRun(req, id, jobs) {
  const run = await SimulationRun.scoped(req.plantScope).findById(id).lean();
  if (!run) throw notFound('Simulation not found');
  if (![RUN_STATUSES.FAILED, RUN_STATUSES.CANCELLED].includes(run.status)) {
    throw conflict('Only a failed or cancelled run can be retried');
  }
  const attempt = run.attempt + 1;
  const updated = await SimulationRun.findOneAndUpdate(
    { _id: run._id, attempt: run.attempt, status: run.status },
    {
      $set: {
        status: RUN_STATUSES.QUEUED,
        attempt,
        jobKey: jobKeyOf(run._id, attempt),
        progress: { completed: 0, total: run.replications },
        kpis: null,
        ci: null,
        machines: null,
        perReplication: null,
        error: null,
        queuedAt: new Date(),
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) throw conflict('The run changed; reload it');
  await RunEvent.deleteMany({ 'meta.runId': run._id });
  await jobs.enqueue(updated);
  return updated;
}

/**
 * Re-queue every queued or running run on start-up. Job keys are unique and inserted only if
 * missing, so runs that still have their job are untouched and orphans (the API stopped
 * between saving a run and queuing it) get theirs.
 */
export async function recoverRuns(jobs, logger) {
  const runs = await SimulationRun.find(
    { status: { $in: ACTIVE_RUN_STATUSES } },
    { attempt: 1, jobKey: 1 },
  )
    .limit(1000)
    .lean();
  for (const run of runs) await jobs.enqueue(run);
  if (runs.length) logger?.info({ runs: runs.length }, 'Re-checked jobs of unfinished runs');
}

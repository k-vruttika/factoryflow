import { Worker } from 'node:worker_threads';
import {
  CAUSE_VALUES,
  PREDICTION,
  RUN_STATUSES,
  SOCKET_EVENTS,
  compactSamples,
} from '@factoryflow/shared';
import { conflict } from '../../errors.js';
import { deleteFile, openFile, putFile } from '../../lib/gridfs.js';
import { Prediction, PredictionModel, RunEvent, SimulationRun } from '../../models/index.js';
import { publishToPlant } from '../../realtime/bus.js';
import { runSettledListeners } from '../simulations.js';
import { alertSummary, alertsFrom, runSamples } from './features.js';
import { loadModel, predictSamples } from './model.js';

const BUCKET = 'models';
const MAX_RUNS = 40;
const KEEP_MODELS = 3;
const WORKER = new URL('../../jobs/prediction-worker.js', import.meta.url);
const training = new Set();
const loaded = new Map();

const idsOf = (run) => (run.config?.stations ?? []).map((s) => s.id);
const sameIds = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const r3 = (v) => Math.round(v * 1000) / 1000;

/** A finished run's per-minute frames (replication 0), in station order, with its labels. */
export async function loadRunData(run) {
  const events = await RunEvent.find(
    { 'meta.runId': run._id, 'meta.type': 'sample' },
    { sec: 1, meta: 1, data: 1 },
  )
    .sort({ t: 1 })
    .lean();
  const byMachine = new Map();
  for (const e of events) {
    if (!byMachine.has(e.meta.machineId)) byMachine.set(e.meta.machineId, []);
    byMachine.get(e.meta.machineId).push({ sec: e.sec, ...e.data });
  }
  const stations = run.config.stations;
  const first = byMachine.get(stations[0]?.id) ?? [];
  return {
    frames: stations.map((s) => compactSamples(s.id, byMachine.get(s.id) ?? [])),
    speeds: stations.map((s) => s.speed),
    buffers: stations.map((s) => s.bufferCapacity),
    intervals: run.bottleneck?.intervals ?? [],
    bucketSec: first.length > 1 ? first[1].sec - first[0].sec : 60,
  };
}

/** Finished scenario runs of a line usable for training (same machines as the newest one). */
export async function trainingRuns(lineId) {
  const runs = await SimulationRun.find(
    {
      lineId,
      status: RUN_STATUSES.SUCCEEDED,
      purpose: { $ne: 'verification' },
      bottleneck: { $ne: null },
    },
    { config: 1, bottleneck: 1, plantId: 1, finishedAt: 1, lineId: 1 },
  )
    .sort({ finishedAt: -1 })
    .limit(MAX_RUNS)
    .lean();
  const ids = runs[0] ? idsOf(runs[0]) : [];
  return { ids, runs: runs.filter((r) => sameIds(idsOf(r), ids)).reverse() };
}

function trainInWorker(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, { workerData });
    worker.once('message', (msg) => (msg.ok ? resolve(msg) : reject(new Error(msg.error))));
    worker.once('error', reject);
    worker.once('exit', (code) => code !== 0 && reject(new Error(`Training stopped (${code})`)));
  });
}

/** Train (or retrain) the model of a line from its finished runs. */
export async function trainLine(lineId, { userId = null, logger } = {}) {
  const key = String(lineId);
  if (training.has(key)) throw conflict('This line is already being trained');
  training.add(key);
  const started = Date.now();
  try {
    const { ids, runs } = await trainingRuns(lineId);
    if (runs.length < PREDICTION.minRuns) {
      throw conflict(
        `Run this line at least ${PREDICTION.minRuns} times first (${runs.length} finished so far)`,
        { runs: runs.length, needed: PREDICTION.minRuns },
      );
    }
    const data = [];
    for (const r of runs) data.push(await loadRunData(r));
    const result = await trainInWorker({ runs: data, ids });
    const newest = runs.at(-1);
    const stations = newest.config.stations.map((s) => ({ id: s.id, code: s.code, name: s.name }));
    const fileId = await putFile(BUCKET, Buffer.from(JSON.stringify(result.model)), {
      filename: `prediction-${key}-${Date.now()}.json`,
      contentType: 'application/json',
      metadata: { lineId: key },
    });
    const version = (await PredictionModel.countDocuments({ lineId })) + 1;
    const doc = await PredictionModel.create({
      plantId: newest.plantId,
      lineId,
      version,
      stations,
      horizonMin: PREDICTION.horizonMin,
      windowMin: PREDICTION.windowMin,
      inputSize: result.inputSize,
      runs: result.runs,
      samples: result.samples,
      metrics: result.metrics,
      fileId,
      trainedBy: userId,
      trainedAt: new Date(),
      durationMs: Date.now() - started,
    });
    // Keep the last few models; older networks leave GridFS with their predictions.
    const old = await PredictionModel.find({ lineId })
      .sort({ trainedAt: -1 })
      .skip(KEEP_MODELS)
      .lean();
    for (const m of old) {
      await deleteFile(BUCKET, m.fileId);
      await PredictionModel.deleteOne({ _id: m._id });
      await Prediction.deleteMany({ modelId: m._id });
      loaded.delete(String(m._id));
    }
    publishToPlant(newest.plantId, SOCKET_EVENTS.PREDICTION_MODEL, { lineId: key, version });
    logger?.info({ lineId: key, version, metrics: result.metrics }, 'Prediction model trained');
    return doc.toObject();
  } finally {
    training.delete(key);
  }
}

export const latestModel = (scope, lineId) =>
  PredictionModel.scoped(scope).findOne({ lineId }).sort({ trainedAt: -1 }).lean();

/** The loaded network of a model document (cached per model). */
function networkOf(modelDoc) {
  const key = String(modelDoc._id);
  if (!loaded.has(key)) {
    const p = (async () => {
      const chunks = [];
      for await (const c of openFile(BUCKET, modelDoc.fileId)) chunks.push(c);
      return loadModel(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    })();
    p.catch(() => loaded.delete(key));
    loaded.set(key, p);
  }
  return loaded.get(key);
}

/** Predictions of a finished run with a model (stored once per run and model). */
export async function predictRun(run, modelDoc) {
  const existing = await Prediction.findOne({ runId: run._id, modelId: modelDoc._id }).lean();
  if (existing) return existing;
  const ids = modelDoc.stations.map((s) => s.id);
  if (!sameIds(idsOf(run), ids)) {
    const codes = (stations) => stations.map((st) => st.code);
    throw conflict('This run has different machines than the model was trained on', {
      runMachines: codes(run.config?.stations ?? []),
      modelMachines: codes(modelDoc.stations),
    });
  }
  const data = await loadRunData(run);
  const samples = runSamples(data, ids, {
    horizonMin: modelDoc.horizonMin,
    windowMin: modelDoc.windowMin,
  });
  const preds = predictSamples(await networkOf(modelDoc), samples);
  const { alerts, shifts } = alertsFrom(preds, {
    intervals: data.intervals,
    ids,
    bucketSec: data.bucketSec,
  });
  const doc = {
    plantId: run.plantId,
    lineId: run.lineId,
    runId: run._id,
    modelId: modelDoc._id,
    horizonMin: modelDoc.horizonMin,
    timeline: {
      t: preds.map((p) => p.t),
      machine: preds.map((p) => p.machine),
      probability: preds.map((p) => r3(p.probability)),
      cause: preds.map((p) => CAUSE_VALUES[p.cause]),
      current: preds.map((p) => p.current?.machine ?? null),
    },
    alerts: alerts.map((a) => ({
      ...a,
      cause: CAUSE_VALUES[a.cause],
      probability: r3(a.probability),
    })),
    shifts,
    summary: alertSummary({ alerts, shifts }),
  };
  await Prediction.updateOne(
    { runId: run._id, modelId: modelDoc._id },
    { $setOnInsert: doc },
    { upsert: true },
  );
  return Prediction.findOne({ runId: run._id, modelId: modelDoc._id }).lean();
}

/** When a scenario run finishes on a line with a model: predict it and send the early warnings. */
export async function predictFinishedRun(run) {
  if (run.status !== RUN_STATUSES.SUCCEEDED || run.purpose === 'verification') return null;
  const modelDoc = await PredictionModel.findOne({ lineId: run.lineId })
    .sort({ trainedAt: -1 })
    .lean();
  if (!modelDoc) return null;
  const full = await SimulationRun.findById(run._id).lean();
  const ids = modelDoc.stations.map((s) => s.id);
  if (!full?.bottleneck || !sameIds(idsOf(full), ids)) return null;
  const p = await predictRun(full, modelDoc);
  const code = (i) => modelDoc.stations[i]?.code ?? '?';
  publishToPlant(run.plantId, SOCKET_EVENTS.PREDICTION_ALERT, {
    runId: String(run._id),
    lineId: String(run.lineId),
    horizonMin: p.horizonMin,
    alerts: p.alerts.slice(0, 3).map((a) => ({ ...a, machineCode: code(a.machine) })),
    summary: p.summary,
  });
  return p;
}
runSettledListeners.add(predictFinishedRun);

/** Nightly: retrain every line that has new finished runs since its model (or none yet). */
export async function retrainLines(logger) {
  const lines = await SimulationRun.distinct('lineId', {
    status: RUN_STATUSES.SUCCEEDED,
    purpose: { $ne: 'verification' },
  });
  const done = [];
  for (const lineId of lines) {
    const model = await PredictionModel.findOne({ lineId }).sort({ trainedAt: -1 }).lean();
    const newer = await SimulationRun.countDocuments({
      lineId,
      status: RUN_STATUSES.SUCCEEDED,
      purpose: { $ne: 'verification' },
      ...(model && { finishedAt: { $gt: model.trainedAt } }),
    });
    if (!newer) continue;
    try {
      await trainLine(lineId, { logger });
      done.push(String(lineId));
    } catch (err) {
      if (err.status !== 409) logger?.warn({ err, lineId }, 'Retraining failed');
    }
  }
  return done;
}

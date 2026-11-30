// Worker thread: trains a line's prediction model off the API's event loop (module 07).
// workerData: { runs: [run data in finishedAt order], ids: station ids }.
// Posts { ok, model, metrics, samples } or { ok: false, error }.
import { parentPort, workerData } from 'node:worker_threads';
import { CAUSE_VALUES } from '@factoryflow/shared';
import { alertSummary, alertsFrom, runSamples } from '../services/prediction/features.js';
import {
  buildModel,
  fitModel,
  predictSamples,
  serialiseModel,
} from '../services/prediction/model.js';

const rate = (hits, n) => (n ? hits / n : null);

try {
  const { runs, ids } = workerData;
  const holdoutCount = Math.max(1, Math.floor(runs.length * 0.25));
  const trainRuns = runs.slice(0, runs.length - holdoutCount);
  const testRuns = runs.slice(runs.length - holdoutCount);
  const labelled = (rs) =>
    rs.flatMap((r) => runSamples(r, ids)).filter((s) => s.label && s.current);
  const train = labelled(trainRuns);
  const inputSize = train[0]?.x.length ?? 0;
  if (!train.length) throw new Error('No usable training samples');

  const model = buildModel(inputSize, ids.length);
  await fitModel(model, train, ids.length);

  // Hold-out runs: accuracy against "the current bottleneck stays" (no prediction), and alerts.
  let n = 0;
  const hit = { machine: 0, cause: 0, baseMachine: 0, baseCause: 0 };
  const alerts = { alerts: [], shifts: [] };
  for (const r of testRuns) {
    const samples = runSamples(r, ids);
    const preds = predictSamples(model, samples);
    preds.forEach((p, i) => {
      const s = samples[i];
      if (!s.label || !s.current) return;
      n += 1;
      if (p.machine === s.label.machine) hit.machine += 1;
      if (p.cause === s.label.cause) hit.cause += 1;
      if (s.current.machine === s.label.machine) hit.baseMachine += 1;
      if (s.current.cause === s.label.cause) hit.baseCause += 1;
    });
    const a = alertsFrom(preds, { intervals: r.intervals, ids, bucketSec: r.bucketSec });
    alerts.alerts.push(...a.alerts);
    alerts.shifts.push(...a.shifts);
  }
  parentPort.postMessage({
    ok: true,
    model: await serialiseModel(model),
    samples: { train: train.length, test: n },
    runs: { train: trainRuns.length, test: testRuns.length },
    inputSize,
    metrics: {
      machineAccuracy: rate(hit.machine, n),
      baselineMachineAccuracy: rate(hit.baseMachine, n),
      causeAccuracy: rate(hit.cause, n),
      baselineCauseAccuracy: rate(hit.baseCause, n),
      causes: CAUSE_VALUES,
      ...alertSummary(alerts),
    },
  });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err.message });
}

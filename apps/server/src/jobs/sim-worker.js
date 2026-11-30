// Worker-thread entry: runs the replications of one simulation off the API's event loop.
// Messages in: { id, config, seed, replications, shiftMinutes }.
// Messages out: { id, type: 'progress', completed, total } after each replication,
// { id, type: 'ticks', bucketSec, machines } once replication 0 is done (its per-minute states,
// for live views), then { id, type: 'done', result } or { id, type: 'error', message }.
// Cancelling is done by the pool terminating this thread.
import { parentPort } from 'node:worker_threads';
import { detectBottlenecks, runReplications, summarize } from '@factoryflow/sim-engine';
import { BOTTLENECK_MIN_INTERVAL_SEC } from '@factoryflow/shared';

/** Replication 0 is stored: per-minute samples and the incident events. */
const DETAIL = { timeline: { bucketSec: 60 }, events: true };
/** Every replication keeps its trace long enough for bottleneck detection. */
const EACH = { trace: true };

const STATES = ['process', 'rework', 'changeover', 'breakdown', 'blocked', 'starved'];

/** The state a machine spent most of a sample in. */
const dominantState = (s) => STATES.reduce((a, k) => (s[k] > s[a] ? k : a), 'starved');

/** Compact per-minute states and queues of replication 0. */
function ticksOf(first) {
  const tl = first.timeline;
  if (!tl) return null;
  return {
    bucketSec: tl.bucketSec,
    machines: tl.machines.map((m) => ({
      id: m.id,
      states: m.samples.map(dominantState),
      queues: m.samples.map((s) => Math.round(s.queueAvg * 10) / 10),
    })),
  };
}

/** Bottleneck results: replication 0 in full, the others as primary machine and shares. */
function summariseBottlenecks(first, perRep, stations) {
  const ids = stations.map((s) => s.id);
  const primaryIn = Object.fromEntries(ids.map((id) => [id, 0]));
  for (const r of perRep) if (r.primaryId) primaryIn[r.primaryId] += 1;
  return {
    replications: perRep.length,
    primaryId: first.primaryId,
    machines: first.machines.map((m, i) => ({
      ...m,
      code: stations[i]?.code ?? null,
      name: stations[i]?.name ?? null,
      primaryIn: primaryIn[m.id] ?? 0,
      shareCi: summarize(perRep.map((r) => r.shares[i] ?? 0)),
    })),
    perReplication: perRep.map((r) => ({ primaryId: r.primaryId })),
  };
}

parentPort.on('message', ({ id, config, seed, replications, shiftMinutes }) => {
  try {
    const warmup = config.warmupMin ?? 0;
    const window = { start: warmup * 60, end: shiftMinutes * 60 };
    const perRep = [];
    let firstDetection = null;
    const result = runReplications(config, {
      seed,
      replications,
      shiftMinutes,
      warmupMinutes: warmup,
      detail: DETAIL,
      each: EACH,
      onReplication: (i, run) => {
        const detection = detectBottlenecks(run.trace, {
          ...window,
          minIntervalSec: BOTTLENECK_MIN_INTERVAL_SEC,
          log: i === 0 ? run.log : undefined,
        });
        run.trace = null; // only the detection is kept
        perRep.push({
          primaryId: detection.primaryId,
          shares: detection.machines.map((m) => m.share),
        });
        if (i === 0) {
          firstDetection = detection;
          const ticks = ticksOf(run);
          if (ticks) parentPort.postMessage({ id, type: 'ticks', ...ticks });
        }
        parentPort.postMessage({ id, type: 'progress', completed: i + 1, total: replications });
      },
    });
    result.bottleneck = {
      ...summariseBottlenecks(firstDetection, perRep, config.stations),
      intervals: firstDetection.intervals,
      shifts: firstDetection.shifts,
    };
    parentPort.postMessage({ id, type: 'done', result });
  } catch (err) {
    parentPort.postMessage({ id, type: 'error', message: err.message });
  }
});

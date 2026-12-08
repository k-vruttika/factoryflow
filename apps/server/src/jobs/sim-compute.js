// Runs the replications of one simulation and its bottleneck detection (pure, synchronous).
// Used by the worker thread (sim-worker.js) and by the seed, so both store the same results.
import { detectBottlenecks, runReplications, summarize } from '@factoryflow/sim-engine';
import { BOTTLENECK_MIN_INTERVAL_SEC, FLOW_OPTIONS, compactSamples } from '@factoryflow/shared';

/** Replication 0 is stored: per-minute samples, the incident events and the unit flow. */
const DETAIL = { timeline: { bucketSec: 60 }, events: true, flow: FLOW_OPTIONS };
/** Every replication keeps its trace long enough for bottleneck detection. */
const EACH = { trace: true };

/** Compact per-minute states, queues and output of replication 0 (shared shape). */
function ticksOf(first) {
  const tl = first.timeline;
  if (!tl) return null;
  return {
    bucketSec: tl.bucketSec,
    machines: tl.machines.map((m) => compactSamples(m.id, m.samples)),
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

/**
 * Simulate { config, seed, replications, shiftMinutes }. onTicks(ticks) gets replication 0's
 * per-minute states and its unit flow (`ticks.flow`); onProgress(completed, total) runs after
 * each replication. The result's `first.flow` is replication 0's unit flow.
 */
export function computeRun(
  { config, seed, replications, shiftMinutes },
  { onTicks, onProgress } = {},
) {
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
        if (ticks) onTicks?.({ ...ticks, flow: run.flow ?? null });
      }
      onProgress?.(i + 1, replications);
    },
  });
  result.bottleneck = {
    ...summariseBottlenecks(firstDetection, perRep, config.stations),
    intervals: firstDetection.intervals,
    shifts: firstDetection.shifts,
  };
  return result;
}

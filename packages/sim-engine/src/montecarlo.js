import { simulate } from './engine.js';
import { replicationSeed, toSeed } from './rng.js';
import { summarize } from './stats.js';

export const KPI_KEYS = Object.freeze([
  'throughputPerHour',
  'output',
  'utilisation',
  'wip',
  'avgQueue',
  'rejects',
  'scrapped',
  'reworked',
]);

export const MACHINE_KPI_KEYS = Object.freeze([
  'utilisation',
  'output',
  'rejects',
  'avgQueue',
  'breakdowns',
  'changeovers',
]);

/** Fractions of the observed time per state, averaged over replications. */
const STATE_KEYS = ['process', 'rework', 'changeover', 'breakdown', 'blocked', 'starved'];

/**
 * Run `replications` seeded replications and summarise every KPI with a 95% confidence
 * interval (Student t on the replication means).
 *
 * options: seed, replications, shiftMinutes, warmupMinutes, shouldStop (see simulate),
 *   onReplication(index, result) after each one (return false to stop early),
 *   detail: options passed to replication 0 only (timeline, events, trace), so the
 *   representative replication can be stored or replayed without slowing the others;
 *   each: options passed to every replication (for example trace, read in onReplication).
 */
export function runReplications(config, options = {}) {
  const seed = toSeed(options.seed ?? 1);
  const n = options.replications ?? 10;
  if (!Number.isInteger(n) || n < 1) throw new Error('replications must be a whole number ≥ 1');
  const results = [];
  let first = null;
  for (let i = 0; i < n; i++) {
    const run = simulate(config, {
      seed: replicationSeed(seed, i),
      shiftMinutes: options.shiftMinutes,
      warmupMinutes: options.warmupMinutes,
      shouldStop: options.shouldStop,
      ...options.each,
      ...(i === 0 ? options.detail : null),
    });
    if (i === 0) first = run;
    results.push({ seed: run.seed, kpis: run.kpis, machines: run.machines });
    if (options.onReplication?.(i, run) === false) break;
  }
  return { seed, ...summariseReplications(results), first };
}

/** Summaries over replication results ({ seed, kpis, machines }). */
export function summariseReplications(results) {
  const kpis = Object.fromEntries(
    KPI_KEYS.map((k) => [k, summarize(results.map((r) => r.kpis[k]))]),
  );
  const template = results[0]?.machines ?? [];
  const machines = template.map((m, i) => {
    const each = results.map((r) => r.machines[i]);
    const observed = (r) => STATE_KEYS.reduce((a, k) => a + r.stateSeconds[k], 0) || 1;
    return {
      id: m.id,
      code: m.code,
      name: m.name,
      ...Object.fromEntries(MACHINE_KPI_KEYS.map((k) => [k, summarize(each.map((r) => r[k]))])),
      stateShare: Object.fromEntries(
        STATE_KEYS.map((k) => [
          k,
          each.reduce((a, r) => a + r.stateSeconds[k] / observed(r), 0) / each.length,
        ]),
      ),
    };
  });
  return {
    replications: results.length,
    kpis,
    machines,
    perReplication: results.map((r) => ({ seed: r.seed, kpis: r.kpis })),
  };
}

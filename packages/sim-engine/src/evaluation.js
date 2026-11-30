// Evaluation against injected ground truth (SYNOPSIS section 14). Pure JS, like the engine.
//
// Each scenario injects one known disruption into a balanced five-machine line, so the true
// bottleneck and cause are known by construction. Every scenario is simulated over many seeds
// and three methods are scored:
// - Utilisation method: the machine with the highest utilisation over the shift (static).
// - Active Period Method (APM): the momentary bottleneck (longest current active period).
// - Ours: APM plus the cause tag of each bottleneck interval.
// Detection is scored on the machine; attribution on the cause (precision and recall per cause).
// The cause baseline is the dominant active state of the utilisation bottleneck over the shift.

import { ACTIVE_CAUSES, simulate } from './engine.js';
import { detectBottlenecks } from './bottleneck.js';

export const EVAL_SHIFT_MIN = 480;
const MIN_INTERVAL_SEC = 60;
const CODES = ['M01', 'M02', 'M03', 'M04', 'M05'];

/** A balanced line: five machines at 60 units/min with some spread and rare random stops. */
export function baseLine() {
  return {
    stations: CODES.map((code, i) => ({
      id: `m${i + 1}`,
      code,
      name: code,
      speed: 60,
      cycleTime: { kind: 'normal', mean: 1, sd: 0.15 },
      mtbfMin: 900,
      mttrMin: 8,
      changeover: { sameTypeMin: 2, crossTypeMin: 8 },
      rejectRate: 0,
      bufferCapacity: 10,
    })),
    arrival: { kind: 'saturated' },
    batches: [],
    rework: [],
    breakdowns: true,
    warmupMin: 0,
  };
}

const station = (config, code) => config.stations.find((s) => s.code === code);

/**
 * The scenarios. `truth`: the machines that may be the bottleneck (one, or two when rework loads
 * both the rework target and the inspecting machine), the cause, and the window it applies to:
 * the whole shift, or a window found in the run's log (the forced stop, the changeover).
 */
export const SCENARIOS = [
  {
    id: 'base',
    title: 'No injection (control)',
    build: () => baseLine(),
    truth: { machines: null, cause: 'process', window: 'shift' },
  },
  {
    id: 'slow',
    title: 'M03 slowed by 30%',
    build: () => {
      const c = baseLine();
      station(c, 'M03').speed = 42;
      return c;
    },
    truth: { machines: ['M03'], cause: 'process', window: 'shift' },
  },
  {
    id: 'breakdown',
    title: 'M02 forced breakdown at 2 h for 30 min',
    build: () => ({
      ...baseLine(),
      forcedBreakdowns: [{ stationId: 'm2', atMin: 120, repairMin: 30 }],
    }),
    truth: { machines: ['M02'], cause: 'breakdown', window: { atMin: 120, forMin: 30 } },
  },
  {
    id: 'rework',
    title: 'M04 reject rate 60%, rework back to M03',
    build: () => reworkLine(0.6),
    truth: { machines: ['M03', 'M04'], cause: 'rework', window: 'shift' },
  },
  {
    id: 'changeover',
    title: 'Product change at about 2 h, 45 min cross-type changeover on M05',
    build: () => {
      const c = baseLine();
      station(c, 'M05').changeover = { sameTypeMin: 2, crossTypeMin: 45 };
      c.batches = [
        { name: 'Juice', productType: 'liquid', quantity: 7000 },
        { name: 'Biscuits', productType: 'solid', quantity: 100000 },
      ];
      return c;
    },
    truth: { machines: ['M05'], cause: 'changeover', window: 'changeover:m5' },
  },
];

/** The rework scenario at a given reject rate (also used for the sensitivity sweep). */
export function reworkLine(rejectRate) {
  const c = baseLine();
  station(c, 'M04').rejectRate = rejectRate;
  c.rework = [{ fromId: 'm4', toId: 'm3', maxAttempts: 5 }];
  return c;
}

/** The [start, end) seconds the truth applies to in one run. */
function truthWindow(truth, run, shiftSec) {
  const w = truth.window;
  if (w === 'shift') return [0, shiftSec];
  if (typeof w === 'object') return [w.atMin * 60, (w.atMin + w.forMin) * 60];
  const [, id] = w.split(':');
  const e = run.log.find((x) => x.type === 'changeover' && x.machineId === id);
  return e ? [e.t, e.t + e.durationSec] : null;
}

const overlap = (iv, a, b) => Math.max(0, Math.min(b, iv.end) - Math.max(a, iv.start));

/** The machine that held the bottleneck longest inside [a, b), and the cause it held it for. */
function momentary(intervals, a, b) {
  const byMachine = new Map();
  const byCause = new Map();
  for (const iv of intervals) {
    const sec = overlap(iv, a, b);
    if (!sec || !iv.machineId) continue;
    byMachine.set(iv.machineId, (byMachine.get(iv.machineId) ?? 0) + sec);
    if (iv.cause) byCause.set(iv.cause, (byCause.get(iv.cause) ?? 0) + sec);
  }
  const top = (m) => [...m.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
  return { machineId: top(byMachine), cause: top(byCause) };
}

/** Seconds per active cause of one machine's trace periods inside [a, b). */
function causeSeconds(trace, id, a, b) {
  const out = Object.fromEntries(ACTIVE_CAUSES.map((c) => [c, 0]));
  for (const p of trace.machines.find((m) => m.id === id)?.periods ?? []) {
    const sec = overlap(p, a, b);
    if (sec > 0 && p.cause in out) out[p.cause] += sec;
  }
  return out;
}
const topOf = (causes) =>
  ACTIVE_CAUSES.reduce((best, c) => (causes[c] > causes[best] ? c : best), ACTIVE_CAUSES[0]);

/** One scenario run: the truth and each method's answer. */
export function evaluateRun(scenario, seed, { shiftMinutes = EVAL_SHIFT_MIN } = {}) {
  const config = scenario.build();
  const shiftSec = shiftMinutes * 60;
  const run = simulate(config, { seed, shiftMinutes, trace: true, events: true });
  const detection = detectBottlenecks(run.trace, {
    start: 0,
    end: shiftSec,
    minIntervalSec: MIN_INTERVAL_SEC,
    log: run.log,
  });
  const code = (id) => config.stations.find((s) => s.id === id)?.code ?? null;
  const window = truthWindow(scenario.truth, run, shiftSec);
  if (!window) return null; // the injected event did not happen in this run (not expected)

  // Utilisation method: the busiest machine over the shift; its dominant active state.
  const util = [...run.machines].sort((a, b) => b.utilisation - a.utilisation)[0];
  const utilCause = topOf(causeSeconds(run.trace, util.id, 0, shiftSec));
  const ours = momentary(detection.intervals, window[0], window[1]);
  // The cause-tagged active time of the detected bottleneck inside the truth interval.
  const windowCause = ours.machineId
    ? topOf(causeSeconds(run.trace, ours.machineId, window[0], window[1]))
    : null;
  return {
    scenario: scenario.id,
    seed,
    truth: { machines: scenario.truth.machines, cause: scenario.truth.cause, window },
    utilisation: { machine: code(util.id), cause: utilCause },
    apm: { machine: code(ours.machineId) },
    // `cause`: inside the window; `label`: the interval label as shift records carry it.
    ours: { machine: code(ours.machineId), cause: windowCause, label: ours.cause },
  };
}

const rate = (hits, n) => (n ? hits / n : null);

/** Detection accuracy per method and scenario, and cause precision/recall over all runs. */
export function scoreRuns(results) {
  const rows = results.filter(Boolean);
  const detection = {};
  for (const r of rows) {
    if (!r.truth.machines) continue; // the control has no injected machine
    const d = (detection[r.scenario] ??= { n: 0, utilisation: 0, apm: 0, ours: 0 });
    d.n += 1;
    for (const m of ['utilisation', 'apm', 'ours']) {
      if (r.truth.machines.includes(r[m].machine)) d[m] += 1;
    }
  }
  const detectionRates = Object.fromEntries(
    Object.entries(detection).map(([k, d]) => [
      k,
      {
        n: d.n,
        utilisation: rate(d.utilisation, d.n),
        apm: rate(d.apm, d.n),
        ours: rate(d.ours, d.n),
      },
    ]),
  );
  const overall = (m) => {
    const all = Object.values(detection);
    return rate(
      all.reduce((a, d) => a + d[m], 0),
      all.reduce((a, d) => a + d.n, 0),
    );
  };

  const attribution = (method) =>
    Object.fromEntries(
      ACTIVE_CAUSES.map((c) => {
        const predicted = rows.filter((r) => r[method].cause === c);
        const actual = rows.filter((r) => r.truth.cause === c);
        const tp = predicted.filter((r) => r.truth.cause === c).length;
        return [
          c,
          {
            precision: rate(tp, predicted.length),
            recall: rate(tp, actual.length),
            support: actual.length,
          },
        ];
      }),
    );
  const accuracy = (method) =>
    rate(rows.filter((r) => r[method].cause === r.truth.cause).length, rows.length);
  return {
    runs: rows.length,
    detection: {
      byScenario: detectionRates,
      overall: { utilisation: overall('utilisation'), apm: overall('apm'), ours: overall('ours') },
    },
    attribution: {
      ours: { accuracy: accuracy('ours'), perCause: attribution('ours') },
      baseline: { accuracy: accuracy('utilisation'), perCause: attribution('utilisation') },
    },
  };
}

/** Rework attribution by reject rate: where the dominant-cause rule starts to see rework. */
export function reworkSweep(rates, seeds) {
  return rates.map((r) => {
    const scenario = { ...SCENARIOS.find((s) => s.id === 'rework'), build: () => reworkLine(r) };
    const runs = seeds.map((seed) => evaluateRun(scenario, seed)).filter(Boolean);
    return {
      rejectRate: r,
      n: runs.length,
      recall: rate(runs.filter((x) => x.ours.cause === 'rework').length, runs.length),
      machine: rate(
        runs.filter((x) => ['M03', 'M04'].includes(x.ours.machine)).length,
        runs.length,
      ),
    };
  });
}

/** The whole evaluation: every scenario over `seeds`, the scores and the rework sweep. */
export function runEvaluation({
  seeds,
  sweepRates = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
  sweepSeeds = seeds,
} = {}) {
  const results = SCENARIOS.flatMap((s) => seeds.map((seed) => evaluateRun(s, seed)));
  return {
    shiftMinutes: EVAL_SHIFT_MIN,
    seeds: seeds.length,
    scenarios: SCENARIOS.map(({ id, title, truth }) => ({ id, title, truth })),
    scores: scoreRuns(results),
    reworkSweep: reworkSweep(sweepRates, sweepSeeds),
    results: results.filter(Boolean),
  };
}

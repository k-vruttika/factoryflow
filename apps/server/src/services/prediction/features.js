// Features and labels for bottleneck prediction (module 07). Pure: shared by the training worker
// and the API. Input per minute t: the last WINDOW minutes of every machine (one-hot dominant
// state, queue, output against rated speed). Labels: the bottleneck machine and cause at
// t + HORIZON (from the run's bottleneck intervals).
import { CAUSE_VALUES, MACHINE_STATE_VALUES, PREDICTION } from '@factoryflow/shared';

export const FEATURES_PER_MACHINE = MACHINE_STATE_VALUES.length + 2;
/** After the windows: the current bottleneck (one-hot) and how long it has held (scaled). */
const HOLD_SCALE_MIN = 60;

/** Bottleneck machine index and cause index at second `sec`, or null. */
function bottleneckAt(intervals, ids, sec) {
  const iv = intervals.find((x) => x.start <= sec && sec < x.end);
  const m = iv?.machineId ? ids.indexOf(iv.machineId) : -1;
  if (m < 0) return null;
  return { machine: m, cause: Math.max(0, CAUSE_VALUES.indexOf(iv.cause ?? 'process')) };
}

/**
 * One run's samples. `run`: { frames: [{ id, states, queues, output }] in station order,
 * speeds: units/min per station, buffers: capacity per station, intervals, bucketSec }.
 * Returns [{ t (minute), x: number[], label: {machine, cause} | null, current }].
 */
export function runSamples(
  run,
  ids,
  { horizonMin = PREDICTION.horizonMin, windowMin = PREDICTION.windowMin } = {},
) {
  const T = Math.min(...run.frames.map((f) => f.states.length));
  const bucket = run.bucketSec ?? 60;
  const perMinute = [];
  for (let t = 0; t < T; t++) {
    const v = [];
    run.frames.forEach((f, i) => {
      const s = MACHINE_STATE_VALUES.indexOf(f.states[t]);
      for (let k = 0; k < MACHINE_STATE_VALUES.length; k++) v.push(k === s ? 1 : 0);
      v.push(Math.log1p(f.queues[t] ?? 0) / Math.log1p(Math.max(1, run.buffers[i] ?? 2)));
      v.push(Math.min(1.5, (f.output[t] ?? 0) / Math.max(1, run.speeds[i] * (bucket / 60))));
    });
    perMinute.push(v);
  }
  const out = [];
  let held = 0;
  let prev = null;
  for (let t = 0; t < T; t++) {
    const current = bottleneckAt(run.intervals, ids, t * bucket + bucket / 2);
    held = current && prev && current.machine === prev.machine ? held + 1 : 1;
    prev = current;
    if (t < windowMin - 1) continue;
    const x = [];
    for (let w = t - windowMin + 1; w <= t; w++) x.push(...perMinute[w]);
    ids.forEach((_, i) => x.push(current?.machine === i ? 1 : 0));
    x.push(Math.min(1, (current ? held : 0) / HOLD_SCALE_MIN));
    const future = (t + horizonMin) * bucket + bucket / 2;
    out.push({
      t,
      x,
      label: t + horizonMin < T ? bottleneckAt(run.intervals, ids, future) : null,
      current,
    });
  }
  return out;
}

/**
 * Early warnings from per-minute predictions: an alert when another machine than the current
 * bottleneck is predicted with probability ≥ alertProbability, at most once per machine while
 * the same bottleneck holds, and not again within the cooldown. With the run's intervals, each alert is checked: did that machine become the
 * bottleneck within the horizon (plus 5 min grace), and how many minutes ahead?
 */
export function alertsFrom(preds, { intervals, ids, bucketSec = 60 } = {}, opts = PREDICTION) {
  const last = new Map();
  const alerts = [];
  // One warning per machine while the same bottleneck holds (an episode), and a cooldown.
  let episode = 0;
  let holder = null;
  const warned = new Set();
  for (const p of preds) {
    const now = p.current?.machine ?? null;
    if (now !== holder) {
      episode += 1;
      holder = now;
    }
    if (p.probability < opts.alertProbability) continue;
    if (p.current && p.current.machine === p.machine) continue;
    if (warned.has(`${episode}:${p.machine}`)) continue;
    if (p.t - (last.get(p.machine) ?? -Infinity) < opts.alertCooldownMin) continue;
    last.set(p.machine, p.t);
    warned.add(`${episode}:${p.machine}`);
    alerts.push({ t: p.t, machine: p.machine, cause: p.cause, probability: p.probability });
  }
  if (!intervals) return { alerts, shifts: [] };
  // Actual shifts: the start of every bottleneck hold of at least 2 minutes.
  const holds = [];
  for (const iv of intervals) {
    if (!iv.machineId) continue;
    const prev = holds.at(-1);
    if (prev && prev.machineId === iv.machineId && prev.end === iv.start) prev.end = iv.end;
    else holds.push({ machineId: iv.machineId, start: iv.start, end: iv.end });
  }
  const shifts = holds
    .slice(1)
    .filter((h) => h.end - h.start >= 120)
    .map((h) => ({ t: h.start / bucketSec, machine: ids.indexOf(h.machineId) }))
    .filter((s) => s.machine >= 0);
  const grace = opts.horizonMin + 5;
  for (const a of alerts) {
    const hit = shifts.find((s) => s.machine === a.machine && s.t > a.t && s.t <= a.t + grace);
    a.happened = Boolean(hit);
    a.leadMin = hit ? Math.round((hit.t - a.t) * 10) / 10 : null;
  }
  for (const s of shifts) {
    s.warned = alerts.some((a) => a.machine === s.machine && a.t < s.t && a.t >= s.t - grace);
  }
  return { alerts, shifts };
}

/** Summary of alerts against what happened. */
export function alertSummary({ alerts, shifts }) {
  const hits = alerts.filter((a) => a.happened);
  const leads = hits.map((a) => a.leadMin);
  return {
    alerts: alerts.length,
    hits: hits.length,
    precision: alerts.length ? hits.length / alerts.length : null,
    shifts: shifts.length,
    warned: shifts.filter((s) => s.warned).length,
    warnedShare: shifts.length ? shifts.filter((s) => s.warned).length / shifts.length : null,
    meanLeadMin: leads.length ? leads.reduce((a, b) => a + b, 0) / leads.length : null,
  };
}

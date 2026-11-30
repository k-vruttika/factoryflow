// Cause-attributed bottleneck detection (module 06, SYNOPSIS 9.2). Pure JS.
//
// Active Period Method (Roser, Nakano and Tanaka): a machine's active period is an unbroken
// stretch of active states (processing, rework, changeover, breakdown); waiting (blocked or
// starved) ends it. At any moment the bottleneck is the machine whose current active period is
// the longest. When the bottleneck moves from A to B, the time where A's and B's active periods
// overlap is the shifting phase.
//
// Each bottleneck interval is tagged with the cause that took most of the bottleneck machine's
// active time inside it, and with evidence from the run's incident log (the breakdown, the
// changeover or the rejects sending rework) so a shift record can point at its source.

import { ACTIVE_CAUSES, mergeActivePeriods } from './engine.js';

const ZERO_CAUSES = () => Object.fromEntries(ACTIVE_CAUSES.map((c) => [c, 0]));

const topCause = (causes) => {
  let best = ACTIVE_CAUSES[0];
  for (const c of ACTIVE_CAUSES) if (causes[c] > causes[best]) best = c;
  return best;
};

/** Seconds per cause of `periods` (sorted, cause-tagged) inside [a, b). */
function causesWithin(periods, a, b) {
  const out = ZERO_CAUSES();
  // Binary search for the first period that ends after a.
  let lo = 0;
  let hi = periods.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (periods[mid].end <= a) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < periods.length && periods[i].start < b; i++) {
    const p = periods[i];
    const sec = Math.min(b, p.end) - Math.max(a, p.start);
    if (sec > 0) out[p.cause] += sec;
  }
  return out;
}

/** Active period of a machine covering [a, b), or null (periods are sorted and disjoint). */
function coveringPeriod(active, a, b) {
  let lo = 0;
  let hi = active.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (active[mid].end <= a) lo = mid + 1;
    else hi = mid;
  }
  const p = active[lo];
  return p && p.start <= a && p.end >= b ? p : null;
}

/** Join neighbouring intervals of the same machine. */
function joinSame(intervals) {
  const out = [];
  for (const iv of intervals) {
    const prev = out.at(-1);
    if (prev && prev.machineId === iv.machineId && prev.end === iv.start) prev.end = iv.end;
    else out.push({ ...iv });
  }
  return out;
}

/** Give intervals shorter than `minSec` to their neighbour (noise from very short periods). */
function smooth(intervals, minSec) {
  if (!(minSec > 0) || intervals.length < 2) return intervals;
  let list = intervals;
  for (let pass = 0; pass < 8; pass++) {
    const out = [];
    let changed = false;
    for (let i = 0; i < list.length; i++) {
      const iv = list[i];
      if (iv.end - iv.start >= minSec) {
        out.push({ ...iv });
        continue;
      }
      changed = true;
      const prev = out.at(-1);
      if (prev) prev.end = iv.end;
      else if (list[i + 1]) list[i + 1] = { ...list[i + 1], start: iv.start };
      else out.push({ ...iv });
    }
    list = joinSame(out);
    if (!changed) break;
  }
  return list;
}

/**
 * Split a hold [start, end) of machine `m` at its breakdowns and changeovers lasting at least
 * `minSec` (touching periods of the same cause joined). Returns plain { machineId, start, end }.
 */
function splitByDisruption(hold, m, minSec) {
  if (!m) return [hold];
  const runs = [];
  for (const p of m.periods) {
    if (p.end <= hold.start || p.start >= hold.end) continue;
    if (p.cause !== 'breakdown' && p.cause !== 'changeover') continue;
    const a = Math.max(hold.start, p.start);
    const b = Math.min(hold.end, p.end);
    const last = runs.at(-1);
    if (last && last.cause === p.cause && last.end >= a) last.end = Math.max(last.end, b);
    else runs.push({ cause: p.cause, start: a, end: b });
  }
  const cuts = runs.filter((r) => r.end - r.start >= Math.max(minSec, 1));
  if (!cuts.length) return [hold];
  const out = [];
  let at = hold.start;
  for (const r of cuts) {
    if (r.start > at) out.push({ machineId: hold.machineId, start: at, end: r.start });
    out.push({ machineId: hold.machineId, start: r.start, end: r.end });
    at = r.end;
  }
  if (at < hold.end) out.push({ machineId: hold.machineId, start: at, end: hold.end });
  return out;
}

/** Incident from the log that best explains an interval of `machineId` with `cause`. */
function evidenceFor(log, machineId, cause, start, end) {
  if (!log?.length) return null;
  const overlap = (t, dur) => Math.min(end, t + dur) - Math.max(start, t);
  if (cause === 'breakdown' || cause === 'changeover') {
    let best = null;
    let bestSec = 0;
    let count = 0;
    for (const e of log) {
      if (e.type !== cause || e.machineId !== machineId) continue;
      const sec = overlap(e.t, e.durationSec ?? 0);
      if (sec <= 0) continue;
      count += 1;
      if (sec > bestSec) {
        best = e;
        bestSec = sec;
      }
    }
    if (!best) return null;
    return {
      type: cause,
      t: best.t,
      durationSec: best.durationSec ?? 0,
      count,
      ...(cause === 'changeover' && {
        fromProduct: best.from ?? null,
        toProduct: best.to ?? null,
        toBatch: best.toBatch ?? null,
      }),
    };
  }
  if (cause === 'rework') {
    // Rejects sent back to this machine shortly before or during the interval.
    const lookback = Math.max(600, (end - start) / 2);
    const bySource = new Map();
    for (const e of log) {
      if (e.type !== 'rework' || e.toMachineId !== machineId) continue;
      if (e.t < start - lookback || e.t >= end) continue;
      const s = bySource.get(e.machineId) ?? { count: 0, t: e.t };
      s.count += 1;
      bySource.set(e.machineId, s);
    }
    if (bySource.size === 0) return null;
    const [fromMachineId, s] = [...bySource].sort((a, b) => b[1].count - a[1].count)[0];
    const total = [...bySource.values()].reduce((a, v) => a + v.count, 0);
    return { type: 'rework', t: s.t, fromMachineId, count: s.count, total };
  }
  return null;
}

/**
 * Detect the bottleneck over time.
 *
 * trace: { machines: [{ id, periods: [{ start, end, cause }] }] } (as `simulate` returns with
 *   `trace: true`; only active periods are listed, sorted and possibly touching).
 * options: start (s, default 0), end (s, default the last period end), minIntervalSec (shorter
 *   bottleneck intervals are given to a neighbour, default 0), log (the incident log from
 *   `simulate` with `events: true`, for evidence).
 *
 * Returns { start, end, intervals, shifts, machines, primaryId }:
 * - intervals: [{ machineId, start, end, cause, causeShare, causes, evidence }], machineId null
 *   while no machine is active;
 * - shifts: [{ t, fromId, toId, cause, causeShare, causes, durationSec, overlapSec, evidence }],
 *   one per change of bottleneck machine (the first interval is not a shift);
 * - machines: [{ id, bottleneckSec, share, causes }] in trace order;
 * - primaryId: the machine that was the bottleneck for the longest time.
 */
export function detectBottlenecks(trace, options = {}) {
  const list = trace?.machines ?? [];
  const start = options.start ?? 0;
  const lastEnd = Math.max(start, ...list.map((m) => m.periods.at(-1)?.end ?? start));
  const end = options.end ?? lastEnd;
  const span = Math.max(0, end - start);

  const machines = list.map((m) => ({
    id: m.id,
    periods: m.periods,
    active: mergeActivePeriods(m.periods.map((p) => ({ ...p }))),
  }));

  // Every start and end of an active period splits the time line into segments.
  const cuts = new Set([start, end]);
  for (const m of machines) {
    for (const p of m.active) {
      if (p.start > start && p.start < end) cuts.add(p.start);
      if (p.end > start && p.end < end) cuts.add(p.end);
    }
  }
  const edges = [...cuts].sort((a, b) => a - b);

  // Momentary bottleneck of each segment: the longest covering active period (ties: upstream).
  const raw = [];
  for (let k = 0; k + 1 < edges.length; k++) {
    const a = edges[k];
    const b = edges[k + 1];
    let best = null;
    let bestLen = -1;
    for (const m of machines) {
      const p = coveringPeriod(m.active, a, b);
      if (p && p.end - p.start > bestLen) {
        best = m.id;
        bestLen = p.end - p.start;
      }
    }
    raw.push({ machineId: best, start: a, end: b });
  }

  const byId = new Map(machines.map((m) => [m.id, m]));
  const minSec = options.minIntervalSec ?? 0;
  const tag = (iv) => {
    const m = byId.get(iv.machineId);
    if (!m) return { ...iv, cause: null, causeShare: 0, causes: ZERO_CAUSES(), evidence: null };
    const causes = causesWithin(m.periods, iv.start, iv.end);
    const activeSec = ACTIVE_CAUSES.reduce((a, c) => a + causes[c], 0);
    const cause = topCause(causes);
    return {
      ...iv,
      cause,
      causeShare: activeSec > 0 ? causes[cause] / activeSec : 0,
      causes,
      evidence: evidenceFor(options.log, iv.machineId, cause, iv.start, iv.end),
    };
  };
  // Holds: how long each machine held the bottleneck. Shifts and shares are about holds.
  const holds = smooth(joinSame(raw), minSec).map(tag);
  // Timeline intervals: a hold split where its machine broke down or changed over for at least
  // minSec, so a short disruption inside a long hold keeps its own cause instead of being
  // outvoted by processing time (found by the section 14 evaluation).
  const intervals = holds.flatMap((h) =>
    splitByDisruption(h, byId.get(h.machineId), minSec).map(tag),
  );

  const shifts = [];
  let prev = null;
  for (const iv of holds) {
    if (iv.machineId === null) continue;
    if (prev && prev.machineId !== iv.machineId) {
      // Shifting phase: overlap of the old bottleneck's and the new one's active periods.
      const a = byId
        .get(prev.machineId)
        .active.find((p) => p.end >= prev.end && p.start < prev.end);
      const b = byId.get(iv.machineId).active.find((p) => p.end > iv.start && p.start <= iv.start);
      const overlapSec =
        a && b ? Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start)) : 0;
      shifts.push({
        t: iv.start,
        fromId: prev.machineId,
        toId: iv.machineId,
        cause: iv.cause,
        causeShare: iv.causeShare,
        causes: iv.causes,
        durationSec: iv.end - iv.start,
        overlapSec,
        evidence: iv.evidence,
      });
    }
    prev = iv;
  }

  const summary = machines.map((m) => {
    const causes = ZERO_CAUSES();
    let sec = 0;
    for (const iv of holds) {
      if (iv.machineId !== m.id) continue;
      sec += iv.end - iv.start;
      for (const c of ACTIVE_CAUSES) causes[c] += iv.causes[c];
    }
    return { id: m.id, bottleneckSec: sec, share: span > 0 ? sec / span : 0, causes };
  });
  const primary = summary.reduce((a, m) => (a && a.bottleneckSec >= m.bottleneckSec ? a : m), null);

  return {
    start,
    end,
    intervals,
    shifts,
    machines: summary,
    primaryId: primary && primary.bottleneckSec > 0 ? primary.id : null,
  };
}

/**
 * Build a trace from sampled machine states (for example the mock stream's ticks): each tick
 * says the state of a machine from its time until the next tick of that machine.
 * ticks: [{ t, machineId, state }] in time order; tickSec: the sampling step.
 */
export function traceFromTicks(ticks, { tickSec = 60 } = {}) {
  const active = new Set(ACTIVE_CAUSES);
  const byMachine = new Map();
  for (const e of ticks) {
    if (e.type && e.type !== 'tick') continue;
    if (!byMachine.has(e.machineId)) byMachine.set(e.machineId, []);
    if (!active.has(e.state)) continue;
    const periods = byMachine.get(e.machineId);
    const last = periods.at(-1);
    if (last && last.end === e.t && last.cause === e.state) last.end = e.t + tickSec;
    else periods.push({ start: e.t, end: e.t + tickSec, cause: e.state });
  }
  return { machines: [...byMachine].map(([id, periods]) => ({ id, periods })) };
}

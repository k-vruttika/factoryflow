// Unit flow of a run (replication 0): per-machine counters over time, packing into cases and a
// sample of unit journeys, as made by the sim engine's `flow` option. Shared by the server
// (storage and live chunks) and the client (Flow view, 3D units).
//
// flow = {
//   bucketSec,
//   totals: { entered, good, rejected, reworked, scrapped, inSystem, cases, packed, openCaseUnits },
//   products: [{ index, name, packSize, good, cases, open }],
//   machines: [{ id, code, name, totals, samples: [[in, out, rejected, reworked, scrapped, wip]] }],
//   cases: [cumulative cases at the end of each bucket],
//   units: { every, events: [[t, unitId, code, stationIndex, extra]], truncated },
// }

/** Engine options for the stored replication. */
// One unit in 20 is followed: a busy line (about 20,000 units a shift, a dozen events each)
// stays well under the cap for the whole shift.
export const FLOW_OPTIONS = Object.freeze({ bucketSec: 60, unitEvery: 20, maxUnitEvents: 30_000 });

/** Unit event codes (the engine's UNIT_EVENTS order). */
export const FLOW_UNIT_EVENTS = Object.freeze([
  'enter',
  'start',
  'pass',
  'reject',
  'rework',
  'scrap',
  'pack',
]);
const EV = Object.fromEntries(FLOW_UNIT_EVENTS.map((k, i) => [k, i]));
export const FLOW_EVENT_CODES = Object.freeze(EV);

export const FLOW_COUNTERS = Object.freeze([
  'in',
  'out',
  'rejected',
  'reworked',
  'scrapped',
  'wip',
]);
export const FLOW_COUNTER_LABELS = Object.freeze({
  in: 'In',
  out: 'Out',
  rejected: 'Rejected',
  reworked: 'Reworked',
  scrapped: 'Scrapped',
  wip: 'WIP',
});

/** Playback speeds of the Flow view (simulated seconds per real second). */
export const FLOW_SPEEDS = Object.freeze([1, 10, 60]);

/** Buckets per live chunk (one simulated hour at one-minute buckets). */
export const FLOW_CHUNK_BUCKETS = 60;
/** Live chunks are sent at least this far apart. */
export const FLOW_CHUNK_GAP_MS = 150;

/** The flow split into time chunks for live sending (sim:flow), in order. */
export function flowChunks(flow, meta = {}) {
  const n = flow.cases.length;
  const count = Math.max(1, Math.ceil(n / FLOW_CHUNK_BUCKETS));
  const out = [];
  for (let k = 0; k < count; k++) {
    const from = k * FLOW_CHUNK_BUCKETS;
    const to = Math.min(n, from + FLOW_CHUNK_BUCKETS);
    const fromSec = from * flow.bucketSec;
    const toSec = k === count - 1 ? Infinity : to * flow.bucketSec;
    const final = k === count - 1;
    out.push({
      ...meta,
      index: k,
      count,
      bucketSec: flow.bucketSec,
      from,
      machines: flow.machines.map((m) => ({
        id: m.id,
        code: m.code,
        name: m.name,
        samples: m.samples.slice(from, to),
      })),
      cases: flow.cases.slice(from, to),
      events: flow.units.events.filter((e) => e[0] >= fromSec && e[0] < toSec),
      every: flow.units.every,
      // Known only at the end of the shift.
      ...(final && {
        totals: flow.totals,
        products: flow.products,
        truncated: flow.units.truncated,
      }),
    });
  }
  return out;
}

/**
 * Add a live chunk to a flow being built (null to start). Chunks must come in order; the
 * result's `upToSec` is how far the flow is known. Returns a new object.
 */
export function mergeFlowChunk(acc, chunk) {
  const base = acc ?? {
    bucketSec: chunk.bucketSec,
    machines: chunk.machines.map((m) => ({ id: m.id, code: m.code, name: m.name, samples: [] })),
    cases: [],
    units: { every: chunk.every, events: [], truncated: false },
    products: [],
    totals: null,
    complete: false,
  };
  const machines = base.machines.map((m, i) => ({
    ...m,
    samples: [...m.samples, ...(chunk.machines[i]?.samples ?? [])],
  }));
  const cases = [...base.cases, ...chunk.cases];
  const complete = chunk.index === chunk.count - 1;
  return {
    ...base,
    machines,
    cases,
    units: {
      every: chunk.every ?? base.units.every,
      events: [...base.units.events, ...chunk.events],
      truncated: complete ? Boolean(chunk.truncated) : base.units.truncated,
    },
    products: chunk.products ?? base.products,
    totals: chunk.totals ?? base.totals,
    complete,
    upToSec: cases.length * base.bucketSec,
  };
}

const sampleAt = (samples, k) => (k < 0 ? null : samples[Math.min(k, samples.length - 1)]);

/**
 * Counters at time t (seconds): per machine { in, out, rejected, reworked, scrapped, wip },
 * cumulative cases, and line totals (good = out of the last machine; entered = in of the
 * first). Bucket resolution: the counts at the end of the bucket before t.
 */
export function flowAt(flow, t) {
  const k = Math.floor(t / flow.bucketSec) - 1;
  const machines = flow.machines.map((m) => {
    const s = sampleAt(m.samples, k) ?? [0, 0, 0, 0, 0, 0];
    return Object.fromEntries(FLOW_COUNTERS.map((key, i) => [key, s[i]]));
  });
  const cases = k < 0 ? 0 : (flow.cases[Math.min(k, flow.cases.length - 1)] ?? 0);
  const sum = (key) => machines.reduce((a, m) => a + m[key], 0);
  const entered = machines[0]?.in ?? 0;
  const good = machines.at(-1)?.out ?? 0;
  const scrapped = sum('scrapped');
  return {
    machines,
    cases,
    entered,
    good,
    rejected: sum('rejected'),
    reworked: sum('reworked'),
    scrapped,
    inLine: entered - good - scrapped,
  };
}

/** Events of each sampled unit, in time order: Map(unitId → [[t, code, station, extra]]). */
export function unitJourneys(flow) {
  const by = new Map();
  for (const [t, id, code, station, extra] of flow.units.events) {
    if (!by.has(id)) by.set(id, []);
    by.get(id).push([t, code, station, extra]);
  }
  return by;
}

/**
 * Where a sampled unit is at time t, from its journey: null before it enters or once it has
 * left the line (passed the last machine, or scrapped); else { station, phase, rework,
 * attempts } with phase `queue` (in the station's buffer) or `work` (being processed). A
 * passed unit is shown in the next station's buffer. `rework` is true from being sent back
 * until it passes the machine that rejected it again.
 */
export function unitStateAt(journey, t, lastStation) {
  if (!journey?.length || journey[0][0] > t) return null;
  let state = null;
  let reworkFrom = -1;
  let attempts = 0;
  for (const [et, code, station, extra] of journey) {
    if (et > t) break;
    if (code === EV.enter) state = { station, phase: 'queue' };
    else if (code === EV.start) state = { station, phase: 'work' };
    else if (code === EV.pass) {
      if (station >= reworkFrom) reworkFrom = -1;
      if (station >= lastStation) return null;
      state = { station: station + 1, phase: 'queue' };
    } else if (code === EV.rework) {
      reworkFrom = station;
      attempts += 1;
      state = { station: extra, phase: 'queue' };
    } else if (code === EV.scrap || code === EV.pack) return null;
  }
  return state && { ...state, rework: reworkFrom >= 0, attempts };
}

/**
 * The sampled units in the line at time t (for the 2D strip and the 3D twin): [{ id, station,
 * phase, rework, attempts }]. `journeys` from unitJourneys.
 */
export function unitsAt(journeys, t, lastStation) {
  const out = [];
  for (const [id, journey] of journeys) {
    const s = unitStateAt(journey, t, lastStation);
    if (s) out.push({ id, ...s });
  }
  return out;
}

/** Seconds a unit takes to move between places in the animations. */
export const FLOW_TRAVEL_SEC = 12;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Where a sampled unit is at time t, as a move between two places, for animation: null when
 * not in the line; else { from, to, frac, rework, attempts, stage }. A place is
 * { station, at: 'queue' | 'machine' | 'exit' }; frac (0..1) is how far along from → to.
 * `stage` = how many machines it has passed (its look changes with it).
 */
export function unitTrackAt(journey, t, lastStation) {
  const state = unitStateAt(journey, t, lastStation);
  let i = -1;
  for (let k = 0; k < (journey?.length ?? 0); k++) {
    if (journey[k][0] <= t) i = k;
    else break;
  }
  if (i < 0) return null;
  // Closing a case is logged with the last pass: animate it as that pass (towards packing).
  if (journey[i][1] === EV.pack && i > 0) i -= 1;
  const [et, code, station, extra] = journey[i];
  const next = journey[i + 1]?.[0] ?? Infinity;
  let stage = 0;
  for (let k = 0; k <= i; k++)
    if (journey[k][1] === EV.pass) stage = Math.max(stage, journey[k][2] + 1);
  const meta = { rework: state?.rework ?? false, attempts: state?.attempts ?? 0, stage };
  const place = (st, at) => ({ station: st, at });
  const travel = (span) => clamp01((t - et) / Math.max(0.001, Math.min(FLOW_TRAVEL_SEC, span)));
  switch (code) {
    case EV.enter:
      return { from: place(station, 'queue'), to: place(station, 'queue'), frac: 1, ...meta };
    case EV.start:
      return {
        from: place(station, 'queue'),
        to: place(station, 'machine'),
        frac: travel(Math.max(1, (next - et) / 2)),
        ...meta,
      };
    case EV.pass: {
      if (station >= lastStation) {
        const frac = clamp01((t - et) / FLOW_TRAVEL_SEC);
        if (frac >= 1) return null; // packed: it is in a case now
        return { from: place(station, 'machine'), to: place(station, 'exit'), frac, ...meta };
      }
      return {
        from: place(station, 'machine'),
        to: place(station + 1, 'queue'),
        frac: travel(next - et),
        ...meta,
      };
    }
    case EV.reject:
      return { from: place(station, 'machine'), to: place(station, 'machine'), frac: 1, ...meta };
    case EV.rework:
      return {
        from: place(station, 'machine'),
        to: place(extra, 'queue'),
        frac: travel(next - et),
        ...meta,
      };
    default:
      return null; // scrapped or packed
  }
}

/** One unit's journey as readable steps: [{ t, type, station, toStation?, caseNo? }]. */
export function journeySteps(journey) {
  return (journey ?? []).map(([t, code, station, extra]) => ({
    t,
    type: FLOW_UNIT_EVENTS[code],
    station,
    ...(code === EV.rework && { toStation: extra }),
    ...(code === EV.pack && { caseNo: extra }),
  }));
}

/**
 * Units to cases as a waterfall: entered, minus scrapped, minus still in the line, = good;
 * minus units in open (part-filled) cases, = packed into cases. Each step: { key, label,
 * value, kind: 'total' | 'loss' }. Uses the end-of-shift totals.
 */
export function flowWaterfall(totals) {
  if (!totals) return [];
  const neg = (x) => (x ? -x : 0);
  return [
    { key: 'entered', label: 'Units in', value: totals.entered, kind: 'total' },
    { key: 'scrapped', label: 'Scrapped', value: neg(totals.scrapped), kind: 'loss' },
    { key: 'inSystem', label: 'Still in the line', value: neg(totals.inSystem), kind: 'loss' },
    { key: 'good', label: 'Good units', value: totals.good, kind: 'total' },
    { key: 'open', label: 'In open cases', value: neg(totals.openCaseUnits), kind: 'loss' },
    { key: 'packed', label: 'Packed in cases', value: totals.packed, kind: 'total' },
  ];
}

/**
 * The sampled units ready for lookups at a moment: [{ id, journey, start, end }], where end is
 * when the unit has surely left the line (Infinity while it may still be in it).
 */
export function trackIndex(flow) {
  const lastStation = (flow?.machines?.length ?? 1) - 1;
  const out = [];
  for (const [id, journey] of unitJourneys(flow ?? { units: { events: [] } })) {
    const [t, code, station] = journey.at(-1);
    const done =
      code === EV.scrap || code === EV.pack || (code === EV.pass && station >= lastStation);
    out.push({ id, journey, start: journey[0][0], end: done ? t + FLOW_TRAVEL_SEC : Infinity });
  }
  return out;
}

/** Animation tracks of the units in the line at time t: [{ id, from, to, frac, rework, … }]. */
export function tracksAt(index, t, lastStation) {
  const out = [];
  for (const u of index) {
    if (u.start > t || u.end < t) continue;
    const track = unitTrackAt(u.journey, t, lastStation);
    if (track) out.push({ id: u.id, ...track });
  }
  return out;
}

/** Rework loops seen in the sampled journeys: [[fromStation, toStation]]. */
export function reworkLinks(flow) {
  const seen = new Map();
  for (const [, , code, station, extra] of flow?.units?.events ?? []) {
    if (code === EV.rework) seen.set(`${station}>${extra}`, [station, extra]);
  }
  return [...seen.values()];
}

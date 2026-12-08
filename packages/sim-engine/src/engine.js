// One replication of a serial production line (SYNOPSIS 9.1). Pure JS: no Node or DOM APIs.
//
// Model
// - Stations run in flow order. Each has a finite input buffer (`bufferCapacity` units waiting);
//   the first station is fed by arrivals (`saturated`: a unit is always ready; `poisson`:
//   random arrivals at `ratePerMin` into an unbounded infeed).
// - Blocking after service: a finished unit waits on its machine until the next buffer has room.
//   Starving: an idle machine with nothing to work on.
// - Breakdowns: time to failure ~ Exp(MTBF) in calendar time, repair ~ Exp(MTTR). A breakdown
//   pauses the work in hand (processing or changeover), which resumes after the repair.
// - Changeovers: when a machine starts a unit of another product (the next batch), it first
//   spends `sameTypeMin` (same product type) or `crossTypeMin` minutes changing over.
// - Rejects: each finished unit is rejected with the machine's `rejectRate`. With a rework route
//   from that machine, the unit goes back to the route's target machine (a priority rework
//   queue) and counts as rework until it passes the machine that rejected it; after
//   `maxAttempts` reworks, or without a route, it is scrapped.
// - Forced breakdowns (`config.forcedBreakdowns`, for experiments with a known ground truth):
//   [{ stationId, atMin, repairMin }] stops that machine at a set time for a set repair time,
//   on top of (and independent of) its random breakdowns.
//
// Every machine records the time it spends in each state. Active states carry their cause tag
// (process, rework, changeover, breakdown); waiting states are blocked and starved.
//
// Unit flow (`options.flow`, see FLOW_DEFAULTS): every unit has an id. Per machine and per time
// bucket it counts units in (into its buffer or rework queue), out (handed on, or off the line
// at the end), rejected, reworked (sent back) and scrapped; WIP at a machine = in - out -
// rejected. The last machine packs good units into cases of the product's `packSize` (from the
// batch, else `config.packSize`, else 12). Unit events (enter, start, pass, reject, rework,
// scrap, pack) are kept for a sample of units (every `unitEvery`-th) up to `maxUnitEvents`.
// Flow tracking draws no random numbers, so results are identical with or without it.

import { EventQueue } from './heap.js';
import { createSampler } from './distributions.js';
import { createRng, streamSeed, toSeed } from './rng.js';

export const EVENT_TYPES = Object.freeze([
  'arrival',
  'start',
  'finish',
  'breakdown',
  'repair',
  'changeover',
  'rework',
]);

/** Machine states. The first four are active and are the cause tags of active periods. */
export const MACHINE_STATES = Object.freeze([
  'process',
  'rework',
  'changeover',
  'breakdown',
  'blocked',
  'starved',
]);
export const ACTIVE_CAUSES = Object.freeze(['process', 'rework', 'changeover', 'breakdown']);
const ACTIVE = new Set(ACTIVE_CAUSES);

/** Thrown when `shouldStop` asks a running replication to stop (cancelled run). */
export class SimulationStopped extends Error {
  constructor() {
    super('Simulation stopped');
    this.name = 'SimulationStopped';
  }
}

const DEFAULT_BUFFER = 2;
export const DEFAULT_PACK_SIZE = 12;
export const FLOW_DEFAULTS = Object.freeze({ bucketSec: 60, unitEvery: 10, maxUnitEvents: 20_000 });
/** Unit event codes in `flow.units.events` rows: [t, unitId, code, stationIndex, extra]. */
export const UNIT_EVENTS = Object.freeze([
  'enter',
  'start',
  'pass',
  'reject',
  'rework',
  'scrap',
  'pack',
]);
const UE = Object.fromEntries(UNIT_EVENTS.map((k, i) => [k, i]));
const STOP_CHECK_EVERY = 8192;
// Random streams, one per purpose and station, so changing one machine leaves the random
// numbers of the others alone (common random numbers across scenarios).
const STREAM = { arrivals: 0, process: 100, failures: 1100, rejects: 2100 };

const fail = (message) => {
  throw new Error(`Invalid simulation config: ${message}`);
};

/** Checks the config and resolves rework routes to station indexes. */
function prepare(config) {
  const stations = config?.stations;
  if (!Array.isArray(stations) || stations.length === 0) fail('needs at least one station');
  const index = new Map();
  stations.forEach((s, i) => {
    const name = s.code ?? s.id ?? `#${i + 1}`;
    if (index.has(s.id)) fail(`duplicate station id ${s.id}`);
    index.set(s.id, i);
    if (!(s.speed > 0)) fail(`${name}: speed must be more than 0`);
    if (!(s.mtbfMin > 0) || !(s.mttrMin > 0)) fail(`${name}: MTBF and MTTR must be more than 0`);
    if (!(s.rejectRate >= 0 && s.rejectRate <= 1)) fail(`${name}: reject rate must be 0 to 1`);
    const cap = s.bufferCapacity ?? DEFAULT_BUFFER;
    if (!Number.isInteger(cap) || cap < 1)
      fail(`${name}: buffer capacity must be a whole number ≥ 1`);
  });
  const arrival = config.arrival ?? { kind: 'saturated' };
  if (arrival.kind === 'poisson' && !(arrival.ratePerMin > 0)) fail('arrival rate must be > 0');
  if (arrival.kind !== 'poisson' && arrival.kind !== 'saturated') fail('unknown arrival kind');

  const routes = new Array(stations.length).fill(null);
  for (const r of config.rework ?? []) {
    const from = index.get(r.fromId);
    const to = index.get(r.toId);
    if (from === undefined || to === undefined) fail('rework route names an unknown machine');
    if (to > from) fail('rework must go back to the same or an earlier machine');
    routes[from] = { to, maxAttempts: r.maxAttempts ?? 1 };
  }
  const batches = (config.batches ?? []).filter((b) => b.quantity > 0);
  const forced = (config.forcedBreakdowns ?? []).map((f) => {
    const i = index.get(f.stationId);
    if (i === undefined) fail('a forced breakdown names an unknown machine');
    if (!(f.atMin >= 0) || !(f.repairMin > 0))
      fail('a forced breakdown needs atMin ≥ 0 and repairMin > 0');
    return { i, atSec: f.atMin * 60, repairSec: f.repairMin * 60 };
  });
  return { stations, arrival, routes, batches, forced };
}

/**
 * Simulate one shift.
 * options: seed, shiftMinutes (default 480), warmupMinutes (statistics start after it),
 *   timeline ({ bucketSec }: per-bucket state seconds, queue and output per machine),
 *   events (true: breakdown, repair, changeover and rework events), trace (true: every state
 *   change and cause-tagged period per machine), shouldStop (() => boolean, polled),
 *   flow (true or { bucketSec, unitEvery, maxUnitEvents }: unit flow and packing, see above).
 */
export function simulate(config, options = {}) {
  const { stations: cfgs, arrival, routes, batches, forced } = prepare(config);
  const seed = toSeed(options.seed ?? 1);
  const shiftSec = (options.shiftMinutes ?? 480) * 60;
  const warmSec = Math.min((options.warmupMinutes ?? config.warmupMin ?? 0) * 60, shiftSec);
  const observed = shiftSec - warmSec;
  const bucketSec = options.timeline ? (options.timeline.bucketSec ?? 60) : 0;
  const nBuckets = bucketSec ? Math.ceil(shiftSec / bucketSec) : 0;
  const trace = Boolean(options.trace);
  const log = options.events ? [] : null;
  const shouldStop = options.shouldStop;
  const breakdownsOn = config.breakdowns !== false;
  const saturated = arrival.kind === 'saturated';
  const flowOpts = options.flow
    ? { ...FLOW_DEFAULTS, ...(options.flow === true ? {} : options.flow) }
    : null;
  const fBucket = flowOpts?.bucketSec ?? 0;
  const fBuckets = flowOpts ? Math.ceil(shiftSec / fBucket) : 0;
  const arrivalRng = createRng(streamSeed(seed, STREAM.arrivals));

  const q = new EventQueue();
  let now = 0;
  const clip = (a, b) => Math.max(0, Math.min(b, shiftSec) - Math.max(a, warmSec));
  const counting = () => now >= warmSec;

  const newBucket = () => ({
    process: 0,
    rework: 0,
    changeover: 0,
    breakdown: 0,
    blocked: 0,
    starved: 0,
    qArea: 0,
    qMax: 0,
    out: 0,
  });

  /** Spread `w` per second over [a, b) into the buckets under `key` (and track the max). */
  function spread(buckets, key, a, b, w = 1) {
    if (!buckets) return;
    b = Math.min(b, shiftSec);
    let k = Math.floor(a / bucketSec);
    while (a < b && k < nBuckets) {
      const edge = Math.min(b, (k + 1) * bucketSec);
      buckets[k][key] += (edge - a) * w;
      if (key === 'qArea' && w > buckets[k].qMax) buckets[k].qMax = w;
      a = edge;
      k += 1;
    }
  }

  const S = cfgs.map((cfg, i) => ({
    i,
    cfg,
    id: cfg.id,
    capacity: i === 0 && !saturated ? Infinity : (cfg.bufferCapacity ?? DEFAULT_BUFFER),
    queue: [],
    rq: [], // rework queue: served first, not limited by the buffer
    phase: 'idle', // idle | reserved | changeover | working | blocked
    unit: null,
    down: false,
    timer: null, // the pending start / changeover / finish event
    paused: null, // { type, remaining, dur } while down
    coDur: 0,
    lastProduct: null,
    state: 'starved',
    since: 0,
    acc: { process: 0, rework: 0, changeover: 0, breakdown: 0, blocked: 0, starved: 0 },
    qLen: 0,
    qSince: 0,
    qArea: 0,
    qMax: 0,
    sampler: createSampler(createRng(streamSeed(seed, STREAM.process + i)), cfg),
    failRng: createRng(streamSeed(seed, STREAM.failures + i)),
    rejectRng: createRng(streamSeed(seed, STREAM.rejects + i)),
    processed: 0,
    passed: 0,
    rejects: 0,
    scrapped: 0,
    reworkSent: 0,
    reworkIn: 0,
    breakdowns: 0,
    changeovers: 0,
    periods: trace ? [] : null,
    changes: trace ? [{ t: 0, state: 'starved' }] : null,
    buckets: nBuckets ? Array.from({ length: nBuckets }, newBucket) : null,
    // Unit flow over the whole shift (no warm-up cut): totals and [in, out, rejected,
    // reworked, scrapped] per bucket.
    flow: flowOpts
      ? {
          in: 0,
          out: 0,
          rejected: 0,
          reworked: 0,
          scrapped: 0,
          b: Array.from({ length: fBuckets }, () => [0, 0, 0, 0, 0]),
        }
      : null,
  }));
  const last = S.length - 1;

  // ---- statistics ----

  function closeState(s, t) {
    const a = s.since;
    if (t <= a) return;
    s.acc[s.state] += clip(a, t);
    spread(s.buckets, s.state, a, t);
    if (trace && ACTIVE.has(s.state)) {
      const prev = s.periods.at(-1);
      if (prev && prev.end === a && prev.cause === s.state) prev.end = t;
      else s.periods.push({ start: a, end: t, cause: s.state });
    }
  }

  function stateOf(s) {
    if (s.down) return 'breakdown';
    switch (s.phase) {
      case 'idle':
        return 'starved';
      case 'changeover':
        return 'changeover';
      case 'working':
        return s.unit.rework ? 'rework' : 'process';
      case 'blocked':
        return 'blocked';
      default:
        return s.state; // reserved lasts no time
    }
  }

  function refresh(s) {
    const next = stateOf(s);
    if (next === s.state) return;
    closeState(s, now);
    s.state = next;
    s.since = now;
    if (trace) {
      const prev = s.changes.at(-1);
      if (prev.t === now) {
        prev.state = next;
        const before = s.changes.at(-2);
        if (before && before.state === next) s.changes.pop();
      } else s.changes.push({ t: now, state: next });
    }
  }

  function queueChanged(s) {
    const len = s.queue.length + s.rq.length;
    if (len === s.qLen) return;
    s.qArea += s.qLen * clip(s.qSince, now);
    spread(s.buckets, 'qArea', s.qSince, now, s.qLen);
    s.qLen = len;
    s.qSince = now;
    if (len > s.qMax && counting()) s.qMax = len;
  }

  let wip = 0;
  let wipSince = 0;
  let wipArea = 0;
  function wipChanged(delta) {
    wipArea += wip * clip(wipSince, now);
    wip += delta;
    wipSince = now;
  }

  const record = (type, s, extra) => {
    if (log) log.push({ t: now, type, machineId: s.id, ...extra });
  };

  // ---- unit flow ----

  const FIELD = { in: 0, out: 1, rejected: 2, reworked: 3, scrapped: 4 };
  const unitEvents = flowOpts ? [] : null;
  let unitEventsTruncated = false;
  const packs = []; // per product index: { good, cases, open }
  const caseBuckets = flowOpts ? new Array(fBuckets).fill(0) : null;
  const packSizeOf = (p) => {
    const n = batches[p]?.packSize ?? config.packSize ?? DEFAULT_PACK_SIZE;
    return Number.isInteger(n) && n >= 1 ? n : DEFAULT_PACK_SIZE;
  };
  const fbucket = () => Math.min(fBuckets - 1, Math.floor(now / fBucket));

  function tally(s, key) {
    if (!s.flow) return;
    s.flow[key] += 1;
    s.flow.b[fbucket()][FIELD[key]] += 1;
  }
  function unitEvent(type, unit, s, extra = 0) {
    if (!unitEvents || (unit.id - 1) % flowOpts.unitEvery !== 0) return;
    if (unitEvents.length >= flowOpts.maxUnitEvents) {
      unitEventsTruncated = true;
      return;
    }
    unitEvents.push([Math.round(now * 10) / 10, unit.id, UE[type], s ? s.i : -1, extra]);
  }
  /** A good unit leaves the last machine: into the open case of its product. */
  function pack(unit) {
    if (!flowOpts) return;
    const p = (packs[unit.product] ??= { good: 0, cases: 0, open: 0 });
    p.good += 1;
    p.open += 1;
    if (p.open === packSizeOf(unit.product)) {
      p.open = 0;
      p.cases += 1;
      caseBuckets[fbucket()] += 1;
      unitEvent('pack', unit, S[last], p.cases);
    }
  }

  // ---- supply ----

  let batchIdx = 0;
  let batchLeft = batches[0]?.quantity ?? 0;
  let unitSeq = 0;
  let arrivals = 0;
  let awaitingArrival = false;
  const supplyLeft = () => batches.length === 0 || batchIdx < batches.length;

  function nextUnit() {
    if (!supplyLeft()) return null;
    const product = batches.length ? batchIdx : 0;
    if (batches.length) {
      batchLeft -= 1;
      if (batchLeft === 0) {
        batchIdx += 1;
        batchLeft = batches[batchIdx]?.quantity ?? 0;
      }
    }
    unitSeq += 1;
    return { id: unitSeq, product, attempts: 0, rework: false, reworkFrom: -1 };
  }

  const productName = (p) => batches[p]?.name ?? `Product ${p + 1}`;
  const productType = (p) => batches[p]?.productType ?? null;

  // ---- machine logic ----

  function setTimer(s, type, delay, extra) {
    s.timer = q.push({ t: now + delay, type, s: s.i, ...extra });
  }

  function tryStart(s) {
    if (s.down || s.phase !== 'idle') return;
    let unit = s.rq.shift();
    let fromQueue = false;
    if (!unit) {
      unit = s.queue.shift();
      fromQueue = Boolean(unit);
    }
    if (!unit) {
      if (s.i === 0 && saturated && !awaitingArrival && supplyLeft()) {
        awaitingArrival = true;
        q.push({ t: now, type: 'arrival' });
      }
      refresh(s);
      return;
    }
    queueChanged(s);
    s.unit = unit;
    s.phase = 'reserved';
    if (s.lastProduct !== null && unit.product !== s.lastProduct) {
      const same = productType(unit.product) === productType(s.lastProduct);
      const dur = (same ? s.cfg.changeover?.sameTypeMin : s.cfg.changeover?.crossTypeMin) ?? 0;
      s.coDur = dur * 60;
      if (s.coDur > 0) setTimer(s, 'changeover', 0);
      else setTimer(s, 'start', 0);
    } else setTimer(s, 'start', 0);
    if (fromQueue) pullFromUpstream(s);
  }

  /** Room appeared in s's buffer: a blocked upstream machine hands over its unit. */
  function pullFromUpstream(s) {
    const up = S[s.i - 1];
    if (!up || up.phase !== 'blocked' || s.queue.length >= s.capacity) return;
    s.queue.push(up.unit);
    tally(up, 'out');
    tally(s, 'in');
    queueChanged(s);
    up.unit = null;
    up.phase = 'idle';
    tryStart(up);
    refresh(up);
  }

  function release(s) {
    s.unit = null;
    s.phase = 'idle';
    tryStart(s);
    refresh(s);
  }

  // ---- event handlers ----

  function onArrival() {
    awaitingArrival = false;
    const unit = nextUnit();
    if (!unit) return;
    arrivals += 1;
    wipChanged(1);
    const s0 = S[0];
    s0.queue.push(unit);
    tally(s0, 'in');
    unitEvent('enter', unit, s0);
    queueChanged(s0);
    if (!saturated && supplyLeft()) {
      q.push({ t: now + arrivalRng.exponential(60 / arrival.ratePerMin), type: 'arrival' });
    }
    tryStart(s0);
  }

  function onChangeover(s) {
    s.phase = 'changeover';
    if (counting()) s.changeovers += 1;
    record('changeover', s, {
      durationSec: s.coDur,
      from: productName(s.lastProduct),
      to: productName(s.unit.product),
      toBatch: s.unit.product,
    });
    refresh(s);
    setTimer(s, 'start', s.coDur);
  }

  function onStart(s) {
    s.phase = 'working';
    s.lastProduct = s.unit.product;
    unitEvent('start', s.unit, s);
    refresh(s);
    setTimer(s, 'finish', s.sampler.sample());
  }

  function onFinish(s) {
    const unit = s.unit;
    const count = counting();
    if (count) s.processed += 1;
    const out = s.buckets && Math.floor(now / bucketSec);
    if (s.cfg.rejectRate > 0 && s.rejectRng.next() < s.cfg.rejectRate) {
      if (count) s.rejects += 1;
      tally(s, 'rejected');
      unitEvent('reject', unit, s);
      const route = routes[s.i];
      if (route && unit.attempts < route.maxAttempts) {
        unit.attempts += 1;
        unit.rework = true;
        unit.reworkFrom = s.i;
        if (count) s.reworkSent += 1;
        tally(s, 'reworked');
        unitEvent('rework', unit, s, route.to);
        record('rework', s, { toMachineId: S[route.to].id, unitId: unit.id });
        q.push({ t: now, type: 'rework', s: route.to, unit });
      } else {
        if (count) s.scrapped += 1;
        tally(s, 'scrapped');
        unitEvent('scrap', unit, s);
        wipChanged(-1);
      }
      release(s);
      return;
    }
    if (unit.rework && unit.reworkFrom === s.i) {
      unit.rework = false;
      unit.reworkFrom = -1;
    }
    if (count) s.passed += 1;
    if (s.buckets && out < nBuckets) s.buckets[out].out += 1;
    unitEvent('pass', unit, s);
    if (s.i === last) {
      tally(s, 'out');
      pack(unit);
      wipChanged(-1);
      release(s);
      return;
    }
    const next = S[s.i + 1];
    if (next.queue.length < next.capacity) {
      next.queue.push(unit);
      tally(s, 'out');
      tally(next, 'in');
      queueChanged(next);
      release(s);
      tryStart(next);
    } else {
      s.phase = 'blocked';
      refresh(s);
    }
  }

  function onRework(s, unit) {
    s.rq.push(unit);
    tally(s, 'in');
    if (counting()) s.reworkIn += 1;
    queueChanged(s);
    tryStart(s);
  }

  function onBreakdown(s, ev) {
    if (s.down) {
      // Already down (a forced and a random breakdown met): a random failure waits for the
      // repair; a forced one extends the stop to its own end.
      if (!ev.forced) q.push({ t: s.upAt + 1e-6, type: 'breakdown', s: s.i });
      else if (now + ev.forced > s.upAt) {
        s.upAt = now + ev.forced;
        q.push({ t: s.upAt, type: 'repair', s: s.i, forced: true, extends: true });
      }
      return;
    }
    s.down = true;
    if (counting()) s.breakdowns += 1;
    if (s.timer) {
      s.paused = { type: s.timer.type, remaining: s.timer.t - now };
      s.timer = null;
    }
    // A random failure owns the machine's failure chain: its repair draws the next one.
    if (!ev.forced) s.chain = true;
    const repairSec = ev.forced ?? s.failRng.exponential(s.cfg.mttrMin * 60);
    s.upAt = now + repairSec;
    record('breakdown', s, { durationSec: repairSec });
    refresh(s);
    q.push({ t: s.upAt, type: 'repair', s: s.i, forced: Boolean(ev.forced) });
  }

  function onRepair(s, ev) {
    // A repair superseded by a longer stop does nothing.
    if (!s.down || ev.t < s.upAt) return;
    s.down = false;
    record('repair', s);
    // Only after a random failure is the next one drawn (one chain per machine), even when a
    // forced stop made the repair later.
    if (s.chain && breakdownsOn) {
      s.chain = false;
      q.push({ t: now + s.failRng.exponential(s.cfg.mtbfMin * 60), type: 'breakdown', s: s.i });
    }
    if (s.paused) {
      setTimer(s, s.paused.type, s.paused.remaining);
      s.paused = null;
      refresh(s);
    } else {
      tryStart(s);
      refresh(s);
    }
  }

  // ---- run ----

  if (breakdownsOn) {
    for (const s of S) {
      q.push({ t: s.failRng.exponential(s.cfg.mtbfMin * 60), type: 'breakdown', s: s.i });
    }
  }
  for (const f of forced) q.push({ t: f.atSec, type: 'breakdown', s: f.i, forced: f.repairSec });
  if (saturated) tryStart(S[0]);
  else q.push({ t: arrivalRng.exponential(60 / arrival.ratePerMin), type: 'arrival' });

  let handled = 0;
  while (q.size > 0) {
    const ev = q.peek();
    if (ev.t > shiftSec) break;
    q.pop();
    now = ev.t;
    handled += 1;
    if (shouldStop && handled % STOP_CHECK_EVERY === 0 && shouldStop()) {
      throw new SimulationStopped();
    }
    const s = ev.s === undefined ? null : S[ev.s];
    switch (ev.type) {
      case 'arrival':
        onArrival();
        break;
      case 'start':
      case 'changeover':
      case 'finish':
        if (s.timer !== ev) break; // cancelled by a breakdown and rescheduled
        s.timer = null;
        if (ev.type === 'start') onStart(s);
        else if (ev.type === 'changeover') onChangeover(s);
        else onFinish(s);
        break;
      case 'rework':
        onRework(s, ev.unit);
        break;
      case 'breakdown':
        onBreakdown(s, ev);
        break;
      case 'repair':
        onRepair(s, ev);
        break;
      default:
        throw new Error(`Unknown event ${ev.type}`);
    }
  }

  now = shiftSec;
  for (const s of S) {
    closeState(s, now);
    s.since = now;
    s.qArea += s.qLen * clip(s.qSince, now);
    spread(s.buckets, 'qArea', s.qSince, now, s.qLen);
    s.qSince = now;
  }
  wipChanged(0);

  return buildResult();

  function buildResult() {
    const per = (x) => (observed > 0 ? x / observed : 0);
    const machines = S.map((s) => ({
      id: s.id,
      code: s.cfg.code ?? null,
      name: s.cfg.name ?? null,
      processed: s.processed,
      output: s.passed,
      rejects: s.rejects,
      scrapped: s.scrapped,
      reworkSent: s.reworkSent,
      reworkIn: s.reworkIn,
      breakdowns: s.breakdowns,
      changeovers: s.changeovers,
      utilisation: per(s.acc.process + s.acc.rework),
      stateSeconds: { ...s.acc },
      avgQueue: per(s.qArea),
      maxQueue: s.qMax,
    }));
    const output = machines[last].output;
    const sum = (key) => machines.reduce((a, m) => a + m[key], 0);
    const mean = (key) => sum(key) / machines.length;
    const result = {
      seed,
      shiftMinutes: shiftSec / 60,
      warmupMinutes: warmSec / 60,
      kpis: {
        throughputPerHour: observed > 0 ? output / (observed / 3600) : 0,
        output,
        utilisation: mean('utilisation'),
        wip: per(wipArea),
        avgQueue: mean('avgQueue'),
        rejects: sum('rejects'),
        scrapped: sum('scrapped'),
        reworked: sum('reworkSent'),
      },
      machines,
      /** Units released into the line, and still inside it at the end (whole shift). */
      arrivals,
      inSystem: wip,
      events: handled,
    };
    if (nBuckets) {
      result.timeline = {
        bucketSec,
        machines: S.map((s) => ({
          id: s.id,
          samples: s.buckets.map((b, k) => {
            const span = Math.min(bucketSec, shiftSec - k * bucketSec);
            return {
              t: k * bucketSec,
              process: b.process,
              rework: b.rework,
              changeover: b.changeover,
              breakdown: b.breakdown,
              blocked: b.blocked,
              starved: b.starved,
              queueAvg: span > 0 ? b.qArea / span : 0,
              queueMax: b.qMax,
              output: b.out,
            };
          }),
        })),
      };
    }
    if (log) result.log = log;
    if (flowOpts) result.flow = buildFlow();
    if (trace) {
      result.trace = {
        machines: S.map((s) => ({ id: s.id, periods: s.periods, changes: s.changes })),
      };
    }
    return result;
  }

  /** The unit flow of the shift (whole shift, no warm-up cut). */
  function buildFlow() {
    const products = (batches.length ? batches : [null]).map((b, p) => {
      const k = packs[p] ?? { good: 0, cases: 0, open: 0 };
      return {
        index: p,
        name: productName(p),
        productType: productType(p) ?? config.productType ?? null,
        packSize: packSizeOf(p),
        ...k,
      };
    });
    let cumCases = 0;
    const sum = (key) => S.reduce((a, s) => a + s.flow[key], 0);
    return {
      bucketSec: fBucket,
      totals: {
        entered: arrivals,
        good: S[last].flow.out,
        rejected: sum('rejected'),
        reworked: sum('reworked'),
        scrapped: sum('scrapped'),
        inSystem: wip,
        cases: products.reduce((a, p) => a + p.cases, 0),
        packed: products.reduce((a, p) => a + p.cases * p.packSize, 0),
        openCaseUnits: products.reduce((a, p) => a + p.open, 0),
      },
      products,
      machines: S.map((s) => {
        const c = [0, 0, 0, 0, 0];
        return {
          id: s.id,
          code: s.cfg.code ?? null,
          name: s.cfg.name ?? null,
          totals: {
            in: s.flow.in,
            out: s.flow.out,
            rejected: s.flow.rejected,
            reworked: s.flow.reworked,
            scrapped: s.flow.scrapped,
            wip: s.flow.in - s.flow.out - s.flow.rejected,
          },
          // Cumulative counts at the end of each bucket: [in, out, rejected, reworked,
          // scrapped, wip].
          samples: s.flow.b.map((b) => {
            for (let k = 0; k < 5; k++) c[k] += b[k];
            return [c[0], c[1], c[2], c[3], c[4], c[0] - c[1] - c[2]];
          }),
        };
      }),
      /** Cumulative cases packed at the end of each bucket. */
      cases: caseBuckets.map((n) => (cumCases += n)),
      units: {
        every: flowOpts.unitEvery,
        events: unitEvents,
        truncated: unitEventsTruncated,
      },
    };
  }
}

/**
 * Merge touching cause-tagged periods into active periods (Active Period Method). Each merged
 * period keeps the seconds per cause and its dominant cause.
 */
export function mergeActivePeriods(periods) {
  const out = [];
  for (const p of periods) {
    const prev = out.at(-1);
    if (prev && prev.end === p.start) {
      prev.end = p.end;
      prev.causes[p.cause] = (prev.causes[p.cause] ?? 0) + (p.end - p.start);
    } else {
      out.push({ start: p.start, end: p.end, causes: { [p.cause]: p.end - p.start } });
    }
  }
  for (const p of out) {
    p.cause = Object.entries(p.causes).sort((a, b) => b[1] - a[1])[0][0];
  }
  return out;
}

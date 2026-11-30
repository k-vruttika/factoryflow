import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EVENT_TYPES,
  EventQueue,
  MOCK_MACHINES,
  MOCK_SCRIPT,
  SIM_ENGINE_VERSION,
  SimulationStopped,
  createRng,
  createSampler,
  mergeActivePeriods,
  mockEvents,
  mulberry32,
  replicationSeed,
  runReplications,
  simulate,
  summarize,
  tCritical95,
} from './index.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** A station with no failures and no rejects unless overridden. */
const station = (id, overrides = {}) => ({
  id,
  code: id,
  name: id,
  speed: 60,
  cycleTime: { kind: 'fixed', value: 1 },
  mtbfMin: 1e6,
  mttrMin: 1,
  changeover: { sameTypeMin: 0, crossTypeMin: 0 },
  rejectRate: 0,
  bufferCapacity: 2,
  ...overrides,
});

const near = (actual, expected, tol, label) =>
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`,
  );

/** A Line A-like config with breakdowns, rework and a changeover. */
const lineA = {
  stations: [
    station('M01', { cycleTime: { kind: 'normal', mean: 1, sd: 0.1 }, mtbfMin: 900, mttrMin: 15 }),
    station('M02', {
      speed: 50,
      cycleTime: { kind: 'lognormal', mean: 1.2, sd: 0.2 },
      mtbfMin: 600,
      mttrMin: 20,
      changeover: { sameTypeMin: 10, crossTypeMin: 30 },
    }),
    station('M03', {
      speed: 50,
      cycleTime: { kind: 'triangular', min: 1, mode: 1.2, max: 1.6 },
      mtbfMin: 480,
      mttrMin: 18,
      bufferCapacity: 60,
    }),
    station('M04', { speed: 55, cycleTime: { kind: 'fixed', value: 1.1 }, rejectRate: 0.02 }),
    station('M05', {
      speed: 40,
      cycleTime: { kind: 'normal', mean: 1.5, sd: 0.2 },
      mtbfMin: 540,
      mttrMin: 25,
    }),
  ],
  rework: [{ fromId: 'M04', toId: 'M03', maxAttempts: 1 }],
  batches: [
    { name: 'Mango', productType: 'liquid', quantity: 6000 },
    { name: 'Guava', productType: 'liquid', quantity: 30000 },
  ],
};

describe('random numbers', () => {
  test('mulberry32 is deterministic and in [0, 1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const xs = Array.from({ length: 1000 }, () => a());
    assert.deepEqual(
      xs,
      Array.from({ length: 1000 }, () => b()),
    );
    assert.ok(xs.every((x) => x >= 0 && x < 1));
    assert.notDeepEqual(xs.slice(0, 5), Array.from({ length: 5 }, mulberry32(43)));
  });

  test('replication seeds differ, and replication 0 keeps the run seed', () => {
    assert.equal(replicationSeed(123, 0), 123);
    const seeds = new Set(Array.from({ length: 100 }, (_, i) => replicationSeed(123, i)));
    assert.equal(seeds.size, 100);
  });

  test('distribution samplers match their means', () => {
    const rng = createRng(7);
    const mean = (ct, speed) => {
      const s = createSampler(rng, { cycleTime: ct, speed });
      let sum = 0;
      for (let i = 0; i < 20000; i++) sum += s.sample();
      return sum / 20000;
    };
    near(mean({ kind: 'normal', mean: 2, sd: 0.3 }, 30), 2, 0.02, 'normal');
    near(mean({ kind: 'lognormal', mean: 2, sd: 0.5 }, 30), 2, 0.03, 'lognormal');
    near(mean({ kind: 'triangular', min: 1, mode: 2, max: 3 }, 30), 2, 0.02, 'triangular');
    near(mean({ kind: 'uniform', min: 1, max: 3 }, 30), 2, 0.02, 'uniform');
    near(mean({ kind: 'exponential', mean: 2 }, 30), 2, 0.05, 'exponential');
    // Speed sets the mean: 60 units/min -> 1 s, whatever the configured mean.
    near(mean({ kind: 'normal', mean: 2, sd: 0.3 }, 60), 1, 0.01, 'speed scaling');
    const s = createSampler(rng, { cycleTime: { kind: 'normal', mean: 1, sd: 5 }, speed: 60 });
    for (let i = 0; i < 1000; i++) assert.ok(s.sample() > 0, 'normal is truncated above 0');
  });
});

describe('event queue', () => {
  test('pops in time order, ties first-in first-out', () => {
    const q = new EventQueue();
    const times = [5, 1, 3, 3, 0, 9, 3, 2];
    times.forEach((t, i) => q.push({ t, i }));
    const out = [];
    while (q.size) out.push(q.pop());
    assert.deepEqual(
      out.map((e) => e.t),
      [...times].sort((a, b) => a - b),
    );
    assert.deepEqual(
      out.filter((e) => e.t === 3).map((e) => e.i),
      [2, 3, 6],
    );
    assert.equal(q.pop(), undefined);
  });

  test('exposes the seven event types', () => {
    assert.deepEqual(
      [...EVENT_TYPES].sort(),
      ['arrival', 'breakdown', 'changeover', 'finish', 'repair', 'rework', 'start'].sort(),
    );
  });
});

describe('determinism', () => {
  test('the same seed gives the same run, a different seed a different one', () => {
    const opts = { seed: 2026, timeline: { bucketSec: 60 }, events: true, trace: true };
    const a = simulate(lineA, opts);
    const b = simulate(lineA, opts);
    assert.deepEqual(a, b);
    const c = simulate(lineA, { ...opts, seed: 2027 });
    assert.notDeepEqual(a.kpis, c.kpis);
  });

  test('Monte Carlo runs are repeatable', () => {
    const a = runReplications(lineA, { seed: 9, replications: 5 });
    const b = runReplications(lineA, { seed: 9, replications: 5 });
    assert.deepEqual(a.kpis, b.kpis);
    assert.deepEqual(
      a.perReplication.map((r) => r.seed),
      [0, 1, 2, 3, 4].map((i) => replicationSeed(9, i)),
    );
  });
});

describe('M/M/1 sanity check', () => {
  // λ = 48/min (0.8 per s), μ = 1 per s (exponential, mean 1 s): ρ = 0.8.
  // Formula: utilisation ρ, L = ρ/(1-ρ) = 4 in the system, Lq = ρ²/(1-ρ) = 3.2 waiting,
  // throughput λ = 2880 per hour.
  test('long-run utilisation, WIP and queue match the formulas', () => {
    const config = {
      stations: [station('M01', { cycleTime: { kind: 'exponential', mean: 1 } })],
      arrival: { kind: 'poisson', ratePerMin: 48 },
      breakdowns: false,
    };
    const mc = runReplications(config, {
      seed: 1,
      replications: 6,
      shiftMinutes: 2000,
      warmupMinutes: 60,
    });
    near(mc.kpis.utilisation.mean, 0.8, 0.01, 'utilisation');
    near(mc.kpis.wip.mean, 4, 0.35, 'L');
    near(mc.kpis.avgQueue.mean, 3.2, 0.35, 'Lq');
    near(mc.kpis.throughputPerHour.mean, 2880, 30, 'throughput');
    // The analytic value lies inside the 95% interval of the utilisation.
    assert.ok(mc.kpis.utilisation.lo <= 0.8 && 0.8 <= mc.kpis.utilisation.hi);
  });
});

describe('blocking and starving', () => {
  const quiet = { breakdowns: false };

  test('a slow machine downstream blocks the fast one upstream', () => {
    const r = simulate(
      {
        ...quiet,
        stations: [station('FAST', { speed: 120 }), station('SLOW', { speed: 30 })],
      },
      { shiftMinutes: 60 },
    );
    const [fast, slow] = r.machines;
    near(slow.utilisation, 1, 0.01, 'slow machine is always busy');
    near(fast.utilisation, 0.25, 0.01, 'fast machine works a quarter of the time');
    near(fast.stateSeconds.blocked / 3600, 0.75, 0.01, 'fast machine is blocked the rest');
    near(r.kpis.throughputPerHour, 1800, 2, 'line runs at the slow speed');
    near(slow.avgQueue, 2, 0.01, 'the buffer stays full');
  });

  test('a slow machine upstream starves the fast one downstream', () => {
    const r = simulate(
      {
        ...quiet,
        stations: [station('SLOW', { speed: 30 }), station('FAST', { speed: 120 })],
      },
      { shiftMinutes: 60 },
    );
    const [slow, fast] = r.machines;
    near(slow.utilisation, 1, 0.01, 'slow machine is always busy');
    near(fast.stateSeconds.starved / 3600, 0.75, 0.01, 'fast machine is starved');
    assert.equal(slow.stateSeconds.blocked, 0);
    near(r.kpis.throughputPerHour, 1800, 2, 'line runs at the slow speed');
  });

  test('a breakdown pauses the work in hand and resumes it after repair', () => {
    const r = simulate(
      { stations: [station('M01', { mtbfMin: 10, mttrMin: 2 })] },
      { seed: 5, shiftMinutes: 120 },
    );
    const [m] = r.machines;
    assert.ok(m.breakdowns > 3);
    const up = 7200 - m.stateSeconds.breakdown;
    near(m.output, up, 1, 'output equals working seconds at 1 s per unit');
    near(m.stateSeconds.process + m.stateSeconds.breakdown, 7200, 1e-6, 'never idle');
  });
});

describe('rework loop', () => {
  test('rejects at QC go back to the configured machine and count as rework', () => {
    const config = {
      breakdowns: false,
      stations: [station('A'), station('B'), station('QC', { rejectRate: 0.2 }), station('PK')],
      rework: [{ fromId: 'QC', toId: 'B', maxAttempts: 1 }],
    };
    const r = simulate(config, { seed: 3, shiftMinutes: 120 });
    const [a, b, qc] = r.machines;
    assert.ok(qc.rejects > 100);
    assert.equal(b.reworkIn, qc.reworkSent);
    assert.equal(a.reworkIn, 0);
    assert.ok(b.stateSeconds.rework > 0, 'B spends time on rework');
    assert.ok(qc.stateSeconds.rework > 0, 'QC re-inspects rework');
    assert.equal(a.stateSeconds.rework, 0);
    assert.equal(qc.rejects, qc.reworkSent + qc.scrapped);
    // Only units that fail twice are scrapped: about 20% of the reworked ones.
    near(qc.scrapped / qc.reworkSent, 0.2, 0.06, 'second-time failures');
    // Every unit released is accounted for.
    assert.equal(r.arrivals, r.kpis.output + r.kpis.scrapped + r.inSystem);
  });

  test('after maxAttempts a reject is scrapped', () => {
    const config = {
      breakdowns: false,
      stations: [station('A'), station('QC', { rejectRate: 1 })],
      rework: [{ fromId: 'QC', toId: 'A', maxAttempts: 2 }],
      batches: [{ name: 'X', productType: 'liquid', quantity: 50 }],
    };
    const r = simulate(config, { shiftMinutes: 60 });
    const qc = r.machines[1];
    assert.equal(r.kpis.output, 0);
    assert.equal(qc.scrapped, 50);
    assert.equal(qc.reworkSent, 100);
    assert.equal(qc.rejects, 150);
    assert.equal(r.inSystem, 0);
  });
});

describe('changeovers', () => {
  const twoBatches = (typeB) => ({
    breakdowns: false,
    stations: [
      station('M01', { changeover: { sameTypeMin: 1, crossTypeMin: 2 } }),
      station('M02', { changeover: { sameTypeMin: 1, crossTypeMin: 2 } }),
    ],
    batches: [
      { name: 'Mango', productType: 'liquid', quantity: 100 },
      { name: 'B', productType: typeB, quantity: 100 },
    ],
  });

  test('a cross-type batch change costs crossTypeMin on every machine', () => {
    const r = simulate(twoBatches('solid'), { shiftMinutes: 30, events: true });
    for (const m of r.machines) {
      assert.equal(m.changeovers, 1);
      near(m.stateSeconds.changeover, 120, 1e-9, `${m.id} changeover time`);
    }
    assert.equal(r.kpis.output, 200);
    const log = r.log.filter((e) => e.type === 'changeover');
    assert.deepEqual(
      log.map((e) => [e.machineId, e.durationSec, e.from, e.to]),
      [
        ['M01', 120, 'Mango', 'B'],
        ['M02', 120, 'Mango', 'B'],
      ],
    );
  });

  test('a same-type change costs sameTypeMin, and one product needs none', () => {
    const r = simulate(twoBatches('liquid'), { shiftMinutes: 30 });
    near(r.machines[0].stateSeconds.changeover, 60, 1e-9, 'same type');
    const single = simulate({ ...twoBatches('liquid'), batches: [] }, { shiftMinutes: 30 });
    assert.equal(single.machines[0].changeovers, 0);
  });
});

describe('records', () => {
  test('state seconds and the timeline add up to the shift', () => {
    const r = simulate(lineA, { seed: 11, timeline: { bucketSec: 60 }, trace: true });
    for (const m of r.machines) {
      const total = Object.values(m.stateSeconds).reduce((a, b) => a + b, 0);
      near(total, 480 * 60, 1e-6, `${m.id} state seconds`);
    }
    for (const [i, tm] of r.timeline.machines.entries()) {
      assert.equal(tm.samples.length, 480);
      const out = tm.samples.reduce((a, s) => a + s.output, 0);
      assert.equal(out, r.machines[i].output);
      for (const s of tm.samples) {
        const sum = s.process + s.rework + s.changeover + s.breakdown + s.blocked + s.starved;
        near(sum, 60, 1e-6, 'bucket seconds');
      }
    }
    // Cause-tagged periods cover exactly the active seconds.
    for (const [i, tm] of r.trace.machines.entries()) {
      const active = tm.periods.reduce((a, p) => a + (p.end - p.start), 0);
      const m = r.machines[i].stateSeconds;
      near(active, m.process + m.rework + m.changeover + m.breakdown, 1e-6, 'periods');
      assert.ok(tm.changes.every((c, k) => k === 0 || c.t >= tm.changes[k - 1].t));
    }
  });

  test('the warm-up is excluded from the statistics', () => {
    const r = simulate(lineA, { seed: 1, shiftMinutes: 120, warmupMinutes: 60 });
    const total = Object.values(r.machines[0].stateSeconds).reduce((a, b) => a + b, 0);
    near(total, 3600, 1e-6, 'only the hour after warm-up');
    near(r.kpis.throughputPerHour, r.kpis.output, 1e-9, 'one observed hour');
  });

  test('mergeActivePeriods joins touching periods and keeps the dominant cause', () => {
    const merged = mergeActivePeriods([
      { start: 0, end: 10, cause: 'process' },
      { start: 10, end: 40, cause: 'breakdown' },
      { start: 40, end: 45, cause: 'process' },
      { start: 50, end: 60, cause: 'rework' },
    ]);
    assert.deepEqual(merged, [
      { start: 0, end: 45, causes: { process: 15, breakdown: 30 }, cause: 'breakdown' },
      { start: 50, end: 60, causes: { rework: 10 }, cause: 'rework' },
    ]);
  });

  test('rejects an invalid config with a clear message', () => {
    assert.throws(() => simulate({ stations: [] }), /at least one station/);
    assert.throws(
      () => simulate({ stations: [station('A', { speed: 0 })] }),
      /A: speed must be more than 0/,
    );
    assert.throws(
      () =>
        simulate({
          stations: [station('A'), station('B')],
          rework: [{ fromId: 'A', toId: 'B' }],
        }),
      /earlier machine/,
    );
  });
});

describe('Monte Carlo', () => {
  test('summarises each KPI with a 95% interval around the mean', () => {
    const mc = runReplications(lineA, { seed: 4, replications: 10 });
    assert.equal(mc.replications, 10);
    assert.equal(mc.perReplication.length, 10);
    for (const s of Object.values(mc.kpis)) {
      assert.equal(s.n, 10);
      assert.ok(s.lo <= s.mean && s.mean <= s.hi);
      near(s.halfWidth, (tCritical95(9) * s.sd) / Math.sqrt(10), 1e-9, 'half width');
    }
    assert.equal(mc.machines.length, 5);
    const share = Object.values(mc.machines[0].stateShare).reduce((a, b) => a + b, 0);
    near(share, 1, 1e-9, 'state shares');
    assert.equal(mc.first.kpis.output, mc.perReplication[0].kpis.output);
  });

  test('t critical values and edge cases', () => {
    assert.equal(tCritical95(1), 12.706);
    assert.equal(tCritical95(29), 2.045);
    near(tCritical95(60), 2.0003, 0.001, 't(60)');
    near(tCritical95(1e6), 1.96, 0.001, 't(∞)');
    assert.deepEqual(summarize([5]), {
      n: 1,
      mean: 5,
      sd: null,
      halfWidth: null,
      lo: null,
      hi: null,
    });
    assert.equal(summarize([]).mean, null);
  });

  test('progress callback can stop early, and shouldStop cancels mid-run', () => {
    const seen = [];
    const mc = runReplications(lineA, {
      seed: 1,
      replications: 10,
      onReplication: (i) => {
        seen.push(i);
        return i < 2;
      },
    });
    assert.deepEqual(seen, [0, 1, 2]);
    assert.equal(mc.replications, 3);
    assert.throws(
      () => runReplications(lineA, { seed: 1, replications: 3, shouldStop: () => true }),
      SimulationStopped,
    );
  });
});

describe('mock event stream', () => {
  test('is fixed, time-ordered and follows the script', () => {
    const a = mockEvents();
    assert.deepEqual(a, mockEvents());
    assert.ok(a.every((e, i) => i === 0 || e.t >= a[i - 1].t));
    const ticks = a.filter((e) => e.type === 'tick');
    assert.equal(ticks.length, 480 * MOCK_MACHINES.length);
    const at = (t, id) => ticks.find((e) => e.t === t && e.machineId === id).state;
    assert.equal(at(7200, 'M02'), 'breakdown');
    assert.equal(at(12000, 'M03'), 'changeover');
    assert.equal(at(18000, 'M03'), 'rework');
    assert.equal(at(600, 'M05'), 'process');
    assert.deepEqual(
      [...new Set(a.filter((e) => e.type !== 'tick').map((e) => e.type))],
      ['breakdown', 'repair', 'changeover', 'rework'],
    );
    assert.equal(MOCK_SCRIPT.at(-1).to, 28800);
    assert.equal(mockEvents({ shiftMinutes: 60, tickSec: 600 }).length, 6 * 5);
  });
});

test('the engine source uses no Node or DOM APIs', () => {
  assert.equal(typeof SIM_ENGINE_VERSION, 'string');
  const sources = readdirSync(here).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
  for (const file of sources) {
    const src = readFileSync(path.join(here, file), 'utf8');
    assert.doesNotMatch(src, /from ['"]node:|require\(|\bprocess\.|\bwindow\.|\bdocument\./, file);
    assert.doesNotMatch(src, /Math\.random/, `${file} must use the seeded generator`);
  }
});

describe('forced breakdowns (experiments with a known ground truth)', () => {
  const line = (over = {}) => ({
    stations: ['M01', 'M02', 'M03'].map((code, i) => ({
      id: `s${i}`,
      code,
      speed: 60,
      cycleTime: { kind: 'fixed', value: 1 },
      mtbfMin: 1e6,
      mttrMin: 1,
      changeover: { sameTypeMin: 0, crossTypeMin: 0 },
      rejectRate: 0,
      bufferCapacity: 5,
    })),
    breakdowns: false,
    ...over,
  });

  test('stops the machine at the set time for the set repair time', () => {
    const r = simulate(
      line({ forcedBreakdowns: [{ stationId: 's1', atMin: 120, repairMin: 30 }] }),
      {
        seed: 3,
        shiftMinutes: 240,
        events: true,
        trace: true,
      },
    );
    const events = r.log.filter((e) => e.machineId === 's1');
    assert.deepEqual(
      events.map((e) => [e.type, e.t]),
      [
        ['breakdown', 7200],
        ['repair', 9000],
      ],
    );
    const down = r.trace.machines[1].periods.filter((p) => p.cause === 'breakdown');
    assert.deepEqual(
      down.map((p) => [p.start, p.end]),
      [[7200, 9000]],
    );
    // 30 of 240 minutes lost at 60/min on a balanced line.
    assert.ok(r.kpis.output < 240 * 60 - 1500);
  });

  test('overlapping stops merge, and the random failure chain carries on', () => {
    const cfg = line({
      breakdowns: true,
      forcedBreakdowns: [
        { stationId: 's0', atMin: 10, repairMin: 20 },
        { stationId: 's0', atMin: 20, repairMin: 30 },
      ],
    });
    cfg.stations[0].mtbfMin = 30;
    cfg.stations[0].mttrMin = 2;
    const r = simulate(cfg, { seed: 11, shiftMinutes: 480, events: true });
    const s0 = r.log.filter((e) => e.machineId === 's0');
    const forcedRepair = s0.find((e) => e.type === 'repair' && e.t === 3000);
    assert.ok(forcedRepair, 'the second stop ends at 50 min');
    assert.ok(
      !s0.some((e) => e.type === 'repair' && e.t === 1800),
      'the first repair is superseded',
    );
    // Random breakdowns still happen after the forced stops.
    assert.ok(s0.filter((e) => e.type === 'breakdown' && e.t > 3000).length > 3);
    assert.throws(
      () => simulate(line({ forcedBreakdowns: [{ stationId: 'nope', atMin: 1, repairMin: 1 }] })),
      /unknown machine/,
    );
  });
});

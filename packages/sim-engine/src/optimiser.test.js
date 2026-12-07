import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseLine } from './evaluation.js';
import { applyGenes, baselineGenes, optimise, profitOf } from './optimiser.js';

// A line limited by M03 (40/min while the others run at 60/min).
const slowLine = () => {
  const config = baseLine();
  config.stations[2].speed = 40;
  return config;
};
const boundsOf = (config, { speedUp = 0.5, maxBuffer = 40 } = {}) =>
  config.stations.map((s, i) => ({
    id: s.id,
    speed: [s.speed, s.speed * (1 + speedUp)],
    // The first machine's buffer does not matter on a saturated line: kept as it is.
    buffer: i === 0 ? [s.bufferCapacity, s.bufferCapacity] : [1, maxBuffer],
  }));
// Paise: ₹45 a unit, ₹45 lost per scrapped unit, ₹500/h per extra unit/min, ₹1/h per place.
const COSTS = { unitPrice: 4500, scrapCost: 4500, speedCost: 50_000, bufferCost: 100 };
const FAST = {
  population: 8,
  generations: 5,
  replications: 1,
  verifyReplications: 5,
  shiftMinutes: 120,
  seed: 7,
};

test('profit is revenue minus scrap and the cost of the changes', () => {
  const config = slowLine();
  const bounds = boundsOf(config);
  const base = baselineGenes(config, bounds);
  const genes = base.map((g, i) => (i === 2 ? { ...g, speed: 50 } : g));
  const r = profitOf({ throughputPerHour: 2400, scrapped: 20 }, genes, base, COSTS, 2);
  // 2400 × 4500 − 10/h × 4500 − 10 units/min × 50000 − 50 places × 100
  assert.equal(r.revenue, 10_800_000);
  assert.equal(r.scrap, 45_000);
  assert.equal(r.changes, 500_000 + 5_000);
  assert.equal(r.profit, 10_800_000 - 45_000 - 505_000);
  // Slowing a machine down earns nothing back.
  const slower = base.map((g, i) => (i === 0 ? { ...g, speed: 30 } : g));
  assert.equal(
    profitOf({ throughputPerHour: 0, scrapped: 0 }, slower, base, COSTS, 2).changes,
    5_000,
  );
});

test('applyGenes changes only speeds and buffers of the stations named', () => {
  const config = slowLine();
  const next = applyGenes(config, [{ id: 'm3', speed: 55, buffer: 25 }]);
  assert.equal(next.stations[2].speed, 55);
  assert.equal(next.stations[2].bufferCapacity, 25);
  assert.deepEqual(next.stations[1], config.stations[1]);
  assert.equal(config.stations[2].speed, 40, 'the input is not changed');
});

test('the optimiser speeds up the bottleneck, not the others, and proves the gain', () => {
  const config = slowLine();
  const generations = [];
  const r = optimise(config, {
    ...FAST,
    bounds: boundsOf(config),
    costs: COSTS,
    onGeneration: (g) => generations.push(g),
  });
  assert.equal(generations.length, 5);
  assert.equal(r.history.length, 5);
  // The best so far never gets worse from one generation to the next.
  for (let i = 1; i < generations.length; i++) {
    assert.ok(generations[i].best >= generations[i - 1].best);
  }
  assert.ok(r.best.profit > r.baseline.profit, 'better than the current line');
  const m3 = r.best.genes[2];
  assert.ok(m3.speed > 40, `M03 sped up (${m3.speed})`);
  // Speeding up M01, M02, M04 or M05 would only cost money.
  const others = r.best.genes.filter((_, i) => i !== 2);
  const wasted = others.reduce(
    (a, g, i) => a + (g.speed - config.stations[i < 2 ? i : i + 1].speed),
    0,
  );
  assert.ok(wasted < 15, `little speed bought where it does not help (${wasted})`);
  assert.ok(r.best.throughput > r.baseline.throughput);
  assert.equal(r.verification.replications, 5);
  assert.ok(r.verification.gain.profit.mean > 0);
  assert.equal(r.verification.proven, true);
  assert.ok(r.evaluations <= 8 * 5 + 1, 'candidates seen before are not simulated again');
});

test('when speed costs more than it earns, none is bought; costly buffer space is given back', () => {
  const config = slowLine();
  const r = optimise(config, {
    ...FAST,
    bounds: boundsOf(config),
    costs: { ...COSTS, speedCost: 100_000_000, bufferCost: 1_000_000 },
  });
  assert.deepEqual(
    r.best.genes.map((g) => g.speed),
    config.stations.map((s) => s.speed),
  );
  const places = (genes) => genes.reduce((a, g) => a + g.buffer, 0);
  assert.ok(places(r.best.genes) < places(r.baseline.genes), 'smaller buffers save money');
  assert.ok(r.verification.gain.profit.mean > 0);
});

test('with nothing worth changing, no gain is claimed', () => {
  const config = slowLine();
  const bounds = config.stations.map((s) => ({
    id: s.id,
    speed: [s.speed, s.speed * 1.5],
    buffer: [s.bufferCapacity, s.bufferCapacity],
  }));
  const r = optimise(config, { ...FAST, bounds, costs: { ...COSTS, speedCost: 100_000_000 } });
  assert.deepEqual(r.best.genes, r.baseline.genes);
  assert.equal(r.verification.gain.profit.mean, 0);
  assert.equal(r.verification.proven, false);
});

test('the same seed gives the same result', () => {
  const config = slowLine();
  const opts = { ...FAST, generations: 3, bounds: boundsOf(config), costs: COSTS };
  const a = optimise(config, opts);
  const b = optimise(config, opts);
  assert.deepEqual(a.best.genes, b.best.genes);
  assert.equal(a.best.profit, b.best.profit);
});

test('bad options are refused', () => {
  const config = slowLine();
  assert.throws(() => optimise(config, { bounds: [], costs: COSTS }), /Nothing to optimise/);
  assert.throws(
    () => optimise(config, { bounds: boundsOf(config), costs: COSTS, population: 2 }),
    /at least 4/,
  );
  assert.throws(
    () => baselineGenes(config, [{ id: 'nope', speed: [1, 2], buffer: [1, 2] }]),
    /Unknown station/,
  );
});

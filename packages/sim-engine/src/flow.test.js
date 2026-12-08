import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNIT_EVENTS, runReplications, simulate } from './index.js';

// Unit flow and packing (options.flow).
const st = (id, speed, extra = {}) => ({
  id,
  code: id.toUpperCase(),
  name: id,
  speed,
  cycleTime: { kind: 'normal', mean: 1, sd: 0.1 },
  mtbfMin: 300,
  mttrMin: 10,
  rejectRate: 0,
  bufferCapacity: 5,
  changeover: { sameTypeMin: 5, crossTypeMin: 20 },
  ...extra,
});
const LINE = {
  stations: [st('fill', 60), st('cap', 55), st('qc', 58, { rejectRate: 0.12 }), st('pack', 62)],
  rework: [{ fromId: 'qc', toId: 'cap', maxAttempts: 2 }],
  batches: [
    { name: 'Juice', productType: 'liquid', quantity: 2500, packSize: 12 },
    { name: 'Water', productType: 'liquid', quantity: 1_000_000, packSize: 6 },
  ],
};
const EV = Object.fromEntries(UNIT_EVENTS.map((k, i) => [k, i]));

test('every unit is accounted for: entered = good + scrapped + still in the line', () => {
  for (const seed of [1, 2, 3, 99]) {
    const { flow, arrivals, inSystem } = simulate(LINE, { seed, flow: true });
    const t = flow.totals;
    assert.equal(t.entered, arrivals);
    assert.equal(t.inSystem, inSystem);
    assert.equal(t.entered, t.good + t.scrapped + t.inSystem);
    // Per machine: in = out + rejected + WIP left, and WIP is never negative.
    for (const m of flow.machines) {
      assert.equal(m.totals.in, m.totals.out + m.totals.rejected + m.totals.wip);
      assert.ok(m.totals.wip >= 0);
      assert.equal(m.totals.rejected, m.totals.reworked + m.totals.scrapped);
      for (const s of m.samples) assert.ok(s[5] >= 0, 'wip in a bucket');
    }
    // Units go from one machine to the next.
    const byId = new Map(flow.machines.map((m) => [m.id, m]));
    for (let i = 1; i < flow.machines.length; i++) {
      const m = flow.machines[i];
      const reworkIn = LINE.rework
        .filter((r) => r.toId === m.id)
        .reduce((a, r) => a + byId.get(r.fromId).totals.reworked, 0);
      assert.equal(m.totals.in, flow.machines[i - 1].totals.out + reworkIn);
    }
    // The last bucket holds the totals.
    const last = flow.machines.at(-1);
    assert.deepEqual(last.samples.at(-1).slice(0, 5), [
      last.totals.in,
      last.totals.out,
      last.totals.rejected,
      last.totals.reworked,
      last.totals.scrapped,
    ]);
  }
});

test('packing: cases = floor(good / packSize) per product', () => {
  const { flow } = simulate(LINE, { seed: 5, flow: true });
  assert.equal(flow.products.length, 2);
  for (const p of flow.products) {
    assert.equal(p.cases, Math.floor(p.good / p.packSize));
    assert.equal(p.open, p.good % p.packSize);
  }
  assert.deepEqual(
    flow.products.map((p) => p.packSize),
    [12, 6],
  );
  assert.deepEqual(
    flow.products.map((p) => p.productType),
    ['liquid', 'liquid'],
  );
  assert.equal(
    flow.totals.good,
    flow.products.reduce((a, p) => a + p.good, 0),
  );
  assert.equal(
    flow.totals.cases,
    flow.products.reduce((a, p) => a + p.cases, 0),
  );
  assert.equal(flow.totals.packed + flow.totals.openCaseUnits, flow.totals.good);
  assert.equal(flow.cases.at(-1), flow.totals.cases);
  // Cumulative cases never go down.
  for (let i = 1; i < flow.cases.length; i++) assert.ok(flow.cases[i] >= flow.cases[i - 1]);
});

test('pack size falls back to the config, then 12; a bad size uses 12', () => {
  const single = { stations: [st('a', 60)], breakdowns: false };
  assert.equal(simulate({ ...single, packSize: 24 }, { flow: true }).flow.products[0].packSize, 24);
  assert.equal(simulate(single, { flow: true }).flow.products[0].packSize, 12);
  const bad = {
    ...single,
    batches: [{ name: 'X', productType: 'solid', quantity: 10, packSize: 0 }],
  };
  assert.equal(simulate(bad, { flow: true }).flow.products[0].packSize, 12);
});

test('deterministic, and the same KPIs with or without flow tracking', () => {
  const a = simulate(LINE, { seed: 42, flow: true });
  const b = simulate(LINE, { seed: 42, flow: true });
  const plain = simulate(LINE, { seed: 42 });
  assert.deepEqual(a.flow, b.flow);
  assert.deepEqual(a.kpis, plain.kpis);
  assert.deepEqual(a.machines, plain.machines);
  assert.equal(plain.flow, undefined);
});

test('rework loops: sent back units come in again, at most maxAttempts times each', () => {
  const { flow } = simulate(LINE, { seed: 11, flow: { unitEvery: 1, maxUnitEvents: 1e7 } });
  const qc = flow.machines[2];
  const cap = flow.machines[1];
  assert.ok(qc.totals.reworked > 0);
  assert.equal(cap.totals.in, flow.machines[0].totals.out + qc.totals.reworked);
  // Followed one by one: no unit is sent back more than twice, and every rework goes to cap.
  const sends = new Map();
  for (const [, unitId, code, station, extra] of flow.units.events) {
    if (code !== EV.rework) continue;
    assert.equal(station, 2);
    assert.equal(extra, 1);
    sends.set(unitId, (sends.get(unitId) ?? 0) + 1);
  }
  assert.ok(Math.max(...sends.values()) <= 2);
  assert.equal(
    [...sends.values()].reduce((a, n) => a + n, 0),
    qc.totals.reworked,
  );
  // A scrapped unit was rejected after its second rework.
  const scrapped = flow.units.events.filter((e) => e[2] === EV.scrap).map((e) => e[1]);
  for (const id of scrapped.slice(0, 50)) assert.equal(sends.get(id), 2);
  assert.equal(scrapped.length, qc.totals.scrapped);
});

test('a followed unit has a full, time-ordered journey ending packed or scrapped', () => {
  const { flow } = simulate(LINE, { seed: 3, flow: true });
  assert.equal(flow.units.every, 10);
  const ids = new Set(flow.units.events.map((e) => e[1]));
  for (const id of ids) assert.equal((id - 1) % 10, 0);
  const journey = flow.units.events.filter((e) => e[1] === 1);
  assert.equal(journey[0][2], EV.enter);
  for (let i = 1; i < journey.length; i++) assert.ok(journey[i][0] >= journey[i - 1][0]);
  const passes = journey.filter((e) => e[2] === EV.pass).map((e) => e[3]);
  assert.deepEqual(passes.slice(0, 2), [0, 1]);
  assert.ok(journey.some((e) => e[2] === EV.pass && e[3] === 3));
});

test('stored unit events are capped', () => {
  const { flow } = simulate(LINE, { seed: 3, flow: { unitEvery: 1, maxUnitEvents: 500 } });
  assert.equal(flow.units.events.length, 500);
  assert.equal(flow.units.truncated, true);
});

test('fast enough: a 6-replication flow run of an 8-hour shift stays quick', () => {
  const start = Date.now();
  runReplications(LINE, { seed: 1, replications: 6, detail: { flow: true } });
  assert.ok(Date.now() - start < 3000, `took ${Date.now() - start} ms`);
});

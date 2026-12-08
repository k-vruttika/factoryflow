import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOW_CHUNK_BUCKETS,
  FLOW_EVENT_CODES as EV,
  flowAt,
  flowChunks,
  flowWaterfall,
  journeySteps,
  mergeFlowChunk,
  packSizeOf,
  reworkLinks,
  trackIndex,
  tracksAt,
  unitJourneys,
  unitStateAt,
  unitTrackAt,
  unitsAt,
} from './index.js';

// A two-machine line over 150 one-minute buckets; unit 1 is reworked once, unit 11 scrapped.
const N = 150;
const samples = (perMin) =>
  Array.from({ length: N }, (_, k) => perMin.map((v, i) => (i === 5 ? v : v * (k + 1))));
const flow = {
  bucketSec: 60,
  totals: {
    entered: 1500,
    good: 1440,
    rejected: 60,
    reworked: 45,
    scrapped: 15,
    inSystem: 45,
    cases: 120,
    packed: 1440,
    openCaseUnits: 0,
  },
  products: [{ index: 0, name: 'Juice', packSize: 12, good: 1440, cases: 120, open: 0 }],
  machines: [
    { id: 'a', code: 'M01', name: 'Filler', totals: {}, samples: samples([10, 10, 0, 0, 0, 0]) },
    { id: 'b', code: 'M02', name: 'QC', totals: {}, samples: samples([10, 9, 1, 0, 0, 0]) },
  ],
  cases: Array.from({ length: N }, (_, k) => Math.floor(((k + 1) * 9) / 12)),
  units: {
    every: 10,
    truncated: false,
    events: [
      [0, 1, EV.enter, 0, 0],
      [0, 1, EV.start, 0, 0],
      [5, 1, EV.pass, 0, 0],
      [6, 1, EV.start, 1, 0],
      [10, 1, EV.reject, 1, 0],
      [10, 1, EV.rework, 1, 0],
      [20, 1, EV.start, 0, 0],
      [25, 1, EV.pass, 0, 0],
      [26, 1, EV.start, 1, 0],
      [30, 1, EV.pass, 1, 0],
      [3700, 11, EV.enter, 0, 0],
      [3701, 11, EV.start, 0, 0],
      [3706, 11, EV.pass, 0, 0],
      [3710, 11, EV.start, 1, 0],
      [3715, 11, EV.reject, 1, 0],
      [3715, 11, EV.scrap, 1, 0],
      [7300, 21, EV.enter, 0, 0],
      [7400, 21, EV.start, 0, 0],
    ],
  },
};

test('counters at a moment come from the bucket before it', () => {
  const at = flowAt(flow, 600); // end of minute 10
  assert.deepEqual(at.machines[0], {
    in: 100,
    out: 100,
    rejected: 0,
    reworked: 0,
    scrapped: 0,
    wip: 0,
  });
  assert.equal(at.machines[1].rejected, 10);
  assert.equal(at.entered, 100);
  assert.equal(at.good, 90);
  assert.equal(at.cases, flow.cases[9]);
  assert.equal(flowAt(flow, 30).entered, 0); // before the first bucket ends
  assert.equal(flowAt(flow, 1e9).cases, flow.cases.at(-1));
});

test('live chunks of one hour merge back into the same flow', () => {
  const chunks = flowChunks(flow, { runId: 'r1' });
  assert.equal(chunks.length, Math.ceil(N / FLOW_CHUNK_BUCKETS));
  assert.equal(chunks[0].runId, 'r1');
  assert.equal(chunks[0].totals, undefined); // only the last one knows the totals
  let acc = null;
  for (const [i, c] of chunks.entries()) {
    acc = mergeFlowChunk(acc, c);
    assert.equal(acc.complete, i === chunks.length - 1);
  }
  assert.deepEqual(acc.totals, flow.totals);
  assert.deepEqual(acc.cases, flow.cases);
  assert.deepEqual(acc.machines[1].samples, flow.machines[1].samples);
  assert.deepEqual(acc.units.events, flow.units.events);
  assert.equal(acc.upToSec, N * 60);
});

test('a followed unit: queue, machine, rework back, then out of the line', () => {
  const journeys = unitJourneys(flow);
  const u1 = journeys.get(1);
  assert.deepEqual(unitStateAt(u1, 2, 1), {
    station: 0,
    phase: 'work',
    rework: false,
    attempts: 0,
  });
  assert.deepEqual(unitStateAt(u1, 5.5, 1), {
    station: 1,
    phase: 'queue',
    rework: false,
    attempts: 0,
  });
  assert.deepEqual(unitStateAt(u1, 15, 1), {
    station: 0,
    phase: 'queue',
    rework: true,
    attempts: 1,
  });
  assert.equal(unitStateAt(u1, 22, 1).rework, true);
  assert.equal(unitStateAt(u1, 27, 1).rework, true); // until it passes QC again
  assert.equal(unitStateAt(u1, 31, 1), null); // passed the last machine
  assert.equal(unitStateAt(journeys.get(11), 3716, 1), null); // scrapped

  // Animation track: moving back to the filler after the rework send.
  const track = unitTrackAt(u1, 13, 1);
  assert.deepEqual(track.from, { station: 1, at: 'machine' });
  assert.deepEqual(track.to, { station: 0, at: 'queue' });
  assert.ok(track.frac > 0 && track.frac <= 1);
  assert.equal(track.stage, 1);
  // Leaving the line: towards the exit, then gone (packed).
  assert.equal(unitTrackAt(u1, 32, 1).to.at, 'exit');
  assert.equal(unitTrackAt(u1, 60, 1), null);
  // A unit that closes a case still moves to packing first.
  const closer = [...u1, [30, EV.pack, 1, 3]];
  assert.equal(unitTrackAt(closer, 32, 1).to.at, 'exit');
  assert.equal(unitTrackAt(closer, 60, 1), null);
  assert.equal(journeySteps(closer).at(-1).caseNo, 3);

  assert.deepEqual(
    unitsAt(journeys, 7350, 1).map((u) => u.id),
    [21],
  );
  const steps = journeySteps(u1);
  assert.equal(steps[0].type, 'enter');
  assert.deepEqual(steps[5], { t: 10, type: 'rework', station: 1, toStation: 0 });
});

test('units to cases waterfall adds up', () => {
  const w = flowWaterfall(flow.totals);
  assert.deepEqual(
    w.map((s) => s.key),
    ['entered', 'scrapped', 'inSystem', 'good', 'open', 'packed'],
  );
  assert.equal(w[0].value + w[1].value + w[2].value, w[3].value);
  assert.equal(w[3].value + w[4].value, w[5].value);
  assert.ok(Object.is(w[4].value, 0)); // no "-0"
  assert.deepEqual(flowWaterfall(null), []);
});

test('pack size: the product, else the type default', () => {
  assert.equal(packSizeOf({ type: 'liquid', packSize: 20 }), 20);
  assert.equal(packSizeOf({ type: 'liquid', packSize: null }), 12);
  assert.equal(packSizeOf({ type: 'solid' }), 24);
  assert.equal(packSizeOf({ productType: 'powder' }), 6);
  assert.equal(packSizeOf({}), 12);
});

test('track index: units in the line at a moment, and the rework loops', () => {
  const index = trackIndex(flow);
  assert.deepEqual(
    index.map((u) => [u.id, u.start, u.end]),
    [
      [1, 0, 30 + 12],
      [11, 3700, 3715 + 12],
      [21, 7300, Infinity],
    ],
  );
  assert.deepEqual(
    tracksAt(index, 13, 1).map((u) => u.id),
    [1],
  );
  assert.deepEqual(
    tracksAt(index, 7500, 1).map((u) => u.id),
    [21],
  );
  assert.deepEqual(reworkLinks(flow), [[1, 0]]);
  assert.deepEqual(trackIndex(null), []);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeShift,
  formatSimClock,
  formatSimDuration,
  lineWatchSchema,
  shiftListQuerySchema,
} from './index.js';

test('simulated clock and durations read naturally', () => {
  assert.equal(formatSimClock(8070), '02:14:30');
  assert.equal(formatSimClock(0), '00:00:00');
  assert.equal(formatSimDuration(45), '45 s');
  assert.equal(formatSimDuration(754), '12 min 34 s');
  assert.equal(formatSimDuration(720), '12 min');
  assert.equal(formatSimDuration(5400), '1 h 30 min');
});

test('a shift record reads like the synopsis example', () => {
  const machines = new Map([
    ['a', { id: 'a', code: 'M02', name: 'Filler' }],
    ['b', { id: 'b', code: 'M03', name: 'Labeller' }],
    ['c', { id: 'c', code: 'M04', name: 'QC' }],
  ]);
  const text = describeShift(
    {
      t: 8070,
      fromId: 'a',
      toId: 'b',
      cause: 'rework',
      causeShare: 0.62,
      evidence: { type: 'rework', fromMachineId: 'c', count: 41 },
    },
    machines,
  );
  assert.equal(
    text,
    'Bottleneck shifted M02 → M03 at 02:14:30. Cause: rework load (62% of M03 active time). ' +
      'Source: 41 rejects at M04 QC sent back for rework.',
  );
  const breakdown = describeShift(
    {
      t: 7200,
      fromId: 'b',
      toId: 'a',
      cause: 'breakdown',
      causeShare: 0.9,
      evidence: { type: 'breakdown', t: 7200, durationSec: 720 },
    },
    machines,
  );
  assert.match(breakdown, /Source: Breakdown at 02:00:00, repaired after 12 min\.$/);
});

test('analysis query and socket payload schemas', () => {
  assert.equal(shiftListQuerySchema.parse({}).sort, '-createdAt');
  assert.equal(shiftListQuerySchema.safeParse({ cause: 'weather' }).success, false);
  assert.deepEqual(lineWatchSchema.parse({ lineId: 'a'.repeat(24) }), {
    lineId: 'a'.repeat(24),
    presence: false,
  });
  assert.equal(lineWatchSchema.safeParse({ lineId: 'nope' }).success, false);
});

test('simulated OEE at the constraint and the reject rate', async () => {
  const { simulatedOee, runRejectRate, dominantState, compactSamples } = await import('./index.js');
  const run = {
    shiftMinutes: 480,
    config: {
      warmupMin: 0,
      stations: [
        { id: 'a', speed: 60 },
        { id: 'b', speed: 40 },
      ],
    },
    bottleneckId: 'b',
    kpis: { output: 14400, scrapped: 160 },
    machines: [
      {
        id: 'a',
        output: { mean: 14600 },
        rejects: { mean: 200 },
        stateShare: { breakdown: 0.05, changeover: 0 },
      },
      {
        id: 'b',
        output: { mean: 14400 },
        rejects: { mean: 0 },
        stateShare: { breakdown: 0.1, changeover: 0.1 },
      },
    ],
  };
  const oee = simulatedOee(run);
  assert.equal(oee.machineId, 'b');
  assert.ok(Math.abs(oee.availability - 0.8) < 1e-9);
  // ideal = 40/min × 480 min × 0.8 = 15360; 14400 / 15360 = 0.9375
  assert.ok(Math.abs(oee.performance - 0.9375) < 1e-9);
  assert.ok(Math.abs(oee.quality - 14400 / 14560) < 1e-9);
  assert.ok(Math.abs(oee.oee - 0.8 * 0.9375 * (14400 / 14560)) < 1e-9);
  assert.equal(simulatedOee({ ...run, kpis: null }), null);
  assert.ok(Math.abs(runRejectRate(run) - 200 / 29200) < 1e-9);

  assert.equal(dominantState({ process: 10, blocked: 50 }), 'blocked');
  assert.equal(dominantState({}), 'process');
  assert.deepEqual(compactSamples('m', [{ process: 60, queueAvg: 1.26, output: 3 }]), {
    id: 'm',
    states: ['process'],
    queues: [1.3],
    output: [3],
  });
});

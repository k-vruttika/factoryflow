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

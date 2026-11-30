import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyticsQuerySchema,
  auditListQuerySchema,
  createProductionLogSchema,
  createReportSchema,
  idealRateOf,
  lastFinishedShift,
  localDay,
  oeeFromSums,
  periodEnding,
  shiftOee,
  shiftWindow,
  zonedToUtc,
} from './index.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const SHIFTS = [
  { name: 'A', start: '06:00', end: '14:00' },
  { name: 'B', start: '14:00', end: '22:00' },
  { name: 'C', start: '22:00', end: '06:00' },
];
const IST = 'Asia/Kolkata';

test('shift OEE is availability × performance × quality', () => {
  // 480 min planned, 48 down: 432 run. 50/min ideal: 21,600. Made 19,440 (90%), 19,051 good (98%).
  const r = shiftOee({
    plannedMin: 480,
    downtimeMin: 48,
    idealRatePerMin: 50,
    totalCount: 19_440,
    goodCount: 19_051,
  });
  assert.equal(r.runMin, 432);
  assert.equal(r.idealCount, 21_600);
  close(r.availability, 0.9);
  close(r.performance, 0.9);
  close(r.quality, 19_051 / 19_440);
  close(r.oee, 0.9 * 0.9 * (19_051 / 19_440));
});

test('OEE stays within 0..1 and is 0 when nothing ran', () => {
  const over = shiftOee({
    plannedMin: 480,
    idealRatePerMin: 10,
    totalCount: 9000,
    goodCount: 9000,
  });
  assert.equal(over.performance, 1);
  const idle = shiftOee({
    plannedMin: 480,
    downtimeMin: 600,
    idealRatePerMin: 50,
    totalCount: 0,
    goodCount: 0,
  });
  assert.equal(idle.runMin, 0);
  assert.deepEqual([idle.availability, idle.performance, idle.quality, idle.oee], [0, 0, 0, 0]);
});

test('summed OEE weights shifts by their size, not a plain average of shift OEEs', () => {
  const a = shiftOee({
    plannedMin: 480,
    idealRatePerMin: 50,
    totalCount: 24_000,
    goodCount: 24_000,
  });
  const b = shiftOee({
    plannedMin: 60,
    downtimeMin: 30,
    idealRatePerMin: 50,
    totalCount: 750,
    goodCount: 375,
  });
  const sum = (k) => a[k] + b[k];
  const total = oeeFromSums({
    plannedMin: 540,
    runMin: sum('runMin'),
    idealCount: sum('idealCount'),
    totalCount: 24_750,
    goodCount: 24_375,
  });
  close(total.availability, 510 / 540);
  close(total.quality, 24_375 / 24_750);
  assert.ok(total.oee > (a.oee + b.oee) / 2, 'the long good shift counts for more');
});

test('ideal rate is the slowest machine', () => {
  assert.equal(idealRateOf([{ speed: 60 }, { speed: 50 }, { speed: 55 }]), 50);
  assert.equal(idealRateOf([]), 0);
});

test('plant-local shift windows, including the night shift over midnight', () => {
  assert.equal(zonedToUtc('2026-11-30', '06:00', IST).toISOString(), '2026-11-30T00:30:00.000Z');
  const a = shiftWindow('2026-11-30', SHIFTS[0], IST);
  assert.equal(a.plannedMin, 480);
  const c = shiftWindow('2026-11-30', SHIFTS[2], IST);
  assert.equal(c.start.toISOString(), '2026-11-30T16:30:00.000Z');
  assert.equal(c.end.toISOString(), '2026-12-01T00:30:00.000Z');
  assert.equal(c.plannedMin, 480);
  assert.equal(localDay(new Date('2026-11-30T20:00:00Z'), IST), '2026-12-01');
});

test('the last finished shift is the one before now, even just after midnight', () => {
  // 01:00 IST on 1 Dec: C of 30 Nov is still running, so B of 30 Nov is the last finished.
  const r = lastFinishedShift(SHIFTS, IST, new Date('2026-11-30T19:30:00Z'));
  assert.equal(r.day, '2026-11-30');
  assert.equal(r.shift, 'B');
  // 07:00 IST on 1 Dec: C of 30 Nov has just ended.
  const r2 = lastFinishedShift(SHIFTS, IST, new Date('2026-12-01T01:30:00Z'));
  assert.deepEqual([r2.day, r2.shift], ['2026-11-30', 'C']);
});

test('production log: good cannot exceed made; reasons and dates are checked', () => {
  const base = {
    lineId: 'a'.repeat(24),
    day: '2026-11-30',
    shift: 'A',
    totalCount: 100,
    goodCount: 98,
    downtime: [{ reason: 'breakdown', minutes: 20 }],
    rejects: [{ reason: 'labelOffsetMm', count: 2 }],
  };
  const ok = createProductionLogSchema.parse(base);
  assert.equal(ok.downtime[0].note, '');
  assert.equal(ok.productId, null);
  const bad = createProductionLogSchema.safeParse({ ...base, goodCount: 101 });
  assert.equal(bad.error.issues[0].path[0], 'goodCount');
  assert.equal(createProductionLogSchema.safeParse({ ...base, day: '2026-02-30' }).success, false);
  assert.equal(
    createProductionLogSchema.safeParse({ ...base, rejects: [{ reason: 'smell', count: 1 }] })
      .success,
    false,
  );
});

test('periods: from before to, at most a year; presets end today', () => {
  assert.deepEqual(periodEnding('2026-11-30', 7), { from: '2026-11-24', to: '2026-11-30' });
  assert.equal(
    analyticsQuerySchema.safeParse({ from: '2026-11-30', to: '2026-11-01' }).success,
    false,
  );
  assert.equal(
    analyticsQuerySchema.safeParse({ from: '2025-01-01', to: '2026-11-30' }).success,
    false,
  );
  const r = createReportSchema.parse({
    type: 'oee',
    format: 'pdf',
    from: '2026-11-01',
    to: '2026-11-30',
  });
  assert.equal(r.lineId, null);
});

test('audit list query defaults to newest first', () => {
  const q = auditListQuerySchema.parse({});
  assert.equal(q.sort, '-createdAt');
  assert.equal(q.limit, 50);
});

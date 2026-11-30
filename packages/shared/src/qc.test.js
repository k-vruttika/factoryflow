import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checksFor,
  decideResult,
  evaluateUnit,
  inspectionInputSchema,
  rejectRate,
} from './index.js';

const juice = {
  type: 'liquid',
  qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
};
const biscuits = {
  type: 'solid',
  qcLimits: { weightMinG: 196, weightMaxG: 206, checkBatchCode: true, checkExpiry: false },
};
const flour = {
  type: 'powder',
  qcLimits: { weightMinG: 995, weightMaxG: 1010, sealCheck: true, printCheck: false },
};

test('the checks follow the product type and its QC limits', () => {
  assert.deepEqual(
    checksFor(juice).map((c) => c.key),
    ['fillMl', 'labelOffsetMm', 'seal', 'barcode'],
  );
  assert.deepEqual(
    checksFor({ ...juice, qcLimits: { ...juice.qcLimits, barcodeRequired: false } }).map(
      (c) => c.key,
    ),
    ['fillMl', 'labelOffsetMm', 'seal'],
  );
  assert.deepEqual(
    checksFor(biscuits).map((c) => c.key),
    ['weightG', 'batchCode', 'barcode'],
  );
  assert.deepEqual(
    checksFor(flour).map((c) => c.key),
    ['weightG', 'seal', 'barcode'],
  );
  assert.deepEqual(checksFor({ type: 'other' }), []);
});

test('evaluateUnit checks measurements against limits and flags', () => {
  const good = evaluateUnit(juice, { fillMl: 500, labelOffsetMm: 1.5, seal: true, barcode: true });
  assert.equal(good.ok, true);
  assert.deepEqual(good.failed, []);
  assert.deepEqual(good.checks.fillMl, { value: 500, ok: true });

  const bad = evaluateUnit(juice, { fillMl: 490, labelOffsetMm: 3, seal: true });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.failed, ['fillMl', 'labelOffsetMm', 'barcode']);
  assert.deepEqual(bad.checks.barcode, { value: null, ok: false });
  // Limits are inclusive.
  assert.equal(evaluateUnit(biscuits, { weightG: 206, batchCode: true, barcode: true }).ok, true);
  assert.equal(evaluateUnit(flour, { weightG: 1000, seal: false, barcode: true }).ok, false);
});

test('a failed unit is reworked once, then scrapped', () => {
  assert.equal(decideResult(true, 0), 'pass');
  assert.equal(decideResult(true, 1), 'pass');
  assert.equal(decideResult(false, 0), 'rework');
  assert.equal(decideResult(false, 1), 'scrap');
});

test('reject rate over the latest inspections', () => {
  assert.equal(rejectRate([]), 0);
  assert.equal(rejectRate(['pass', 'rework', 'scrap', 'pass']), 0.5);
  const sixty = [...Array(10).fill('scrap'), ...Array(50).fill('pass')];
  assert.equal(rejectRate(sixty), 10 / 50); // only the latest 50 count
});

test('the inspection payload', () => {
  const ok = inspectionInputSchema.parse({
    clientId: '6f1c2b1e-8a1f-4c2e-9b1a-2f3e4d5c6b7a',
    batchId: 'a'.repeat(24),
    unitId: 'U-0001',
    values: { fillMl: 500, seal: true },
    inspectedAt: '2026-12-01T10:00:00Z',
  });
  assert.ok(ok.inspectedAt instanceof Date);
  assert.equal(ok.notes, '');
  assert.equal(inspectionInputSchema.safeParse({ ...ok, clientId: 'not-a-uuid' }).success, false);
  assert.equal(
    inspectionInputSchema.safeParse({ ...ok, values: { colour: 'red' } }).success,
    false,
  );
});

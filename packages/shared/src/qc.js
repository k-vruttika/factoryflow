import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';

// Quality control and traceability (module 15, SYNOPSIS 9.5).

export const QC_RESULTS = Object.freeze({ PASS: 'pass', REWORK: 'rework', SCRAP: 'scrap' });
export const QC_RESULT_VALUES = Object.freeze(Object.values(QC_RESULTS));

/** A batch goes on QC hold when more than this share of its recent units fail. */
export const QC_REJECT_LIMIT = 0.05;
/** The reject rate is taken over the last this-many inspections of the batch… */
export const QC_REJECT_WINDOW = 50;
/** …once at least this many units have been inspected. */
export const QC_REJECT_MIN = 20;

/**
 * What the QC station checks for each product type (SYNOPSIS 9.5): measurements against the
 * product's QC limits, and pass/fail checks (some only when the product asks for them).
 * `when(limits)` says whether a pass/fail check applies.
 */
export const QC_CHECKS = Object.freeze({
  liquid: [
    { key: 'fillMl', kind: 'measure', unit: 'ml', min: 'fillMinMl', max: 'fillMaxMl' },
    { key: 'labelOffsetMm', kind: 'measure', unit: 'mm', max: 'labelOffsetMaxMm', min: null },
    { key: 'seal', kind: 'flag' },
    { key: 'barcode', kind: 'flag', when: (l) => l.barcodeRequired },
  ],
  solid: [
    { key: 'weightG', kind: 'measure', unit: 'g', min: 'weightMinG', max: 'weightMaxG' },
    { key: 'batchCode', kind: 'flag', when: (l) => l.checkBatchCode },
    { key: 'expiry', kind: 'flag', when: (l) => l.checkExpiry },
    { key: 'barcode', kind: 'flag' },
  ],
  powder: [
    { key: 'weightG', kind: 'measure', unit: 'g', min: 'weightMinG', max: 'weightMaxG' },
    { key: 'seal', kind: 'flag', when: (l) => l.sealCheck },
    { key: 'print', kind: 'flag', when: (l) => l.printCheck },
    { key: 'barcode', kind: 'flag' },
  ],
});

export const QC_CHECK_KEYS = Object.freeze([
  'fillMl',
  'labelOffsetMm',
  'weightG',
  'seal',
  'barcode',
  'batchCode',
  'expiry',
  'print',
]);

/** The checks that apply to a product (type and QC limits). */
export function checksFor(product) {
  const limits = product?.qcLimits ?? {};
  return (QC_CHECKS[product?.type] ?? []).filter((c) => !c.when || c.when(limits));
}

/**
 * Evaluate one unit against its product. `values` holds a number for each measurement and a
 * boolean for each pass/fail check. Returns { checks: { key: { value, ok } }, ok, failed }.
 * A missing value fails its check.
 */
export function evaluateUnit(product, values = {}) {
  const limits = product?.qcLimits ?? {};
  const checks = {};
  const failed = [];
  for (const c of checksFor(product)) {
    const value = values[c.key];
    let ok;
    if (c.kind === 'measure') {
      const lo = c.min ? limits[c.min] : -Infinity;
      const hi = c.max ? limits[c.max] : Infinity;
      ok = typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi;
    } else {
      ok = value === true;
    }
    checks[c.key] = { value: value ?? null, ok };
    if (!ok) failed.push(c.key);
  }
  return { checks, ok: failed.length === 0, failed };
}

/**
 * The result of an inspection: pass, or for a failed unit rework the first time and scrap the
 * second (SYNOPSIS 9.5: a fail goes to rework and is re-inspected; a second fail is scrapped).
 */
export const decideResult = (ok, previousFails) =>
  ok ? QC_RESULTS.PASS : previousFails >= 1 ? QC_RESULTS.SCRAP : QC_RESULTS.REWORK;

const valuesSchema = z
  .object(
    Object.fromEntries(
      QC_CHECK_KEYS.map((k) => [
        k,
        ['fillMl', 'labelOffsetMm', 'weightG'].includes(k)
          ? z.number().min(0).max(100_000).optional()
          : z.boolean().optional(),
      ]),
    ),
  )
  .strict();

/**
 * One inspection as the station sends it. `clientId` is made on the device when the unit is
 * recorded, so sending it again (offline sync retried) never creates a second inspection.
 */
export const inspectionInputSchema = z
  .object({
    clientId: z.uuid({ error: 'clientId must be a UUID' }),
    batchId: objectIdSchema,
    unitId: z
      .string()
      .trim()
      .min(1, 'Unit id is required')
      .max(40)
      .regex(/^[A-Za-z0-9._/-]+$/, 'Letters, digits, dot, dash, slash'),
    values: valuesSchema,
    inspectedAt: z.coerce.date(),
    notes: z.string().trim().max(200).default(''),
  })
  .strict();

export const syncInspectionsSchema = z
  .object({ inspections: z.array(inspectionInputSchema).min(1).max(200) })
  .strict();

export const inspectionListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(['inspectedAt', 'createdAt']).default('-inspectedAt'),
  batchId: objectIdSchema.optional(),
  lineId: objectIdSchema.optional(),
  result: z.enum(QC_RESULT_VALUES).optional(),
  unitId: z.string().trim().max(40).optional(),
  plantId: objectIdSchema.optional(),
});

export const qcBatchesQuerySchema = z.object({
  lineId: objectIdSchema.optional(),
  plantId: objectIdSchema.optional(),
});

export const batchParamsSchema = z.object({ batchId: objectIdSchema });

/** Reject rate of the latest inspections (newest first): rework and scrap over all. */
export function rejectRate(results) {
  const recent = results.slice(0, QC_REJECT_WINDOW);
  if (recent.length === 0) return 0;
  return recent.filter((r) => r !== QC_RESULTS.PASS).length / recent.length;
}

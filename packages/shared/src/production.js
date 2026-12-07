import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';
import { QC_CHECK_KEYS } from './qc.js';

// Production records and OEE (module 12), reports (module 18) and the audit log query (module 18).

const DAY_MS = 86_400_000;
const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** The usual "world class" OEE mark, drawn as a reference line on the trends. */
export const OEE_WORLD_CLASS = 0.85;

/** Why a line stood still during a shift. Planned time minus these minutes is the run time. */
export const DOWNTIME_REASONS = Object.freeze(['breakdown', 'changeover', 'minorStop', 'material']);
export const DOWNTIME_REASON_LABELS = Object.freeze({
  breakdown: 'Breakdown',
  changeover: 'Changeover',
  minorStop: 'Minor stops',
  material: 'Waiting for material',
});
/** The cause colour each reason is drawn in (the same cause tokens as the bottleneck timeline). */
export const DOWNTIME_REASON_CAUSE = Object.freeze({
  breakdown: 'breakdown',
  changeover: 'changeover',
  minorStop: 'process',
  material: 'process',
});

/** Reject reasons are the QC checks that failed (module 15). */
export const REJECT_REASONS = QC_CHECK_KEYS;
export const REJECT_REASON_LABELS = Object.freeze({
  fillMl: 'Fill level',
  labelOffsetMm: 'Label position',
  weightG: 'Weight',
  seal: 'Seal',
  barcode: 'Barcode',
  batchCode: 'Batch code',
  expiry: 'Expiry date',
  print: 'Print',
});

/**
 * OEE from summed shift figures: availability = run / planned time, performance = units made /
 * units the line could make at its rated speed in the run time, quality = good / units made.
 * Summing before dividing weights every shift by its length, so a short shift cannot skew a week.
 */
export function oeeFromSums({
  plannedMin = 0,
  runMin = 0,
  idealCount = 0,
  totalCount = 0,
  goodCount = 0,
}) {
  const availability = plannedMin > 0 ? clamp01(runMin / plannedMin) : 0;
  const performance = idealCount > 0 ? clamp01(totalCount / idealCount) : 0;
  const quality = totalCount > 0 ? clamp01(goodCount / totalCount) : 0;
  return { availability, performance, quality, oee: availability * performance * quality };
}

/** OEE of one shift. `idealRatePerMin` is the rated speed of the line's slowest machine. */
export function shiftOee({ plannedMin, downtimeMin = 0, idealRatePerMin, totalCount, goodCount }) {
  const runMin = Math.max(0, plannedMin - downtimeMin);
  const idealCount = idealRatePerMin * runMin;
  return {
    runMin,
    idealCount,
    ...oeeFromSums({ plannedMin, runMin, idealCount, totalCount, goodCount }),
  };
}

/** The line's ideal rate: the rated speed (units per minute) of its slowest machine. */
export const idealRateOf = (machines) =>
  machines.length ? Math.min(...machines.map((m) => Number(m.speed) || Infinity)) : 0;

// ---- plant-local days and shifts ----

function offsetMin(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const v = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  return (
    (Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - date.getTime()) / 60_000
  );
}

/** The UTC instant of a plant-local wall-clock time ("2026-11-30", "06:00", "Asia/Kolkata"). */
export function zonedToUtc(day, hhmm, timeZone = 'UTC') {
  const [y, m, d] = day.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = offsetMin(new Date(guess), timeZone);
  const t = guess - first * 60_000;
  const second = offsetMin(new Date(t), timeZone);
  return new Date(second === first ? t : guess - second * 60_000);
}

/** The plant-local calendar day of an instant, as YYYY-MM-DD (the browser's zone if none). */
export const localDay = (date, timeZone) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

/** Add whole days to a YYYY-MM-DD day. */
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Midnight UTC of a day: how a production log's day is stored (for date windows). */
export const dayToDate = (day) => new Date(`${day}T00:00:00.000Z`);

/**
 * Start and end of a shift that starts on `day`. A shift ending at or before its start
 * (C: 22:00-06:00) ends the next morning.
 */
export function shiftWindow(day, shift, timeZone = 'UTC') {
  const start = zonedToUtc(day, shift.start, timeZone);
  let end = zonedToUtc(day, shift.end, timeZone);
  if (end <= start) end = zonedToUtc(addDays(day, 1), shift.end, timeZone);
  return { start, end, plannedMin: Math.round((end - start) / 60_000) };
}

/** The most recent shift that has ended by `now`: the one an operator logs at handover. */
export function lastFinishedShift(shifts, timeZone = 'UTC', now = new Date()) {
  const today = localDay(now, timeZone);
  let best = null;
  for (const day of [today, addDays(today, -1), addDays(today, -2)]) {
    for (const shift of shifts) {
      const w = shiftWindow(day, shift, timeZone);
      if (w.end <= now && (!best || w.end > best.end)) best = { day, shift: shift.name, ...w };
    }
  }
  return best;
}

// ---- schemas ----

export const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date (YYYY-MM-DD)')
  .refine(
    (d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && dayToDate(d).toISOString().startsWith(d),
    {
      message: 'must be a real date',
    },
  );

const count = (max = 10_000_000) => z.coerce.number().int('Whole units only').min(0).max(max);

export const downtimeEntrySchema = z.object({
  reason: z.enum(DOWNTIME_REASONS),
  minutes: z.coerce.number().int('Whole minutes').min(1, 'At least 1 minute').max(1440),
  note: z.string().trim().max(200).default(''),
  workOrderId: objectIdSchema.nullable().default(null),
});

export const rejectEntrySchema = z.object({
  reason: z.enum(REJECT_REASONS),
  count: count(1_000_000).refine((n) => n > 0, 'At least 1'),
});

const productionFields = {
  productId: objectIdSchema.nullable().default(null),
  totalCount: count(),
  goodCount: count(),
  downtime: z.array(downtimeEntrySchema).max(50).default([]),
  rejects: z.array(rejectEntrySchema).max(20).default([]),
  notes: z.string().trim().max(500).default(''),
};

const goodNotAboveTotal = (v, ctx) => {
  if (v.goodCount > v.totalCount) {
    ctx.addIssue({
      code: 'custom',
      path: ['goodCount'],
      message: 'Good units cannot be more than the units made',
    });
  }
};

/** One shift of one line (module 12). Planned time and ideal rate come from the plant and line. */
export const createProductionLogSchema = z
  .object({
    lineId: objectIdSchema,
    day: daySchema,
    shift: z.string().trim().min(1).max(20),
    plantId: objectIdSchema.optional(),
    ...productionFields,
  })
  .superRefine(goodNotAboveTotal);

export const updateProductionLogSchema = z
  .object({ version: z.coerce.number().int().min(1), ...productionFields })
  .superRefine(goodNotAboveTotal);

export const PRODUCTION_LOG_SORT_FIELDS = Object.freeze(['date', 'oee', 'createdAt']);

export const productionLogListQuerySchema = listQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  sort: sortSchema(PRODUCTION_LOG_SORT_FIELDS).default('-date'),
  lineId: objectIdSchema.optional(),
  shift: z.string().trim().max(20).optional(),
  from: daySchema.optional(),
  to: daySchema.optional(),
  plantId: objectIdSchema.optional(),
});

export const productionDraftQuerySchema = z.object({
  lineId: objectIdSchema,
  day: daySchema,
  shift: z.string().trim().min(1).max(20),
  plantId: objectIdSchema.optional(),
});

/** Longest period one analytics query or report may cover. */
export const MAX_PERIOD_DAYS = 366;

const periodRefine = (v, ctx) => {
  if (v.from > v.to) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'The end must be on or after the start',
    });
  } else if ((dayToDate(v.to) - dayToDate(v.from)) / DAY_MS + 1 > MAX_PERIOD_DAYS) {
    ctx.addIssue({ code: 'custom', path: ['from'], message: `At most ${MAX_PERIOD_DAYS} days` });
  }
};

export const analyticsQuerySchema = z
  .object({
    from: daySchema,
    to: daySchema,
    lineId: objectIdSchema.optional(),
    plantId: objectIdSchema.optional(),
  })
  .superRefine(periodRefine);

/** The last `days` days up to and including `today` (YYYY-MM-DD). */
export const periodEnding = (today, days) => ({ from: addDays(today, -(days - 1)), to: today });

// ---- reports (module 18) ----

export const REPORT_TYPES = Object.freeze(['oee', 'maintenance']);
export const REPORT_TYPE_LABELS = Object.freeze({
  oee: 'OEE and quality',
  maintenance: 'Maintenance',
});
export const REPORT_FORMATS = Object.freeze(['pdf', 'xlsx']);
export const REPORT_FORMAT_LABELS = Object.freeze({ pdf: 'PDF', xlsx: 'Excel' });

export const createReportSchema = z
  .object({
    type: z.enum(REPORT_TYPES),
    format: z.enum(REPORT_FORMATS),
    from: daySchema,
    to: daySchema,
    lineId: objectIdSchema.nullable().default(null),
    plantId: objectIdSchema.optional(),
  })
  .superRefine(periodRefine);

export const reportListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(['createdAt']).default('-createdAt'),
  type: z.enum(REPORT_TYPES).optional(),
  /** Only reports of this line (plant-wide reports have no line). */
  lineId: objectIdSchema.optional(),
  plantId: objectIdSchema.optional(),
});

// ---- audit log (module 18) ----

export const auditListQuerySchema = listQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  sort: sortSchema(['createdAt']).default('-createdAt'),
  action: z.string().trim().max(60).optional(),
  entityType: z.string().trim().max(40).optional(),
  userId: objectIdSchema.optional(),
  from: daySchema.optional(),
  to: daySchema.optional(),
  plantId: objectIdSchema.optional(),
});

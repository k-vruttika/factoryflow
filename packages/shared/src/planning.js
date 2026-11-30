import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';

// Production orders and scheduling (module 10, SYNOPSIS 8.2 and 9.4).

export const ORDER_STATUSES = Object.freeze({
  DRAFT: 'draft',
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});
export const ORDER_STATUS_VALUES = Object.freeze(Object.values(ORDER_STATUSES));
export const ORDER_STATUS_LABELS = Object.freeze({
  draft: 'Draft',
  scheduled: 'Scheduled',
  completed: 'Completed',
  cancelled: 'Cancelled',
});

/** Packaging reservation of an order (module 11): all materials reserved, or none. */
export const RESERVATION_STATUSES = Object.freeze({
  NONE: 'none',
  RESERVED: 'reserved',
  CONSUMED: 'consumed',
});
export const RESERVATION_STATUS_VALUES = Object.freeze(Object.values(RESERVATION_STATUSES));

export const ORDER_PRIORITIES = Object.freeze(['low', 'normal', 'high']);

export const ORDER_LIMITS = Object.freeze({ maxQuantity: 10_000_000 });

const quantity = z.coerce
  .number({ error: 'Enter a number' })
  .int('Whole units only')
  .min(1, 'At least 1')
  .max(ORDER_LIMITS.maxQuantity, 'At most 10,000,000');
const dueDate = z.coerce.date({ error: 'Pick a due date' });
const notes = z.string().trim().max(500, 'At most 500 characters');

export const createOrderSchema = z
  .object({
    productId: objectIdSchema,
    quantity,
    dueDate,
    priority: z.enum(ORDER_PRIORITIES).default('normal'),
    notes: notes.default(''),
    plantId: objectIdSchema.optional(),
  })
  .strict();

export const updateOrderSchema = z
  .object({
    version: z.number().int().min(1),
    quantity: quantity.optional(),
    dueDate: dueDate.optional(),
    priority: z.enum(ORDER_PRIORITIES).optional(),
    notes: notes.optional(),
  })
  .strict();

export const ORDER_SORT_FIELDS = Object.freeze(['createdAt', 'dueDate', 'code']);
export const orderListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(ORDER_SORT_FIELDS).default('-createdAt'),
  status: z.enum(ORDER_STATUS_VALUES).optional(),
  productId: objectIdSchema.optional(),
  lineId: objectIdSchema.optional(),
  plantId: objectIdSchema.optional(),
});

/** POST /orders/:id/schedule: put the order on a line (appended to its schedule). */
export const scheduleOrderSchema = z.object({ lineId: objectIdSchema }).strict();

/** GET /schedules/:lineId and the schedule edits carry its version (409 when stale). */
export const lineParamsSchema = z.object({ lineId: objectIdSchema });
export const moveBatchSchema = z
  .object({
    version: z.number().int().min(1),
    batchId: objectIdSchema,
    toIndex: z.number().int().min(0),
  })
  .strict();
export const resequenceSchema = z.object({ version: z.number().int().min(1) }).strict();
export const simulateScheduleSchema = z
  .object({
    replications: z.number().int().min(1).max(100).default(10),
    seed: z.number().int().min(0).max(4_294_967_295).optional(),
  })
  .strict();

// ---- scheduling maths (server and client share it, so the Gantt updates optimistically) ----

/**
 * Changeover minutes between two batches on a line: none for the same product, otherwise the
 * longest changeover of any machine (the line waits for its slowest changeover), same-type or
 * cross-type. `line` carries `changeover: { sameTypeMin, crossTypeMin }` (see lineChangeover).
 */
export function changeoverBetween(prev, next, line) {
  if (!prev || !next || prev.productId === next.productId) return 0;
  const same = prev.productType === next.productType;
  return same ? (line.changeover?.sameTypeMin ?? 0) : (line.changeover?.crossTypeMin ?? 0);
}

/** A line's changeover times: the longest of its machines, per kind. */
export function lineChangeover(machines = []) {
  return {
    sameTypeMin: Math.max(0, ...machines.map((m) => m.changeover?.sameTypeMin ?? 0)),
    crossTypeMin: Math.max(0, ...machines.map((m) => m.changeover?.crossTypeMin ?? 0)),
  };
}

const MIN = 60_000;

/**
 * Times of a sequence of batches on a line. `ratePerHour` is the line's throughput.
 * Each batch: { id, productId, productType, quantity, dueDate }.
 * Returns { batches: [{ ...batch, changeoverMin, start, end, late }], changeoverMin, end,
 * lateCount } with ISO timestamps.
 */
export function planTimeline(batches, { start, ratePerHour, line }) {
  let t = new Date(start).getTime();
  let total = 0;
  let late = 0;
  const rate = ratePerHour > 0 ? ratePerHour : 1;
  const out = batches.map((b, i) => {
    const co = changeoverBetween(batches[i - 1], b, line);
    total += co;
    const begin = t + co * MIN;
    const end = begin + (b.quantity / rate) * 3_600_000;
    t = end;
    const isLate = b.dueDate ? end > new Date(b.dueDate).getTime() : false;
    if (isLate) late += 1;
    return {
      ...b,
      changeoverMin: co,
      start: new Date(begin).toISOString(),
      end: new Date(end).toISOString(),
      late: isLate,
    };
  });
  return { batches: out, changeoverMin: total, end: new Date(t).toISOString(), lateCount: late };
}

/** Move the batch at `from` to `to` (a copy). */
export function moveItem(list, from, to) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/**
 * A sequence with fewer changeovers that still respects due dates where it can: batches of the
 * same product run together, products of the same type follow each other, and groups go in
 * order of their earliest due date. Of this and the earliest-due-date order, the one with fewer
 * late batches wins, then the one with less changeover time.
 */
export function sequenceForChangeovers(batches, opts) {
  const due = (b) => (b.dueDate ? new Date(b.dueDate).getTime() : Infinity);
  const edd = [...batches].sort((a, b) => due(a) - due(b));

  const byProduct = new Map();
  for (const b of edd) {
    if (!byProduct.has(b.productId)) byProduct.set(b.productId, []);
    byProduct.get(b.productId).push(b);
  }
  const groups = [...byProduct.values()].map((items) => ({
    items,
    type: items[0].productType,
    due: due(items[0]),
  }));
  const byType = new Map();
  for (const g of groups) {
    if (!byType.has(g.type)) byType.set(g.type, []);
    byType.get(g.type).push(g);
  }
  const typeBlocks = [...byType.values()]
    .map((gs) => ({ gs: gs.sort((a, b) => a.due - b.due), due: Math.min(...gs.map((g) => g.due)) }))
    .sort((a, b) => a.due - b.due);
  const grouped = typeBlocks.flatMap((tb) => tb.gs.flatMap((g) => g.items));

  const a = planTimeline(grouped, opts);
  const b = planTimeline(edd, opts);
  const better =
    a.lateCount < b.lateCount || (a.lateCount === b.lateCount && a.changeoverMin <= b.changeoverMin)
      ? grouped
      : edd;
  return better;
}

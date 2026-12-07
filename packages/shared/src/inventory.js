import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';

// Packaging inventory (module 11, SYNOPSIS 8.2): bottles, caps, pouches, labels and boxes.

export const ITEM_CATEGORIES = Object.freeze([
  'bottle',
  'cap',
  'jar',
  'pouch',
  'label',
  'box',
  'film',
  'other',
]);
export const ITEM_CATEGORY_LABELS = Object.freeze({
  bottle: 'Bottle',
  cap: 'Cap',
  jar: 'Jar',
  pouch: 'Pouch',
  label: 'Label',
  box: 'Box',
  film: 'Film',
  other: 'Other',
});
export const ITEM_UNITS = Object.freeze(['pcs', 'kg', 'm', 'roll']);

export const MOVEMENT_TYPES = Object.freeze({
  RECEIPT: 'receipt',
  ADJUSTMENT: 'adjustment',
  RESERVATION: 'reservation',
  RELEASE: 'release',
  CONSUMPTION: 'consumption',
});
export const MOVEMENT_TYPE_VALUES = Object.freeze(Object.values(MOVEMENT_TYPES));
export const MOVEMENT_TYPE_LABELS = Object.freeze({
  receipt: 'Receipt',
  adjustment: 'Adjustment',
  reservation: 'Reserved',
  release: 'Released',
  consumption: 'Consumed',
});

const whole = (label) =>
  z.coerce
    .number({ error: 'Enter a number' })
    .int('Whole numbers only')
    .min(0, `${label} cannot be negative`)
    .max(1_000_000_000, 'Too large');

/** Which products use this item, and how much per finished unit (1/12 for a 12-pack box). */
export const itemUsageSchema = z
  .object({
    productId: objectIdSchema,
    perUnit: z.coerce
      .number({ error: 'Enter a number' })
      .positive('More than 0')
      .max(1000, 'At most 1000'),
  })
  .strict();

const usage = z
  .array(itemUsageSchema)
  .max(50)
  .refine((u) => new Set(u.map((x) => x.productId)).size === u.length, {
    message: 'Each product once',
  });

const itemFields = {
  name: z.string().trim().min(1, 'Name is required').max(100),
  category: z.enum(ITEM_CATEGORIES, { error: 'Pick a category' }),
  unit: z.enum(ITEM_UNITS).default('pcs'),
  reorderLevel: whole('Reorder level'),
  reorderQty: whole('Reorder quantity'),
  unitCostPaise: whole('Unit cost'),
  supplier: z.string().trim().max(100).default(''),
  usage: usage.default([]),
};

export const createItemSchema = z
  .object({
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{2,24}$/, '2–24 letters, digits or dashes'),
    ...itemFields,
    stock: whole('Opening stock').default(0),
    plantId: objectIdSchema.optional(),
  })
  .strict();

/** Stock changes only through receipts, adjustments and order reservations (the ledger). */
export const updateItemSchema = z
  .object({
    version: z.number().int().min(1),
    ...Object.fromEntries(Object.entries(itemFields).map(([k, v]) => [k, v.optional()])),
  })
  .strict();

export const receiptSchema = z
  .object({
    quantity: z.coerce.number().int('Whole numbers only').min(1, 'At least 1').max(1_000_000_000),
    note: z.string().trim().max(200).default(''),
  })
  .strict();

export const adjustmentSchema = z
  .object({
    quantity: z.coerce
      .number()
      .int('Whole numbers only')
      .refine((q) => q !== 0, 'Cannot be 0')
      .refine((q) => Math.abs(q) <= 1_000_000_000, 'Too large'),
    reason: z.string().trim().min(3, 'Give a reason').max(200),
  })
  .strict();

export const ITEM_SORT_FIELDS = Object.freeze(['name', 'sku', 'updatedAt']);
export const itemListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(ITEM_SORT_FIELDS).default('name'),
  category: z.enum(ITEM_CATEGORIES).optional(),
  /** Only items at or below their reorder level (available = stock − reserved). */
  low: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  productId: objectIdSchema.optional(),
  /** Only items used by products made on this line. */
  lineId: objectIdSchema.optional(),
  plantId: objectIdSchema.optional(),
});

export const movementListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(['createdAt']).default('-createdAt'),
  itemId: objectIdSchema.optional(),
  orderId: objectIdSchema.optional(),
  type: z.enum(MOVEMENT_TYPE_VALUES).optional(),
  plantId: objectIdSchema.optional(),
});

/** Stock that can still be reserved. */
export const availableOf = (item) => (item?.stock ?? 0) - (item?.reserved ?? 0);

/** True when the item should be reordered. */
export const isLowStock = (item) => availableOf(item) <= (item?.reorderLevel ?? 0);

/** Packaging needed for `quantity` units of a product: whole units, rounded up per item. */
export function requirementsFor(items, productId, quantity) {
  const out = [];
  for (const item of items) {
    const use = (item.usage ?? []).find((u) => String(u.productId) === String(productId));
    if (use)
      out.push({ itemId: String(item._id ?? item.id), need: Math.ceil(use.perUnit * quantity) });
  }
  return out;
}

/** Suggested order for a low item: back up to twice its reorder level, at least reorderQty. */
export function suggestedReorder(item) {
  const gap = 2 * (item.reorderLevel ?? 0) - availableOf(item);
  return Math.max(item.reorderQty ?? 0, gap, 0);
}

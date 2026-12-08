import { z } from 'zod';
import { isoDateSchema, listQuerySchema, objectIdSchema, sortSchema } from './common.js';

/** Product types (SYNOPSIS 9.5). Each is a Mongoose discriminator with its own fields. */
export const PRODUCT_TYPES = Object.freeze({ LIQUID: 'liquid', SOLID: 'solid', POWDER: 'powder' });
export const PRODUCT_TYPE_VALUES = Object.freeze(Object.values(PRODUCT_TYPES));
/** Good units per shipping case when a product does not say (Line A 12, B 24, C 6). */
export const PACK_SIZE_DEFAULTS = Object.freeze({ liquid: 12, solid: 24, powder: 6 });
export const packSizeOf = (product) =>
  product?.packSize ?? PACK_SIZE_DEFAULTS[product?.type ?? product?.productType] ?? 12;
export const PRODUCT_TYPE_LABELS = Object.freeze({
  liquid: 'Liquid',
  solid: 'Solid',
  powder: 'Powder',
});

/** Containers allowed per type (SYNOPSIS 9.5 table). */
export const CONTAINERS = Object.freeze({
  liquid: Object.freeze(['pet-bottle', 'glass-bottle']),
  solid: Object.freeze(['box', 'wrapper']),
  powder: Object.freeze(['pouch', 'hdpe-jar']),
});
export const CONTAINER_LABELS = Object.freeze({
  'pet-bottle': 'PET bottle',
  'glass-bottle': 'Glass bottle',
  box: 'Box',
  wrapper: 'Wrapper',
  pouch: 'Pouch',
  'hdpe-jar': 'HDPE jar',
});

/** Fill method follows from the type: volume, count or weight. */
export const FILL_METHODS = Object.freeze({ liquid: 'volume', solid: 'count', powder: 'weight' });

export const PRODUCT_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
export const PRODUCT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

const num = (message = 'Enter a number') => z.number({ error: message });
const positive = (max, unit) =>
  num().positive('Must be more than 0').max(max, `At most ${max} ${unit}`);
const flag = z.boolean();

export const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{2,24}$/, 'Use 2–24 letters, digits or dashes');

const common = {
  name: z.string().trim().min(1, 'Name is required').max(100),
  sku: skuSchema,
  material: z.string().trim().min(1, 'Material is required').max(60),
  /** Selling price per unit in paise (₹1 = 100 paise). */
  pricePaise: num()
    .int('Price must be in whole paise')
    .min(0, 'Cannot be negative')
    .max(100_000_000, 'At most ₹10,00,000'),
  description: z.string().trim().max(500).default(''),
  shelfLifeDays: num().int().min(1).max(3650).nullable().default(null),
  /** Good units per shipping case (packing). Null = the type's default. */
  packSize: num().int('Whole units').min(1, 'At least 1').max(1000).nullable().default(null),
  /** The lines that make this product. Omitted on update = unchanged. */
  lineIds: z.array(objectIdSchema).max(20).optional(),
};

const between = (min, target, max) => (v) =>
  v.qcLimits[min] <= v.fill[target] && v.fill[target] <= v.qcLimits[max];

/** Fill and QC fields of each type: what is filled, and what the QC station checks. */
const TYPE_FIELDS = {
  liquid: {
    fill: z.object({ volumeMl: positive(20_000, 'ml') }).strict(),
    qcLimits: z
      .object({
        fillMinMl: positive(20_000, 'ml'),
        fillMaxMl: positive(20_000, 'ml'),
        labelOffsetMaxMm: num().min(0, 'Cannot be negative').max(20, 'At most 20 mm'),
        barcodeRequired: flag,
      })
      .strict(),
    check: between('fillMinMl', 'volumeMl', 'fillMaxMl'),
    message: 'Fill volume must be between the QC minimum and maximum',
    path: ['qcLimits', 'fillMaxMl'],
  },
  solid: {
    fill: z
      .object({
        unitsPerPack: num().int('Must be a whole number').min(1, 'At least 1').max(1000),
        targetWeightG: positive(50_000, 'g'),
      })
      .strict(),
    qcLimits: z
      .object({
        weightMinG: positive(50_000, 'g'),
        weightMaxG: positive(50_000, 'g'),
        checkBatchCode: flag,
        checkExpiry: flag,
      })
      .strict(),
    check: between('weightMinG', 'targetWeightG', 'weightMaxG'),
    message: 'Target weight must be between the QC minimum and maximum',
    path: ['qcLimits', 'weightMaxG'],
  },
  powder: {
    fill: z.object({ netWeightG: positive(50_000, 'g') }).strict(),
    qcLimits: z
      .object({
        weightMinG: positive(50_000, 'g'),
        weightMaxG: positive(50_000, 'g'),
        sealCheck: flag,
        printCheck: flag,
      })
      .strict(),
    check: between('weightMinG', 'netWeightG', 'weightMaxG'),
    message: 'Net weight must be between the QC minimum and maximum',
    path: ['qcLimits', 'weightMaxG'],
  },
};

function productUnion({ withPlant }) {
  return z.discriminatedUnion(
    'type',
    PRODUCT_TYPE_VALUES.map((type) => {
      const t = TYPE_FIELDS[type];
      return z
        .object({
          type: z.literal(type),
          ...common,
          container: z.enum(CONTAINERS[type], {
            error: `A ${type} product uses ${CONTAINERS[type].map((c) => CONTAINER_LABELS[c]).join(' or ')}`,
          }),
          fill: t.fill,
          qcLimits: t.qcLimits,
          ...(withPlant ? { plantId: objectIdSchema.optional() } : {}),
        })
        .strict()
        .refine(t.check, { message: t.message, path: t.path });
    }),
    { error: `Product type must be one of ${PRODUCT_TYPE_VALUES.join(', ')}` },
  );
}

/** POST /products. Admins may pass plantId; everyone else creates in their own plant. */
export const createProductSchema = productUnion({ withPlant: true });
/** PUT /products/:id: replaces the editable fields. The type cannot change. */
export const updateProductSchema = productUnion({ withPlant: false });

export const PRODUCT_SORT_FIELDS = Object.freeze(['name', 'sku', 'pricePaise', 'updatedAt']);
export const productListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(PRODUCT_SORT_FIELDS).default('name'),
  type: z.enum(PRODUCT_TYPE_VALUES).optional(),
  container: z.enum(Object.keys(CONTAINER_LABELS)).optional(),
  /** Only products made on this line. */
  lineId: objectIdSchema.optional(),
  plantId: objectIdSchema.optional(),
});

export const productSchema = z.object({
  id: objectIdSchema,
  plantId: objectIdSchema,
  type: z.enum(PRODUCT_TYPE_VALUES),
  name: z.string(),
  sku: z.string(),
  container: z.string(),
  material: z.string(),
  pricePaise: z.number().int(),
  description: z.string(),
  shelfLifeDays: z.number().int().nullable(),
  /** As stored: null = the type's default (packSizeOf). */
  packSize: z.number().int().nullable(),
  lineIds: z.array(objectIdSchema),
  fill: z.record(z.string(), z.union([z.string(), z.number()])),
  qcLimits: z.record(z.string(), z.union([z.number(), z.boolean()])),
  image: z
    .object({
      id: objectIdSchema,
      contentType: z.string(),
      size: z.number().int(),
      uploadedAt: isoDateSchema,
    })
    .nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

/** "500 ml", "12 pcs, 300 g", "1000 g" */
export function describeFill(product) {
  const f = product?.fill ?? {};
  switch (product?.type) {
    case 'liquid':
      return `${f.volumeMl} ml`;
    case 'solid':
      return `${f.unitsPerPack} pcs, ${f.targetWeightG} g`;
    case 'powder':
      return `${f.netWeightG} g`;
    default:
      return '—';
  }
}

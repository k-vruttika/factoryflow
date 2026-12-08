import mongoose from 'mongoose';
import { CONTAINERS, FILL_METHODS, PRODUCT_TYPE_VALUES } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

const imageSchema = new Schema(
  {
    id: { type: Schema.Types.ObjectId, required: true }, // GridFS file id (bucket productImages)
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    uploadedAt: { type: Date, required: true },
  },
  { _id: false },
);

/**
 * Product profiles (SYNOPSIS 8.3 module 14, 9.5). The base schema holds what every product has;
 * each type is a Mongoose discriminator (key `type`) that adds its own container, fill and QC
 * fields, so liquid, solid and powder products share one collection with different shapes.
 */
const productSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    sku: { type: String, required: true, uppercase: true, match: /^[A-Z0-9-]{2,24}$/ },
    material: { type: String, required: true, maxlength: 60 },
    pricePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'Price must be whole paise' },
    },
    description: { type: String, default: '', maxlength: 500 },
    shelfLifeDays: { type: Number, default: null, min: 1 },
    /** Good units per shipping case; null = the type's default (PACK_SIZE_DEFAULTS). */
    packSize: { type: Number, default: null, min: 1, max: 1000 },
    image: { type: imageSchema, default: null },
    /** The lines that make this product (Products, Inventory and Orders filter by line). */
    lineIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Line' }], default: [] },
  },
  { timestamps: true, discriminatorKey: 'type' },
);

productSchema.index({ plantId: 1, sku: 1 }, { unique: true });
productSchema.index({ plantId: 1, type: 1, name: 1 });
productSchema.index({ plantId: 1, lineIds: 1 });
productSchema.plugin(plantScoped);

export const Product = mongoose.models.Product ?? mongoose.model('Product', productSchema);

const positive = { type: Number, required: true, min: 0.000001 };
const flag = { type: Boolean, required: true };

/** The fill target must sit inside the QC limits. */
function withinLimits(min, target, max, message) {
  return function check() {
    const lo = this.qcLimits?.[min];
    const hi = this.qcLimits?.[max];
    const v = this.fill?.[target];
    if ([lo, hi, v].every(Number.isFinite) && !(lo <= v && v <= hi)) {
      this.invalidate(`qcLimits.${max}`, message);
    }
  };
}

function typeSchema(type, fill, qcLimits, check) {
  const schema = new Schema({
    container: { type: String, required: true, enum: CONTAINERS[type] },
    fill: {
      method: { type: String, default: FILL_METHODS[type], enum: [FILL_METHODS[type]] },
      ...fill,
    },
    qcLimits,
  });
  schema.pre('validate', check);
  return schema;
}

const SCHEMAS = {
  liquid: () =>
    typeSchema(
      'liquid',
      { volumeMl: positive },
      {
        fillMinMl: positive,
        fillMaxMl: positive,
        labelOffsetMaxMm: { type: Number, required: true, min: 0 },
        barcodeRequired: flag,
      },
      withinLimits('fillMinMl', 'volumeMl', 'fillMaxMl', 'Fill volume must be within QC limits'),
    ),
  solid: () =>
    typeSchema(
      'solid',
      { unitsPerPack: { type: Number, required: true, min: 1 }, targetWeightG: positive },
      { weightMinG: positive, weightMaxG: positive, checkBatchCode: flag, checkExpiry: flag },
      withinLimits(
        'weightMinG',
        'targetWeightG',
        'weightMaxG',
        'Target weight must be within QC limits',
      ),
    ),
  powder: () =>
    typeSchema(
      'powder',
      { netWeightG: positive },
      { weightMinG: positive, weightMaxG: positive, sealCheck: flag, printCheck: flag },
      withinLimits('weightMinG', 'netWeightG', 'weightMaxG', 'Net weight must be within QC limits'),
    ),
};

const discriminator = (type) =>
  Product.discriminators?.[type] ?? Product.discriminator(type, SCHEMAS[type](), type);

/** One model per type: PRODUCT_MODELS.liquid.create(...). Queries on Product see all types. */
export const PRODUCT_MODELS = Object.freeze(
  Object.fromEntries(PRODUCT_TYPE_VALUES.map((t) => [t, discriminator(t)])),
);

const plain = (value) =>
  value && typeof value.toObject === 'function' ? value.toObject() : { ...(value ?? {}) };

/** The editable fields of a product (for diffs and audit). */
export function productFields(p) {
  const { method: _method, ...fill } = plain(p.fill);
  return {
    type: p.type,
    name: p.name,
    sku: p.sku,
    container: p.container,
    material: p.material,
    pricePaise: p.pricePaise,
    description: p.description ?? '',
    shelfLifeDays: p.shelfLifeDays ?? null,
    packSize: p.packSize ?? null,
    lineIds: (p.lineIds ?? []).map(String),
    fill,
    qcLimits: plain(p.qcLimits),
  };
}

export function toProductDto(p) {
  const { fill, ...rest } = productFields(p);
  return {
    id: String(p._id),
    plantId: String(p.plantId),
    ...rest,
    fill: { method: FILL_METHODS[p.type], ...fill },
    image: p.image
      ? {
          id: String(p.image.id),
          contentType: p.image.contentType,
          size: p.image.size,
          uploadedAt: new Date(p.image.uploadedAt).toISOString(),
        }
      : null,
    createdAt: new Date(p.createdAt).toISOString(),
    updatedAt: new Date(p.updatedAt).toISOString(),
  };
}

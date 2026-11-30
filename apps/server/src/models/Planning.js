import mongoose from 'mongoose';
import {
  ORDER_PRIORITIES,
  ORDER_STATUS_VALUES,
  PRODUCT_TYPE_VALUES,
  RESERVATION_STATUS_VALUES,
} from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;
const iso = (d) => (d ? new Date(d).toISOString() : null);
const userRef = (u) => (u && u._id ? { id: String(u._id), name: u.name } : null);

/**
 * A production order (module 10, SYNOPSIS 10.1): product, quantity, due date. `code` is
 * PO-YYYY-NNNN per plant, text-indexed for search. `reservation` tracks its packaging (module 11).
 */
const reservationLineSchema = new Schema(
  { itemId: { type: Schema.Types.ObjectId, ref: 'InventoryItem' }, quantity: Number },
  { _id: false },
);

const productionOrderSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    code: { type: String, required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productName: { type: String, required: true },
    productSku: { type: String, required: true },
    productType: { type: String, enum: PRODUCT_TYPE_VALUES, required: true },
    quantity: { type: Number, required: true, min: 1 },
    dueDate: { type: Date, required: true },
    priority: { type: String, enum: ORDER_PRIORITIES, default: 'normal' },
    notes: { type: String, default: '' },
    status: { type: String, enum: ORDER_STATUS_VALUES, default: 'draft' },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', default: null },
    reservation: {
      status: { type: String, enum: RESERVATION_STATUS_VALUES, default: 'none' },
      at: { type: Date, default: null },
      lines: { type: [reservationLineSchema], default: [] },
    },
    version: { type: Number, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
productionOrderSchema.index({ plantId: 1, code: 1 }, { unique: true });
productionOrderSchema.index({ code: 'text' }); // SYNOPSIS 10.1: text index on order code
productionOrderSchema.index({ plantId: 1, status: 1, dueDate: 1 });
productionOrderSchema.index({ lineId: 1, status: 1 });
productionOrderSchema.plugin(plantScoped);

export const ProductionOrder =
  mongoose.models.ProductionOrder ?? mongoose.model('ProductionOrder', productionOrderSchema);

export function toOrderDto(o) {
  return {
    id: String(o._id),
    plantId: String(o.plantId),
    code: o.code,
    product: {
      id: String(o.productId),
      name: o.productName,
      sku: o.productSku,
      type: o.productType,
    },
    quantity: o.quantity,
    dueDate: iso(o.dueDate),
    priority: o.priority,
    notes: o.notes ?? '',
    status: o.status,
    lineId: o.lineId ? String(o.lineId) : null,
    reservation: {
      status: o.reservation?.status ?? 'none',
      at: iso(o.reservation?.at),
      lines: (o.reservation?.lines ?? []).map((l) => ({
        itemId: String(l.itemId),
        quantity: l.quantity,
      })),
    },
    version: o.version,
    createdBy: userRef(o.createdBy),
    completedAt: iso(o.completedAt),
    createdAt: iso(o.createdAt),
    updatedAt: iso(o.updatedAt),
  };
}

/**
 * A batch of an order on a line (SYNOPSIS 10.1). One batch per scheduled order for now; the
 * order of batches lives in the line's schedule. Start and end are computed from the sequence.
 */
const batchSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'ProductionOrder', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    code: { type: String, required: true }, // FF-2026-001-style: order code + /1
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productName: { type: String, required: true },
    productType: { type: String, enum: PRODUCT_TYPE_VALUES, required: true },
    quantity: { type: Number, required: true, min: 1 },
    dueDate: { type: Date, required: true },
    sequence: { type: Number, required: true },
    start: { type: Date, default: null },
    end: { type: Date, default: null },
    changeoverMin: { type: Number, default: 0 },
    status: { type: String, enum: ['planned', 'done', 'cancelled'], default: 'planned' },
    /** QC summary (module 15), kept in step with qcInspections inside the same transaction. */
    qc: {
      inspected: { type: Number, default: 0 },
      passed: { type: Number, default: 0 },
      reworked: { type: Number, default: 0 },
      scrapped: { type: Number, default: 0 },
      scrapCostPaise: { type: Number, default: 0 },
      /** Reject rate above the limit: the batch is held until a manager releases it. */
      hold: { type: Boolean, default: false },
      holdAt: { type: Date, default: null },
      holdRate: { type: Number, default: null },
    },
  },
  { timestamps: true },
);
batchSchema.index({ lineId: 1, status: 1, sequence: 1 });
batchSchema.index({ orderId: 1 });
batchSchema.plugin(plantScoped);

export const Batch = mongoose.models.Batch ?? mongoose.model('Batch', batchSchema);

export function toBatchDto(b) {
  return {
    id: String(b._id),
    orderId: String(b.orderId),
    lineId: String(b.lineId),
    code: b.code,
    productId: String(b.productId),
    productName: b.productName,
    productType: b.productType,
    quantity: b.quantity,
    dueDate: iso(b.dueDate),
    sequence: b.sequence,
    start: iso(b.start),
    end: iso(b.end),
    changeoverMin: b.changeoverMin ?? 0,
    late: Boolean(b.end && b.dueDate && new Date(b.end) > new Date(b.dueDate)),
    status: b.status,
    qc: {
      inspected: b.qc?.inspected ?? 0,
      passed: b.qc?.passed ?? 0,
      reworked: b.qc?.reworked ?? 0,
      scrapped: b.qc?.scrapped ?? 0,
      scrapCostPaise: b.qc?.scrapCostPaise ?? 0,
      hold: Boolean(b.qc?.hold),
      holdAt: iso(b.qc?.holdAt),
      holdRate: b.qc?.holdRate ?? null,
    },
  };
}

/**
 * The production schedule of a line: when it starts and its version. Every change to the
 * sequence goes through the version (stale → 409), like layouts and scenarios.
 */
const scheduleSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    startAt: { type: Date, required: true },
    version: { type: Number, default: 1 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
scheduleSchema.index({ lineId: 1 }, { unique: true });
scheduleSchema.plugin(plantScoped);

export const Schedule = mongoose.models.Schedule ?? mongoose.model('Schedule', scheduleSchema);

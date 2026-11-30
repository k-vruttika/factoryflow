import mongoose from 'mongoose';
import { PRODUCT_TYPE_VALUES, QC_RESULT_VALUES } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;
const iso = (d) => (d ? new Date(d).toISOString() : null);

/**
 * One unit inspected at the QC station (module 15, SYNOPSIS 10.1). `clientId` is made on the
 * device, unique per plant, so an offline queue synced twice stores each inspection once.
 * `attempt` 1 is the first inspection of the unit; a rework comes back as attempt 2.
 */
const qcInspectionSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    clientId: { type: String, required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    batchCode: { type: String, required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'ProductionOrder', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productType: { type: String, enum: PRODUCT_TYPE_VALUES, required: true },
    unitId: { type: String, required: true },
    attempt: { type: Number, required: true, min: 1 },
    checks: { type: Schema.Types.Mixed, required: true },
    failed: { type: [String], default: [] },
    result: { type: String, enum: QC_RESULT_VALUES, required: true },
    /** Value lost when the unit is scrapped (sale price, paise). */
    costPaise: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: '' },
    inspectedAt: { type: Date, required: true },
    inspectorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    source: { type: String, enum: ['online', 'sync'], default: 'online' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
qcInspectionSchema.index({ plantId: 1, clientId: 1 }, { unique: true });
qcInspectionSchema.index({ batchId: 1, inspectedAt: -1 });
qcInspectionSchema.index({ batchId: 1, unitId: 1, attempt: 1 }, { unique: true });
qcInspectionSchema.index({ plantId: 1, inspectedAt: -1 });
qcInspectionSchema.plugin(plantScoped);

export const QcInspection =
  mongoose.models.QcInspection ?? mongoose.model('QcInspection', qcInspectionSchema);

/** Populated ({ _id, name }) or a bare id. */
const inspectorOf = (u) => {
  if (!u) return null;
  if (u.name !== undefined) return { id: String(u._id), name: u.name };
  return { id: String(u), name: null };
};

export function toInspectionDto(i) {
  return {
    id: String(i._id),
    clientId: i.clientId,
    batchId: String(i.batchId),
    batchCode: i.batchCode,
    orderId: String(i.orderId),
    lineId: String(i.lineId),
    productId: String(i.productId),
    productType: i.productType,
    unitId: i.unitId,
    attempt: i.attempt,
    checks: i.checks,
    failed: i.failed ?? [],
    result: i.result,
    costPaise: i.costPaise ?? 0,
    notes: i.notes ?? '',
    inspectedAt: iso(i.inspectedAt),
    inspector: inspectorOf(i.inspectorId),
    source: i.source,
    createdAt: iso(i.createdAt),
  };
}

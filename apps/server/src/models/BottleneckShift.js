import mongoose from 'mongoose';
import { CAUSE_VALUES, SOURCE_MODELS } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

const machineRefSchema = new Schema(
  { id: { type: String, required: true }, code: String, name: String },
  { _id: false },
);

/**
 * One bottleneck shift of a run's stored replication (module 06, SYNOPSIS 9.2 and 10.1): the
 * bottleneck moved from one machine to another at `sec` seconds into the shift, for `cause`.
 *
 * `source` is a polymorphic reference (refPath) to the record behind the shift, so
 * `populate('source.id')` loads it from the right collection: the machine that broke down or
 * sent the rejects, or the product of the batch changed over to. Batches (module 10), QC
 * inspections (module 15) and work orders (module 16) join SOURCE_MODELS when they exist.
 */
const bottleneckShiftSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    runId: { type: Schema.Types.ObjectId, ref: 'SimulationRun', required: true },
    scenarioId: { type: Schema.Types.ObjectId, ref: 'Scenario', required: true },
    scenarioName: { type: String, required: true },
    seq: { type: Number, required: true, min: 1 },
    sec: { type: Number, required: true, min: 0 },
    from: { type: machineRefSchema, required: true },
    to: { type: machineRefSchema, required: true },
    cause: { type: String, enum: CAUSE_VALUES, required: true },
    /** Share of the new bottleneck's active time taken by the cause. */
    causeShare: { type: Number, required: true, min: 0, max: 1 },
    causes: { type: Schema.Types.Mixed, required: true },
    /** How long the new bottleneck held. */
    durationSec: { type: Number, required: true, min: 0 },
    /** Shifting phase: overlap of the two machines' active periods. */
    overlapSec: { type: Number, default: 0 },
    evidence: { type: Schema.Types.Mixed, default: null },
    source: {
      model: { type: String, enum: [...SOURCE_MODELS, null], default: null },
      id: { type: Schema.Types.ObjectId, refPath: 'source.model', default: null },
      label: { type: String, default: null },
    },
    summary: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

bottleneckShiftSchema.index({ runId: 1, sec: 1 });
bottleneckShiftSchema.index({ plantId: 1, createdAt: -1 });
bottleneckShiftSchema.index({ lineId: 1, createdAt: -1 });
bottleneckShiftSchema.index({ plantId: 1, cause: 1, createdAt: -1 });
bottleneckShiftSchema.plugin(plantScoped);

export const BottleneckShift =
  mongoose.models.BottleneckShift ?? mongoose.model('BottleneckShift', bottleneckShiftSchema);

/** Populated source document → short API shape. */
function sourceDto(source) {
  if (!source?.model) return null;
  const doc = source.id && typeof source.id === 'object' && '_id' in source.id ? source.id : null;
  const id = doc ? String(doc._id) : source.id ? String(source.id) : null;
  return {
    model: source.model,
    id,
    label: source.label,
    ...(doc && {
      record:
        source.model === 'Machine'
          ? { code: doc.code, name: doc.name, type: doc.type, lineId: String(doc.lineId) }
          : source.model === 'WorkOrder'
            ? {
                code: doc.code,
                title: doc.title,
                status: doc.status,
                kind: doc.kind,
                machineCode: doc.machineCode,
                lineId: String(doc.lineId),
              }
            : source.model === 'QcInspection'
              ? {
                  batchId: String(doc.batchId),
                  batchCode: doc.batchCode,
                  unitId: doc.unitId,
                  failed: doc.failed,
                  result: doc.result,
                  inspectedAt: doc.inspectedAt,
                  lineId: String(doc.lineId),
                }
              : source.model === 'Batch'
                ? {
                    code: doc.code,
                    productName: doc.productName,
                    quantity: doc.quantity,
                    orderId: String(doc.orderId),
                    lineId: String(doc.lineId),
                    status: doc.status,
                  }
                : { name: doc.name, type: doc.type, sku: doc.sku ?? null },
    }),
    exists: doc ? true : source.id ? null : false,
  };
}

export function toShiftDto(s) {
  return {
    id: String(s._id),
    plantId: String(s.plantId),
    lineId: String(s.lineId),
    runId: String(s.runId),
    scenarioId: String(s.scenarioId),
    scenarioName: s.scenarioName,
    seq: s.seq,
    t: s.sec,
    from: s.from,
    to: s.to,
    cause: s.cause,
    causeShare: s.causeShare,
    causes: s.causes,
    durationSec: s.durationSec,
    overlapSec: s.overlapSec ?? 0,
    evidence: s.evidence ?? null,
    source: sourceDto(s.source),
    summary: s.summary,
    createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : null,
  };
}

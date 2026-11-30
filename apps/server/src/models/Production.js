import mongoose from 'mongoose';
import {
  DOWNTIME_REASONS,
  REJECT_REASONS,
  REPORT_FORMATS,
  REPORT_TYPES,
  shiftOee,
} from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;
const iso = (d) => (d ? new Date(d).toISOString() : null);

const downtimeSchema = new Schema(
  {
    reason: { type: String, enum: DOWNTIME_REASONS, required: true },
    minutes: { type: Number, required: true, min: 1 },
    note: { type: String, default: '' },
    workOrderId: { type: Schema.Types.ObjectId, ref: 'WorkOrder', default: null },
  },
  { _id: false },
);

const rejectSchema = new Schema(
  {
    reason: { type: String, enum: REJECT_REASONS, required: true },
    count: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

/**
 * What one line made in one shift (module 12, the source of OEE). `date` is midnight UTC of the
 * plant-local day the shift started (`day`), so date windows and rolling windows work on it.
 * Run time, ideal count and the OEE parts are derived on save, so aggregation pipelines can
 * sum them and $bucket the OEE.
 */
const productionLogSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    lineName: { type: String, required: true },
    day: { type: String, required: true },
    date: { type: Date, required: true },
    shift: { type: String, required: true },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
    productName: { type: String, default: null },
    plannedMin: { type: Number, required: true, min: 1 },
    idealRatePerMin: { type: Number, required: true, min: 0 },
    downtime: { type: [downtimeSchema], default: [] },
    downtimeMin: { type: Number, default: 0, min: 0 },
    runMin: { type: Number, default: 0, min: 0 },
    idealCount: { type: Number, default: 0, min: 0 },
    totalCount: { type: Number, required: true, min: 0 },
    goodCount: { type: Number, required: true, min: 0 },
    rejects: { type: [rejectSchema], default: [] },
    availability: { type: Number, default: 0 },
    performance: { type: Number, default: 0 },
    quality: { type: Number, default: 0 },
    oee: { type: Number, default: 0 },
    notes: { type: String, default: '' },
    source: { type: String, enum: ['manual', 'seed'], default: 'manual' },
    version: { type: Number, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

productionLogSchema.pre('validate', function derive() {
  this.downtimeMin = (this.downtime ?? []).reduce((a, d) => a + d.minutes, 0);
  const r = shiftOee(this);
  Object.assign(this, {
    runMin: r.runMin,
    idealCount: r.idealCount,
    availability: r.availability,
    performance: r.performance,
    quality: r.quality,
    oee: r.oee,
  });
});

productionLogSchema.index({ lineId: 1, day: 1, shift: 1 }, { unique: true });
productionLogSchema.index({ plantId: 1, date: -1 });
productionLogSchema.index({ plantId: 1, lineId: 1, date: -1 });
productionLogSchema.plugin(plantScoped);

export const ProductionLog =
  mongoose.models.ProductionLog ?? mongoose.model('ProductionLog', productionLogSchema);

export const toProductionLogDto = (l) => ({
  id: String(l._id),
  plantId: String(l.plantId),
  lineId: String(l.lineId),
  lineName: l.lineName,
  day: l.day,
  shift: l.shift,
  start: iso(l.start),
  end: iso(l.end),
  productId: l.productId ? String(l.productId) : null,
  productName: l.productName ?? null,
  plannedMin: l.plannedMin,
  idealRatePerMin: l.idealRatePerMin,
  downtime: (l.downtime ?? []).map((d) => ({
    reason: d.reason,
    minutes: d.minutes,
    note: d.note ?? '',
    workOrderId: d.workOrderId ? String(d.workOrderId) : null,
  })),
  downtimeMin: l.downtimeMin,
  runMin: l.runMin,
  idealCount: l.idealCount,
  totalCount: l.totalCount,
  goodCount: l.goodCount,
  rejects: (l.rejects ?? []).map((r) => ({ reason: r.reason, count: r.count })),
  availability: l.availability,
  performance: l.performance,
  quality: l.quality,
  oee: l.oee,
  notes: l.notes ?? '',
  source: l.source,
  version: l.version,
  createdAt: iso(l.createdAt),
  updatedAt: iso(l.updatedAt),
});

/**
 * A generated report (module 18, SYNOPSIS 10.1). The file itself is in GridFS (bucket
 * `reports`); this document says what it covers and who asked for it.
 */
const reportSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    type: { type: String, enum: REPORT_TYPES, required: true },
    format: { type: String, enum: REPORT_FORMATS, required: true },
    title: { type: String, required: true },
    from: { type: String, required: true },
    to: { type: String, required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', default: null },
    lineName: { type: String, default: null },
    fileId: { type: Schema.Types.ObjectId, required: true },
    fileName: { type: String, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    source: { type: String, enum: ['manual', 'schedule'], default: 'manual' },
    emailedTo: { type: [String], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

reportSchema.index({ plantId: 1, createdAt: -1 });
reportSchema.plugin(plantScoped);

export const Report = mongoose.models.Report ?? mongoose.model('Report', reportSchema);

export const toReportDto = (r) => ({
  id: String(r._id),
  plantId: String(r.plantId),
  type: r.type,
  format: r.format,
  title: r.title,
  from: r.from,
  to: r.to,
  lineId: r.lineId ? String(r.lineId) : null,
  lineName: r.lineName ?? null,
  fileName: r.fileName,
  contentType: r.contentType,
  size: r.size,
  source: r.source,
  emailedTo: r.emailedTo ?? [],
  createdBy:
    r.createdBy && r.createdBy.name !== undefined
      ? { id: String(r.createdBy._id), name: r.createdBy.name }
      : null,
  createdAt: iso(r.createdAt),
});

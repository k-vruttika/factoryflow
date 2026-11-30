import mongoose from 'mongoose';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

/**
 * A trained bottleneck prediction model of one line (module 07). The network itself is a JSON
 * file in the GridFS bucket "models" (`fileId`); this document keeps what it was trained on and
 * how it scored on hold-out runs against the no-prediction baseline.
 */
const predictionModelSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    version: { type: Number, required: true },
    stations: { type: [{ id: String, code: String, name: String, _id: false }], required: true },
    horizonMin: { type: Number, required: true },
    windowMin: { type: Number, required: true },
    inputSize: { type: Number, required: true },
    runs: { train: Number, test: Number },
    samples: { train: Number, test: Number },
    metrics: { type: Schema.Types.Mixed, required: true },
    fileId: { type: Schema.Types.ObjectId, required: true },
    trainedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    trainedAt: { type: Date, required: true },
    durationMs: { type: Number, default: null },
  },
  { timestamps: true },
);
predictionModelSchema.index({ lineId: 1, trainedAt: -1 });
predictionModelSchema.plugin(plantScoped);
export const PredictionModel =
  mongoose.models.PredictionModel ?? mongoose.model('PredictionModel', predictionModelSchema);

/** One run's predictions (SYNOPSIS 10.1 predictions): the per-minute timeline and the alerts. */
const predictionSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    runId: { type: Schema.Types.ObjectId, ref: 'SimulationRun', required: true },
    modelId: { type: Schema.Types.ObjectId, ref: 'PredictionModel', required: true },
    horizonMin: { type: Number, required: true },
    timeline: { type: Schema.Types.Mixed, required: true },
    alerts: { type: Schema.Types.Mixed, required: true },
    shifts: { type: Schema.Types.Mixed, required: true },
    summary: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);
predictionSchema.index({ runId: 1, modelId: 1 }, { unique: true });
predictionSchema.plugin(plantScoped);
export const Prediction =
  mongoose.models.Prediction ?? mongoose.model('Prediction', predictionSchema);

const iso = (d) => (d ? new Date(d).toISOString() : null);

export const toModelDto = (m) => ({
  id: String(m._id),
  lineId: String(m.lineId),
  version: m.version,
  stations: m.stations.map((s) => ({ id: s.id, code: s.code, name: s.name })),
  horizonMin: m.horizonMin,
  windowMin: m.windowMin,
  runs: m.runs,
  samples: m.samples,
  metrics: m.metrics,
  trainedAt: iso(m.trainedAt),
  durationMs: m.durationMs ?? null,
});

/** Machine indexes become { id, code, name } of the model's stations. */
export const toPredictionDto = (p, stations) => {
  const st = (i) => stations[i] ?? { id: null, code: '?', name: '?' };
  return {
    runId: String(p.runId),
    modelId: String(p.modelId),
    horizonMin: p.horizonMin,
    timeline: p.timeline,
    alerts: p.alerts.map((a) => ({ ...a, machine: st(a.machine) })),
    shifts: p.shifts.map((s) => ({ ...s, machine: st(s.machine) })),
    summary: p.summary,
  };
};

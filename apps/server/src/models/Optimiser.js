import mongoose from 'mongoose';
import { OPTIMISER_STATUS_VALUES } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;
const iso = (d) => (d ? new Date(d).toISOString() : null);

const changeSchema = new Schema(
  {
    machineId: { type: String, required: true },
    machineCode: { type: String, default: '' },
    machineName: { type: String, default: '' },
    field: { type: String, enum: ['speed', 'bufferCapacity'], required: true },
    from: { type: Number, required: true },
    to: { type: Number, required: true },
  },
  { _id: false },
);

/**
 * A cost-aware optimisation of a scenario (module 08). The genetic algorithm runs in a worker
 * thread; each generation is appended to `history` and sent live (optimiser:progress). Money
 * is in paise per hour.
 */
const optimiserJobSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    scenarioId: { type: Schema.Types.ObjectId, ref: 'Scenario', required: true },
    scenarioName: { type: String, required: true },
    status: { type: String, enum: OPTIMISER_STATUS_VALUES, default: 'queued' },
    settings: {
      population: Number,
      generations: Number,
      replications: Number,
      shiftMinutes: Number,
      maxSpeedUpPct: Number,
      maxBuffer: Number,
      seed: Number,
      machineIds: [String],
    },
    costs: {
      unitPricePaise: Number,
      scrapCostPaise: Number,
      speedCostPaise: Number,
      bufferCostPaise: Number,
    },
    /** The scenario config the search started from (exactly what was optimised). */
    config: { type: Schema.Types.Mixed, required: true },
    bounds: { type: Schema.Types.Mixed, required: true },
    progress: {
      generation: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
      evaluations: { type: Number, default: 0 },
    },
    history: {
      type: [
        new Schema(
          {
            generation: Number,
            best: Number,
            generationBest: Number,
            mean: Number,
            worst: Number,
            bestThroughput: Number,
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    result: { type: Schema.Types.Mixed, default: null },
    changes: { type: [changeSchema], default: [] },
    error: { type: String, default: null },
    appliedScenarioId: { type: Schema.Types.ObjectId, ref: 'Scenario', default: null },
    appliedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    appliedAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

optimiserJobSchema.index({ plantId: 1, createdAt: -1 });
optimiserJobSchema.index({ status: 1, createdAt: 1 });
optimiserJobSchema.plugin(plantScoped);

export const OptimiserJob =
  mongoose.models.OptimiserJob ?? mongoose.model('OptimiserJob', optimiserJobSchema);

const userRef = (u) =>
  u && u.name !== undefined
    ? { id: String(u._id), name: u.name }
    : u
      ? { id: String(u), name: null }
      : null;

export const toOptimiserJobDto = (j) => ({
  id: String(j._id),
  plantId: String(j.plantId),
  lineId: String(j.lineId),
  scenarioId: String(j.scenarioId),
  scenarioName: j.scenarioName,
  status: j.status,
  settings: j.settings,
  costs: j.costs,
  machines: (j.config?.stations ?? []).map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    speed: s.speed,
    bufferCapacity: s.bufferCapacity,
    optimised: (j.settings?.machineIds ?? []).includes(s.id),
  })),
  progress: j.progress,
  history: j.history ?? [],
  result: j.result ?? null,
  changes: j.changes ?? [],
  error: j.error ?? null,
  appliedScenarioId: j.appliedScenarioId ? String(j.appliedScenarioId) : null,
  appliedBy: userRef(j.appliedBy),
  appliedAt: iso(j.appliedAt),
  startedAt: iso(j.startedAt),
  finishedAt: iso(j.finishedAt),
  createdBy: userRef(j.createdBy),
  createdAt: iso(j.createdAt),
  updatedAt: iso(j.updatedAt),
});

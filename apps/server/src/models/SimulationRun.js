import mongoose from 'mongoose';
import { RUN_STATUS_VALUES } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

/**
 * One simulation run (module 04, SYNOPSIS 10.1): N seeded replications of a scenario. The
 * scenario's config is copied onto the run, so results stay explainable after the scenario
 * changes. `attempt` counts queue attempts (retry adds one); the Agenda job of an attempt has
 * the unique key `jobKey`, so an attempt is never queued twice.
 */
const simulationRunSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    scenarioId: { type: Schema.Types.ObjectId, ref: 'Scenario', required: true },
    scenarioName: { type: String, required: true },
    scenarioVersion: { type: Number, required: true },
    config: { type: Schema.Types.Mixed, required: true },
    seed: { type: Number, required: true, min: 0 },
    replications: { type: Number, required: true, min: 1 },
    shiftMinutes: { type: Number, required: true, min: 1 },
    status: { type: String, enum: RUN_STATUS_VALUES, required: true, default: 'queued' },
    progress: {
      completed: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    kpis: { type: Schema.Types.Mixed, default: null },
    ci: { type: Schema.Types.Mixed, default: null },
    machines: { type: Schema.Types.Mixed, default: null },
    perReplication: { type: Schema.Types.Mixed, default: null },
    /** Bottleneck detection (module 06): replication 0's intervals, shares over replications. */
    bottleneck: { type: Schema.Types.Mixed, default: null },
    /** verification: the re-simulation of an AI fix (module 09); not a scenario run. */
    purpose: { type: String, enum: ['scenario', 'verification'], default: 'scenario' },
    suggestionId: { type: Schema.Types.ObjectId, ref: 'AiSuggestion', default: null },
    attempt: { type: Number, required: true, default: 1 },
    jobKey: { type: String, required: true },
    idempotencyKey: { type: String, default: undefined },
    error: { type: String, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    queuedAt: { type: Date, required: true, default: () => new Date() },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: null },
  },
  { timestamps: true, minimize: false },
);

simulationRunSchema.index({ plantId: 1, status: 1 }); // SYNOPSIS 10.2: job dashboard
simulationRunSchema.index({ plantId: 1, createdAt: -1 });
simulationRunSchema.index({ scenarioId: 1, createdAt: -1 });
simulationRunSchema.index({ jobKey: 1 }, { unique: true });
simulationRunSchema.index(
  { plantId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
simulationRunSchema.plugin(plantScoped);

export const SimulationRun =
  mongoose.models.SimulationRun ?? mongoose.model('SimulationRun', simulationRunSchema);

export const jobKeyOf = (runId, attempt) => `sim:${runId}:${attempt}`;

const iso = (d) => (d ? new Date(d).toISOString() : null);
const userRef = (u) => (u && u._id ? { id: String(u._id), name: u.name } : null);

/** API shape. `summary` leaves out the config, per-machine and per-replication results. */
export function toRunDto(r, { summary = false } = {}) {
  const dto = {
    id: String(r._id),
    plantId: String(r.plantId),
    lineId: String(r.lineId),
    scenarioId: String(r.scenarioId),
    scenarioName: r.scenarioName,
    scenarioVersion: r.scenarioVersion,
    seed: r.seed,
    replications: r.replications,
    shiftMinutes: r.shiftMinutes,
    status: r.status,
    progress: { completed: r.progress?.completed ?? 0, total: r.progress?.total ?? r.replications },
    kpis: r.kpis ?? null,
    ci: r.ci ?? null,
    purpose: r.purpose ?? 'scenario',
    suggestionId: r.suggestionId ? String(r.suggestionId) : null,
    attempt: r.attempt,
    error: r.error ?? null,
    createdBy: userRef(r.createdBy),
    queuedAt: iso(r.queuedAt),
    startedAt: iso(r.startedAt),
    finishedAt: iso(r.finishedAt),
    durationMs: r.durationMs ?? null,
    bottleneckId: r.bottleneck?.primaryId ?? null,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  };
  if (summary) return dto;
  return {
    ...dto,
    machines: r.machines ?? null,
    perReplication: r.perReplication ?? null,
    bottleneck: r.bottleneck ?? null,
    config: r.config,
  };
}

import mongoose from 'mongoose';
import { scenarioConfigSchema } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

const historySchema = new Schema(
  {
    version: { type: Number, required: true },
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    action: { type: String, enum: ['create', 'update', 'clone'], required: true },
    changes: { type: [String], default: [] },
  },
  { _id: false },
);

export const SCENARIO_HISTORY_LIMIT = 50;

/**
 * A what-if scenario (module 05, SYNOPSIS 10.1): a snapshot of a line's configuration that can
 * be edited without touching the line. `version` gives optimistic concurrency (a stale save is
 * a 409). `parentId` links a clone to the scenario it came from, so scenarios form a version
 * tree. `history` keeps the last edits with a readable list of what changed.
 */
const scenarioSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 },
    config: {
      type: Schema.Types.Mixed,
      required: true,
      validate: {
        validator: (v) => scenarioConfigSchema.safeParse(v).success,
        message: 'Invalid scenario config',
      },
    },
    version: { type: Number, required: true, default: 1, min: 1 },
    parentId: { type: Schema.Types.ObjectId, ref: 'Scenario', default: null },
    history: { type: [historySchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, minimize: false },
);

scenarioSchema.index(
  { plantId: 1, lineId: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } },
);
scenarioSchema.index({ plantId: 1, updatedAt: -1 });
scenarioSchema.index({ parentId: 1 });
scenarioSchema.plugin(plantScoped);

export const Scenario = mongoose.models.Scenario ?? mongoose.model('Scenario', scenarioSchema);

const iso = (d) => new Date(d).toISOString();
const userRef = (u) => (u && u._id ? { id: String(u._id), name: u.name } : null);
const idOrNull = (v) => (v ? String(v._id ?? v) : null);

/** API shape. Populate createdBy, updatedBy and history.by with the user's name. */
export function toScenarioDto(s) {
  return {
    id: String(s._id),
    plantId: String(s.plantId),
    lineId: String(s.lineId),
    name: s.name,
    description: s.description ?? '',
    version: s.version,
    parentId: idOrNull(s.parentId),
    config: s.config,
    history: (s.history ?? []).map((h) => ({
      version: h.version,
      at: iso(h.at),
      by: userRef(h.by),
      action: h.action,
      changes: h.changes ?? [],
    })),
    createdBy: userRef(s.createdBy),
    updatedBy: userRef(s.updatedBy),
    createdAt: iso(s.createdAt),
    updatedAt: iso(s.updatedAt),
  };
}

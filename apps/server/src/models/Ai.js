import mongoose from 'mongoose';
import {
  AI_PROVIDERS,
  CAUSE_VALUES,
  FIX_FIELD_VALUES,
  SUGGESTION_STATUS_VALUES,
} from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

const changeSchema = new Schema(
  {
    machineId: { type: String, required: true },
    machineCode: { type: String, required: true },
    machineName: { type: String, required: true },
    field: { type: String, enum: FIX_FIELD_VALUES, required: true },
    from: { type: Number, required: true },
    to: { type: Number, required: true },
  },
  { _id: false },
);

/**
 * An AI fix for a run's bottleneck cause (module 09, SYNOPSIS 10.1 aiSuggestions). It is a
 * configuration change; `verifyRunId` is its re-simulation (same seed and replications), and
 * `gain` is filled only from that run: verified when the 95% interval of the throughput gain
 * is above zero, otherwise rejected and kept.
 */
const aiSuggestionSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    runId: { type: Schema.Types.ObjectId, ref: 'SimulationRun', required: true },
    scenarioId: { type: Schema.Types.ObjectId, ref: 'Scenario', required: true },
    shiftId: { type: Schema.Types.ObjectId, ref: 'BottleneckShift', default: null },
    cause: { type: String, enum: CAUSE_VALUES, required: true },
    target: {
      id: { type: String, required: true },
      code: { type: String, required: true },
      name: { type: String, required: true },
    },
    title: { type: String, required: true, maxlength: 100 },
    rationale: { type: String, required: true, maxlength: 600 },
    changes: { type: [changeSchema], required: true },
    provider: { type: String, enum: AI_PROVIDERS, required: true },
    status: { type: String, enum: SUGGESTION_STATUS_VALUES, required: true, default: 'proposed' },
    verifyRunId: { type: Schema.Types.ObjectId, ref: 'SimulationRun', default: null },
    gain: { type: Schema.Types.Mixed, default: null },
    kpis: { type: Schema.Types.Mixed, default: null },
    reason: { type: String, default: null },
    appliedScenarioId: { type: Schema.Types.ObjectId, ref: 'Scenario', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    appliedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    verifiedAt: { type: Date, default: null },
    appliedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);
aiSuggestionSchema.index({ runId: 1, createdAt: -1 });
aiSuggestionSchema.index({ plantId: 1, status: 1, createdAt: -1 });
aiSuggestionSchema.index({ verifyRunId: 1 }, { sparse: true });
aiSuggestionSchema.plugin(plantScoped);

export const AiSuggestion =
  mongoose.models.AiSuggestion ?? mongoose.model('AiSuggestion', aiSuggestionSchema);

const messageSchema = new Schema({
  role: { type: String, enum: ['user', 'assistant'], required: true },
  content: { type: String, required: true },
  provider: { type: String, enum: [...AI_PROVIDERS, null], default: null },
  at: { type: Date, required: true },
});

/** One user's conversation about one run (the chat beside the run). */
const aiConversationSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    runId: { type: Schema.Types.ObjectId, ref: 'SimulationRun', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    messages: { type: [messageSchema], default: [] },
  },
  { timestamps: true },
);
aiConversationSchema.index({ userId: 1, runId: 1 }, { unique: true });
aiConversationSchema.plugin(plantScoped);

export const AiConversation =
  mongoose.models.AiConversation ?? mongoose.model('AiConversation', aiConversationSchema);

const iso = (d) => (d ? new Date(d).toISOString() : null);
const userRef = (u) => (u && u._id ? { id: String(u._id), name: u.name } : null);
const idOrNull = (v) => (v ? String(v._id ?? v) : null);

export function toSuggestionDto(s) {
  return {
    id: String(s._id),
    plantId: String(s.plantId),
    lineId: String(s.lineId),
    runId: String(s.runId),
    scenarioId: String(s.scenarioId),
    shiftId: idOrNull(s.shiftId),
    cause: s.cause,
    target: { id: s.target.id, code: s.target.code, name: s.target.name },
    title: s.title,
    rationale: s.rationale,
    changes: s.changes.map((c) => ({
      machineId: c.machineId,
      machineCode: c.machineCode,
      machineName: c.machineName,
      field: c.field,
      from: c.from,
      to: c.to,
    })),
    provider: s.provider,
    status: s.status,
    verifyRunId: idOrNull(s.verifyRunId),
    gain: s.gain ?? null,
    kpis: s.kpis ?? null,
    reason: s.reason ?? null,
    appliedScenarioId: idOrNull(s.appliedScenarioId),
    createdBy: userRef(s.createdBy),
    appliedBy: userRef(s.appliedBy),
    verifiedAt: iso(s.verifiedAt),
    appliedAt: iso(s.appliedAt),
    createdAt: iso(s.createdAt),
    updatedAt: iso(s.updatedAt),
  };
}

export const toMessageDto = (m) => ({
  id: String(m._id),
  role: m.role,
  content: m.content,
  provider: m.provider ?? null,
  at: iso(m.at),
});

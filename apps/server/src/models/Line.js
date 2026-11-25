import mongoose from 'mongoose';
import { NODE_KINDS, orderFlow } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

const nodeSchema = new Schema(
  {
    // Same value as the machine's _id (kind machine) or the buffer's id (kind buffer).
    id: { type: String, required: true },
    kind: { type: String, enum: NODE_KINDS, required: true },
    x: { type: Number, required: true, min: 0 },
    y: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);
const edgeSchema = new Schema(
  {
    id: { type: String, required: true },
    from: { type: String, required: true },
    to: { type: String, required: true },
  },
  { _id: false },
);
const bufferSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true, maxlength: 60 },
    capacity: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

/**
 * A production line (SYNOPSIS 10.1). The layout is a graph of machine and buffer nodes; machines
 * live in their own collection (node.id === machine._id). `version` gives optimistic
 * concurrency: every change increments it, and a save from an older version is a 409.
 */
const lineSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 },
    layout: {
      nodes: { type: [nodeSchema], default: [] },
      edges: { type: [edgeSchema], default: [] },
    },
    buffers: { type: [bufferSchema], default: [] },
    version: { type: Number, required: true, default: 1, min: 1 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

lineSchema.index(
  { plantId: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } },
);
lineSchema.index({ plantId: 1, updatedAt: -1 });
lineSchema.plugin(plantScoped);

export const Line = mongoose.models.Line ?? mongoose.model('Line', lineSchema);

const iso = (d) => new Date(d).toISOString();
const editor = (u) => (u && u._id ? { id: String(u._id), name: u.name } : null);

export const plainLayout = (layout) => ({
  nodes: (layout?.nodes ?? []).map(({ id, kind, x, y }) => ({ id, kind, x, y })),
  edges: (layout?.edges ?? []).map(({ id, from, to }) => ({ id, from, to })),
});

export const plainBuffers = (buffers) =>
  (buffers ?? []).map(({ id, name, capacity }) => ({ id, name, capacity }));

/** Full line with its machines. `updatedBy` should be populated with the editor's name. */
export function toLineDto(line, machines, toMachineDto) {
  return {
    id: String(line._id),
    plantId: String(line.plantId),
    name: line.name,
    description: line.description ?? '',
    version: line.version,
    layout: plainLayout(line.layout),
    buffers: plainBuffers(line.buffers),
    machines: machines.map(toMachineDto),
    updatedBy: editor(line.updatedBy),
    createdAt: iso(line.createdAt),
    updatedAt: iso(line.updatedAt),
  };
}

/** List item: machines in flow order, with counts and the last editor. */
export function toLineSummaryDto(line, machines) {
  const byId = new Map(machines.map((m) => [String(m._id), m]));
  const flow = orderFlow(plainLayout(line.layout))
    .map((nodeId) => byId.get(nodeId))
    .filter(Boolean);
  return {
    id: String(line._id),
    plantId: String(line.plantId),
    name: line.name,
    description: line.description ?? '',
    version: line.version,
    machineCount: machines.length,
    bufferCount: (line.buffers ?? []).length,
    machines: flow.map((m) => ({ id: String(m._id), code: m.code, name: m.name, type: m.type })),
    updatedBy: editor(line.updatedBy),
    createdAt: iso(line.createdAt),
    updatedAt: iso(line.updatedAt),
  };
}

import mongoose from 'mongoose';
import {
  NOTIFICATION_SEVERITIES,
  NOTIFICATION_TYPES,
  WORK_ORDER_KINDS,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUS_VALUES,
} from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;
const iso = (d) => (d ? new Date(d).toISOString() : null);
const userRef = (u) =>
  u && u.name !== undefined
    ? { id: String(u._id), name: u.name }
    : u
      ? { id: String(u), name: null }
      : null;

const historySchema = new Schema(
  {
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    from: { type: String, default: null },
    to: { type: String, required: true },
    note: { type: String, default: '' },
  },
  { _id: false },
);

/**
 * A maintenance work order (module 16, SYNOPSIS 10.1). Code WO-YYYY-NNNN per plant.
 * `openKey` is the machine id while a breakdown work order is open and null otherwise; its
 * unique partial index makes "one open breakdown per machine" hold even when the change stream
 * delivers the same event twice.
 */
const workOrderSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    code: { type: String, required: true },
    kind: { type: String, enum: WORK_ORDER_KINDS, required: true },
    machineId: { type: Schema.Types.ObjectId, ref: 'Machine', required: true },
    machineCode: { type: String, required: true },
    machineName: { type: String, required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    title: { type: String, required: true },
    description: { type: String, default: '' },
    priority: { type: String, enum: WORK_ORDER_PRIORITIES, default: 'normal' },
    status: { type: String, enum: WORK_ORDER_STATUS_VALUES, default: 'open' },
    assigneeId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    dueAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    doneAt: { type: Date, default: null },
    /** Breakdowns: minutes from the machine going down to the work order done. */
    downtimeMin: { type: Number, default: null },
    resolution: { type: String, default: '' },
    source: {
      kind: { type: String, enum: ['machine-down', 'preventive', 'manual'], required: true },
      at: { type: Date, default: null },
    },
    openKey: { type: String, default: null },
    history: { type: [historySchema], default: [] },
    version: { type: Number, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
workOrderSchema.index({ plantId: 1, code: 1 }, { unique: true });
workOrderSchema.index(
  { kind: 1, openKey: 1 },
  { unique: true, partialFilterExpression: { openKey: { $type: 'string' } } },
);
workOrderSchema.index({ plantId: 1, status: 1, updatedAt: -1 });
workOrderSchema.index({ assigneeId: 1, status: 1 });
workOrderSchema.index({ machineId: 1, kind: 1, doneAt: -1 });
workOrderSchema.plugin(plantScoped);

export const WorkOrder = mongoose.models.WorkOrder ?? mongoose.model('WorkOrder', workOrderSchema);

export function toWorkOrderDto(w) {
  return {
    id: String(w._id),
    plantId: String(w.plantId),
    code: w.code,
    kind: w.kind,
    machine: {
      id: String(w.machineId?._id ?? w.machineId),
      code: w.machineCode,
      name: w.machineName,
    },
    lineId: String(w.lineId),
    title: w.title,
    description: w.description ?? '',
    priority: w.priority,
    status: w.status,
    assignee: userRef(w.assigneeId),
    dueAt: iso(w.dueAt),
    startedAt: iso(w.startedAt),
    doneAt: iso(w.doneAt),
    downtimeMin: w.downtimeMin ?? null,
    resolution: w.resolution ?? '',
    source: { kind: w.source?.kind ?? 'manual', at: iso(w.source?.at) },
    history: (w.history ?? []).map((h) => ({
      at: iso(h.at),
      by: userRef(h.by),
      from: h.from,
      to: h.to,
      note: h.note ?? '',
    })),
    version: w.version,
    createdAt: iso(w.createdAt),
    updatedAt: iso(w.updatedAt),
  };
}

/**
 * An in-app notification (module 17, SYNOPSIS 10.1). `expireAt` carries a TTL index, so MongoDB
 * deletes notifications NOTIFICATION_TTL_DAYS after they are made. `dedupeKey` stops the same
 * alert reaching a user twice (for example low stock of one item on one day).
 */
const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', default: null },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    severity: { type: String, enum: NOTIFICATION_SEVERITIES, required: true },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    link: { type: String, default: null },
    read: { type: Boolean, default: false },
    readAt: { type: Date, default: null },
    emailed: { type: Boolean, default: false },
    dedupeKey: { type: String, default: null },
    expireAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
notificationSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 }); // SYNOPSIS 10.1: TTL
notificationSchema.index({ userId: 1, read: 1, createdAt: -1 });
notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
);

export const Notification =
  mongoose.models.Notification ?? mongoose.model('Notification', notificationSchema);

export const toNotificationDto = (n) => ({
  id: String(n._id),
  type: n.type,
  severity: n.severity,
  title: n.title,
  body: n.body ?? '',
  link: n.link ?? null,
  read: Boolean(n.read),
  readAt: iso(n.readAt),
  createdAt: iso(n.createdAt),
});

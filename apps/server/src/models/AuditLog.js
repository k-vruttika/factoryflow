import mongoose from 'mongoose';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

/**
 * Append-only record of configuration changes (SYNOPSIS 10.1, 12).
 * TODO(Phase 10): GET /audit with cursor pagination, filters, text search and the diff view.
 */
const auditLogSchema = new Schema(
  {
    // null for organisation-wide entries (e.g. creating a plant is recorded under that plant)
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', default: null },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // actor; null = system
    action: { type: String, required: true }, // e.g. user.invite, user.roleChange, plant.update
    entityType: { type: String, required: true },
    entityId: { type: Schema.Types.ObjectId, default: null },
    summary: { type: String, default: '' },
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
    requestId: { type: String, default: null },
    ip: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ plantId: 1, createdAt: -1 });
auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditLogSchema.index({ userId: 1, createdAt: -1 });
auditLogSchema.index({ summary: 'text', action: 'text' });
auditLogSchema.plugin(plantScoped);

export const AuditLog = mongoose.models.AuditLog ?? mongoose.model('AuditLog', auditLogSchema);

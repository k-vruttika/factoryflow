import mongoose from 'mongoose';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

/** A single-use, expiring invite link for an invited user. Only the token hash is stored. */
const inviteSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    email: { type: String, required: true },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null }, // superseded by a newer invite or cancelled
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

inviteSchema.index({ tokenHash: 1 }, { unique: true });
inviteSchema.index({ userId: 1, usedAt: 1 });
// Keep spent and expired invites for 30 days for troubleshooting, then let MongoDB drop them.
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 86_400 });
inviteSchema.plugin(plantScoped);

export const Invite = mongoose.models.Invite ?? mongoose.model('Invite', inviteSchema);

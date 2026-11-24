import mongoose from 'mongoose';

const { Schema } = mongoose;

/** A single-use, expiring password reset link. Only the token hash is stored. */
const passwordResetSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null }, // superseded by a newer request
    requestedIp: { type: String, default: null },
  },
  { timestamps: true },
);

passwordResetSchema.index({ tokenHash: 1 }, { unique: true });
passwordResetSchema.index({ userId: 1, usedAt: 1 });
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 86_400 });

export const PasswordReset =
  mongoose.models.PasswordReset ?? mongoose.model('PasswordReset', passwordResetSchema);

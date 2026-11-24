import mongoose from 'mongoose';

const { Schema } = mongoose;

export const REVOKE_REASONS = Object.freeze([
  'rotated', // replaced by the next token in the family (normal refresh)
  'logout',
  'remote', // ended from the sessions page
  'reuse', // a rotated token was presented again: whole family revoked
  'password-reset',
  'deactivated',
]);

/**
 * One opaque refresh token. A login starts a family (the session); every refresh rotates to a
 * new token in the same family. Only the SHA-256 hash is stored.
 */
const refreshTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    family: { type: String, required: true },
    hash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, enum: [...REVOKE_REASONS, null], default: null },
    replacedBy: { type: Schema.Types.ObjectId, default: null },
    // Session metadata, copied along the family
    sessionStartedAt: { type: Date, required: true },
    lastUsedAt: { type: Date, required: true },
    userAgent: { type: String, default: null, maxlength: 300 },
    ip: { type: String, default: null, maxlength: 64 },
  },
  { timestamps: true },
);

refreshTokenSchema.index({ hash: 1 }, { unique: true });
refreshTokenSchema.index({ family: 1, revokedAt: 1 });
refreshTokenSchema.index({ userId: 1, revokedAt: 1 });
// Expired tokens are removed by MongoDB. Rotated tokens live until their own expiry, which is
// the window in which a replay is detected as reuse.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken =
  mongoose.models.RefreshToken ?? mongoose.model('RefreshToken', refreshTokenSchema);

import mongoose from 'mongoose';
import { ROLE_VALUES, THEME_PREFERENCES, USER_STATUS_VALUES } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    // Never selected by default; null until an invite is accepted.
    passwordHash: { type: String, default: null, select: false },
    role: { type: String, enum: ROLE_VALUES, required: true },
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    themePreference: { type: String, enum: THEME_PREFERENCES, default: 'system' },
    preferredLineId: { type: Schema.Types.ObjectId, ref: 'Line', default: null },
    status: { type: String, enum: USER_STATUS_VALUES, default: 'invited' },
    lastLoginAt: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ plantId: 1, role: 1 });
userSchema.index({ plantId: 1, status: 1 });
userSchema.plugin(plantScoped);

export const User = mongoose.models.User ?? mongoose.model('User', userSchema);

export function toUserDto(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    plantId: String(user.plantId),
    status: user.status,
    themePreference: user.themePreference ?? 'system',
    preferredLineId: user.preferredLineId ? String(user.preferredLineId) : null,
    lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
    createdAt: new Date(user.createdAt).toISOString(),
    updatedAt: new Date(user.updatedAt).toISOString(),
  };
}

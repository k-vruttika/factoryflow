import { z } from 'zod';
import { ROLE_VALUES } from './roles.js';
import { isoDateSchema, objectIdSchema } from './common.js';

export const USER_STATUSES = Object.freeze({
  INVITED: 'invited',
  ACTIVE: 'active',
  DEACTIVATED: 'deactivated',
});
export const USER_STATUS_VALUES = Object.freeze(Object.values(USER_STATUSES));

export const THEME_PREFERENCES = Object.freeze(['system', 'dark', 'light']);

export const PASSWORD_MIN_LENGTH = 10;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address').max(254));

/** New passwords: at least 10 characters with a letter and a digit. */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(72, 'Use at most 72 characters') // bcrypt ignores bytes past 72
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one digit');

export const nameSchema = z.string().trim().min(1, 'Name is required').max(100);

/** Opaque URL-safe token from an invite or reset link. */
export const tokenSchema = z
  .string()
  .regex(/^[\w-]{20,128}$/, 'This link is not valid. Ask for a new one.');

export const roleSchema = z.enum(ROLE_VALUES);
export const userStatusSchema = z.enum(USER_STATUS_VALUES);
export const themePreferenceSchema = z.enum(THEME_PREFERENCES);

// ---- request bodies ----

export const loginSchema = z.object({
  email: emailSchema,
  // Not passwordSchema: the policy hint would leak on login and old accounts may predate it.
  password: z.string().min(1, 'Password is required').max(128),
});

export const inviteSchema = z.object({
  email: emailSchema,
  name: nameSchema,
  role: roleSchema,
  plantId: objectIdSchema,
});

export const acceptInviteSchema = z.object({
  token: tokenSchema,
  password: passwordSchema,
  name: nameSchema.optional(),
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: tokenSchema,
  password: passwordSchema,
});

export const tokenParamsSchema = z.object({ token: tokenSchema });

export const updateMeSchema = z
  .object({
    name: nameSchema,
    themePreference: themePreferenceSchema,
    // The line the user last chose (remembered across pages and sessions); null = none / all lines.
    preferredLineId: objectIdSchema.nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

/** A session is a refresh-token family; its id is the family id. */
export const sessionParamsSchema = z.object({
  id: z.string().regex(/^[\w-]{8,64}$/, 'must be a valid session id'),
});

// ---- responses ----

export const userSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  email: z.string(),
  role: roleSchema,
  plantId: objectIdSchema,
  status: userStatusSchema,
  themePreference: themePreferenceSchema,
  preferredLineId: objectIdSchema.nullable(),
  lastLoginAt: isoDateSchema.nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const authResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: userSchema,
});

export const sessionSchema = z.object({
  id: z.string(),
  current: z.boolean(),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: isoDateSchema,
  lastUsedAt: isoDateSchema,
  expiresAt: isoDateSchema,
});

export const inviteInfoSchema = z.object({
  email: z.string(),
  name: z.string(),
  role: roleSchema,
  plantName: z.string().nullable(),
  expiresAt: isoDateSchema,
});

import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';
import { nameSchema, roleSchema, userStatusSchema } from './auth.js';

export const USER_SORT_FIELDS = Object.freeze(['name', 'email', 'role', 'createdAt']);

export const userListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(USER_SORT_FIELDS).default('name'),
  role: roleSchema.optional(),
  status: userStatusSchema.optional(),
  plantId: objectIdSchema.optional(),
});

/** Admin edit of a user. New users come from invites, so status is only active or deactivated. */
export const updateUserSchema = z
  .object({
    name: nameSchema,
    role: roleSchema,
    plantId: objectIdSchema,
    status: z.enum(['active', 'deactivated']),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

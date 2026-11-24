import { z } from 'zod';
import { passwordSchema } from '@factoryflow/shared';

/** New password + confirmation, using the shared password policy. */
export const newPasswordSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });

export const PASSWORD_HINT = 'At least 10 characters, with a letter and a digit.';

export const tokenFromSearch = (search) => new URLSearchParams(search).get('token') ?? '';

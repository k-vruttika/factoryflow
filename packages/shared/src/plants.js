import { z } from 'zod';
import { isoDateSchema, listQuerySchema, objectIdSchema, sortSchema } from './common.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');

export const shiftSchema = z.object({
  name: z.string().trim().min(1).max(40),
  start: hhmm,
  end: hhmm,
});

export const plantCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{2,12}$/, 'Use 2–12 letters, digits or dashes');

const plantFields = {
  name: z.string().trim().min(1, 'Name is required').max(100),
  code: plantCodeSchema,
  location: z.string().trim().max(200),
  timezone: z.string().trim().min(1).max(64),
  shifts: z.array(shiftSchema).max(6),
};

export const createPlantSchema = z.object({
  name: plantFields.name,
  code: plantFields.code,
  location: plantFields.location.default(''),
  timezone: plantFields.timezone.default('Asia/Kolkata'),
  shifts: plantFields.shifts.default([]),
});

export const updatePlantSchema = z
  .object(plantFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const PLANT_SORT_FIELDS = Object.freeze(['name', 'code', 'createdAt']);

export const plantListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(PLANT_SORT_FIELDS).default('name'),
});

export const plantSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  code: z.string(),
  location: z.string(),
  timezone: z.string(),
  shifts: z.array(shiftSchema),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

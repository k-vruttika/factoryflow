import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';

// Cost-aware line optimiser (module 08, SYNOPSIS 9.3): a genetic algorithm over machine speed
// and buffer size, scored on profit per hour. Money in paise.

export const OPTIMISER_STATUSES = Object.freeze({
  QUEUED: 'queued',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});
export const OPTIMISER_STATUS_VALUES = Object.freeze(Object.values(OPTIMISER_STATUSES));
export const OPTIMISER_STATUS_LABELS = Object.freeze({
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
});
export const OPTIMISER_ACTIVE = Object.freeze(['queued', 'running']);

/** Defaults shown in the wizard; the costs are per hour, in paise. */
export const OPTIMISER_DEFAULTS = Object.freeze({
  population: 16,
  generations: 12,
  replications: 2,
  shiftMinutes: 480,
  maxSpeedUpPct: 30,
  maxBuffer: 120,
  /** ₹500 an hour for each extra unit per minute of rated speed. */
  speedCostPaise: 50_000,
  /** ₹1 an hour for each buffer place (floor space and stock held). */
  bufferCostPaise: 100,
});

const int = (min, max) => z.coerce.number().int('Whole numbers only').min(min).max(max);
const paise = (max = 100_000_000) => int(0, max);

export const createOptimiserJobSchema = z
  .object({
    scenarioId: objectIdSchema,
    /** Machines whose speed and buffer may change; all when left out. */
    machineIds: z.array(objectIdSchema).min(1, 'Pick at least one machine').max(40).optional(),
    population: int(4, 40).default(OPTIMISER_DEFAULTS.population),
    generations: int(1, 40).default(OPTIMISER_DEFAULTS.generations),
    replications: int(1, 5).default(OPTIMISER_DEFAULTS.replications),
    shiftMinutes: int(60, 1440).default(OPTIMISER_DEFAULTS.shiftMinutes),
    maxSpeedUpPct: int(0, 100).default(OPTIMISER_DEFAULTS.maxSpeedUpPct),
    maxBuffer: int(1, 1000).default(OPTIMISER_DEFAULTS.maxBuffer),
    /** Sale price of a good unit; the product's price when left out. */
    unitPricePaise: paise().positive('More than 0').optional(),
    /** Lost on each scrapped unit; the unit price when left out. */
    scrapCostPaise: paise().optional(),
    speedCostPaise: paise().default(OPTIMISER_DEFAULTS.speedCostPaise),
    bufferCostPaise: paise().default(OPTIMISER_DEFAULTS.bufferCostPaise),
    seed: z.coerce
      .number()
      .int()
      .min(1)
      .max(2 ** 31 - 1)
      .optional(),
  })
  .strict()
  .refine((v) => v.maxSpeedUpPct > 0 || v.maxBuffer > 1, {
    path: ['maxSpeedUpPct'],
    message: 'Allow some speed-up or larger buffers, or there is nothing to optimise',
  });

export const optimiserJobListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(['createdAt']).default('-createdAt'),
  scenarioId: objectIdSchema.optional(),
  status: z.enum(OPTIMISER_STATUS_VALUES).optional(),
  plantId: objectIdSchema.optional(),
});

/** Simulated shifts a job will take: every candidate once per replication, plus the check. */
export const optimiserWorkload = ({ population, generations, replications }) =>
  population * generations * replications + 2 * 10;

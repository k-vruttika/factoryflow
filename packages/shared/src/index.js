import { z } from 'zod';

export * from './roles.js';
export * from './common.js';
export * from './auth.js';
export * from './users.js';
export * from './plants.js';
export * from './money.js';
export * from './lines.js';
export * from './products.js';
export * from './simulations.js';
export * from './analysis.js';
export * from './planning.js';
export * from './inventory.js';
export * from './qc.js';
export * from './maintenance.js';
export * from './production.js';
export * from './optimiser.js';
export * from './ai.js';
export * from './prediction.js';
export * from './flow.js';

/** Machine-readable error codes used in the API error shape. */
export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE', // 503: e.g. the job queue is not running
  AI_UNAVAILABLE: 'AI_UNAVAILABLE', // 502: the AI provider failed or timed out
  // Auth-specific (status 401 unless noted)
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_REUSED: 'TOKEN_REUSED',
  INVALID_TOKEN: 'INVALID_TOKEN', // 400: invite or reset link is unknown, used or expired
});

/** Bottleneck cause categories (SYNOPSIS section 9.2). */
export const CAUSES = Object.freeze({
  PROCESS: 'process',
  REWORK: 'rework',
  CHANGEOVER: 'changeover',
  BREAKDOWN: 'breakdown',
});

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.enum(Object.values(ERROR_CODES)),
    message: z.string(),
    details: z.unknown().nullable(),
  }),
});

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  db: z.enum(['connected', 'disconnected']),
  /** Simulation job queue: running, stopped, or api-only (this instance only queues). */
  jobs: z.enum(['running', 'stopped', 'api-only']).optional(),
  /** AI adapter (module 09): which provider answers. */
  ai: z.object({ provider: z.string(), model: z.string() }).optional(),
  uptime: z.number(),
  version: z.string(),
});

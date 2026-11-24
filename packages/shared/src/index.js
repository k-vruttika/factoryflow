import { z } from 'zod';

/** Machine-readable error codes used in the API error shape. */
export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

export const ROLES = Object.freeze({
  ADMIN: 'admin',
  PLANT_MANAGER: 'plant_manager',
  OPERATOR: 'operator',
  QC_INSPECTOR: 'qc_inspector',
  MAINTENANCE_TECH: 'maintenance_tech',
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
  uptime: z.number(),
  version: z.string(),
});

import os from 'node:os';
import { z } from 'zod';
import { parseDuration } from './lib/duration.js';

/** Simulation worker threads: one core is left for the API's event loop. */
const defaultSimWorkers = () => Math.max(1, Math.min(4, os.availableParallelism() - 1));

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

/** Placeholder secrets from .env.example. Rejected in production. */
const PLACEHOLDER_SECRET = /^(dev|test|change|placeholder)/i;

/** "15m", "7d", "900s" -> milliseconds, with bounds. */
const duration = (fallback, { min = 1000, max = 400 * 86_400_000 } = {}) =>
  z
    .string()
    .default(fallback)
    .transform((value, ctx) => {
      const ms = parseDuration(value);
      if (Number.isNaN(ms)) {
        ctx.addIssue({ code: 'custom', message: 'use a duration like 15m, 12h or 7d' });
        return z.NEVER;
      }
      if (ms < min || ms > max) {
        ctx.addIssue({ code: 'custom', message: `must be between ${min}ms and ${max}ms` });
        return z.NEVER;
      }
      return ms;
    });

const bool = (fallback) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1'));

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\/.+/, 'must start with mongodb:// or mongodb+srv://'),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:5173')
      .transform((s) =>
        s
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    BODY_LIMIT: z.string().min(1).default('100kb'),
    DB_CONNECT_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
    DB_CONNECT_RETRY_MS: z.coerce.number().int().min(0).default(2000),
    /** Number of proxy hops to trust for req.ip (rate limiting, session IPs). 0 = none. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

    // ---- auth ----
    /** Public URL of the web client; used to build invite and reset links. */
    APP_URL: z.url().default('http://localhost:5173'),
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    JWT_ISSUER: z.string().min(1).default('factoryflow'),
    ACCESS_TOKEN_TTL: duration('15m', { min: 10_000, max: 3_600_000 }),
    REFRESH_TOKEN_TTL: duration('7d', { min: 60_000 }),
    INVITE_TOKEN_TTL: duration('72h', { min: 60_000 }),
    RESET_TOKEN_TTL: duration('1h', { min: 60_000, max: 86_400_000 }),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    /** Secure flag on the refresh cookie. Defaults to true in production. */
    COOKIE_SECURE: bool(undefined),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
    REFRESH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
    AUTH_RATE_LIMIT_WINDOW: duration('15m'),
    API_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(600),
    API_RATE_LIMIT_WINDOW: duration('1m'),

    // ---- mail ----
    /** console: log the message and link (development); smtp: send through SMTP_*. */
    MAIL_TRANSPORT: z.enum(['console', 'smtp']).default('console'),
    MAIL_FROM: z.string().min(3).default('FactoryFlow <no-reply@factoryflow.local>'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: bool(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),

    /** Serve Swagger UI at /api/v1/docs. Defaults to true outside production. */
    API_DOCS: bool(undefined),

    // ---- simulation jobs ----
    /** Run queued simulation jobs in this process (false: an API-only instance just queues). */
    JOB_PROCESSING: bool(true),
    /** How often Agenda polls MongoDB for new jobs. */
    JOB_POLL_INTERVAL: duration('1s', { min: 50, max: 60_000 }),
    /** Size of the worker-thread pool; also how many runs execute at once. */
    SIM_WORKERS: z.coerce.number().int().min(1).max(16).default(defaultSimWorkers),

    // ---- AI assistant (module 09) ----
    /** gemini or mock (offline, deterministic). Default: gemini when a key is set, else mock. */
    AI_PROVIDER: z.enum(['mock', 'gemini']).optional(),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
    AI_TIMEOUT: duration('60s', { min: 1000, max: 600_000 }),
    /** AI requests (chat questions and fix proposals) per user per window. */
    AI_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(60),
    AI_RATE_LIMIT_WINDOW: duration('1h'),

    // ---- deployment ----
    /** Built web client to serve from the API (one origin). Default in production: apps/client/dist. */
    CLIENT_DIST_DIR: z.string().optional(),
    /** Error tracking: off unless set. */
    SENTRY_DSN: z.url().optional(),
    SENTRY_ENVIRONMENT: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['GEMINI_API_KEY'], message: 'required for gemini' });
    }
    if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_HOST) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'required for smtp' });
    }
    if (env.NODE_ENV === 'production') {
      if (PLACEHOLDER_SECRET.test(env.JWT_ACCESS_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_ACCESS_SECRET'],
          message: 'looks like a placeholder; generate a random secret for production',
        });
      }
      if (env.MAIL_TRANSPORT !== 'smtp') {
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_TRANSPORT'],
          message: 'use smtp in production',
        });
      }
    }
  })
  .transform((env) => ({
    ...env,
    COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
    API_DOCS: env.API_DOCS ?? env.NODE_ENV !== 'production',
    AI_PROVIDER: env.AI_PROVIDER ?? (env.GEMINI_API_KEY ? 'gemini' : 'mock'),
  }));

export class ConfigError extends Error {
  constructor(issues) {
    const lines = issues.map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`);
    super(`Invalid environment configuration:\n${lines.join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Validate environment variables. Throws ConfigError so the caller can fail fast. */
export function loadConfig(env = process.env) {
  // A blank line in .env (SIM_WORKERS=, SMTP_HOST=) means "not set": the default applies.
  // Without this, .env.example copied as it is fails (an empty number reads as 0).
  const given = Object.fromEntries(
    Object.entries(env).filter(([, v]) => !(typeof v === 'string' && v.trim() === '')),
  );
  const result = envSchema.safeParse(given);
  if (!result.success) throw new ConfigError(result.error.issues);
  return result.data;
}

import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

const envSchema = z.object({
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
});

export class ConfigError extends Error {
  constructor(issues) {
    const lines = issues.map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`);
    super(`Invalid environment configuration:\n${lines.join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Validate environment variables. Throws ConfigError so the caller can fail fast. */
export function loadConfig(env = process.env) {
  const result = envSchema.safeParse(env);
  if (!result.success) throw new ConfigError(result.error.issues);
  return result.data;
}

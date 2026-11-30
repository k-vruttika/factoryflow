import { rateLimit } from 'express-rate-limit';
import { ERROR_CODES } from '@factoryflow/shared';
import { AppError } from '../errors.js';

function limiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(req, res, next) {
      const reset = req.rateLimit?.resetTime;
      const retryAfterSeconds = reset ? Math.max(1, Math.ceil((reset - Date.now()) / 1000)) : null;
      next(new AppError(429, ERROR_CODES.RATE_LIMITED, message, { retryAfterSeconds }));
    },
  });
}

/** Fresh limiters per app instance (memory store), so tests and processes do not share counts. */
export function createRateLimiters(config) {
  return {
    // Login, invite and reset endpoints: strict, per IP.
    auth: limiter({
      windowMs: config.AUTH_RATE_LIMIT_WINDOW,
      limit: config.AUTH_RATE_LIMIT_MAX,
      message: 'Too many attempts. Wait a few minutes and try again.',
    }),
    refresh: limiter({
      windowMs: config.AUTH_RATE_LIMIT_WINDOW,
      limit: config.REFRESH_RATE_LIMIT_MAX,
      message: 'Too many session refreshes. Wait a few minutes and try again.',
    }),
    // AI questions and fix proposals: per signed-in user (they cost provider calls).
    ai: rateLimit({
      windowMs: config.AI_RATE_LIMIT_WINDOW,
      limit: config.AI_RATE_LIMIT_MAX,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) => `user:${req.user?.id}`,
      handler(req, res, next) {
        next(new AppError(429, ERROR_CODES.RATE_LIMITED, 'Too many AI requests. Try again later.'));
      },
    }),
    // Everything under /api/v1: generous, stops runaway clients.
    api: limiter({
      windowMs: config.API_RATE_LIMIT_WINDOW,
      limit: config.API_RATE_LIMIT_MAX,
      message: 'Too many requests. Slow down and try again shortly.',
    }),
  };
}

import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { ERROR_CODES } from '@factoryflow/shared';
import { AppError, notFound } from '../errors.js';
import { reportError } from '../services/monitoring.js';

export function notFoundHandler(req, _res, next) {
  next(notFound(`Route not found: ${req.method} ${req.originalUrl.split('?')[0]}`));
}

function normalise(err) {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    const details = err.issues.map(({ path, message, code }) => ({ path, message, code }));
    return new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Request validation failed', details);
  }
  if (err?.type === 'entity.too.large') {
    return new AppError(413, ERROR_CODES.PAYLOAD_TOO_LARGE, 'Request body too large');
  }
  if (err?.type === 'entity.parse.failed') {
    return new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Malformed JSON body');
  }
  // Unique index violation (e.g. duplicate email or plant code)
  if (err?.code === 11000) {
    const fields = Object.keys(err.keyPattern ?? err.keyValue ?? {});
    return new AppError(
      409,
      ERROR_CODES.CONFLICT,
      `A record with this ${fields.join(', ') || 'value'} already exists`,
      { fields },
    );
  }
  if (err instanceof mongoose.Error.CastError) {
    return new AppError(400, ERROR_CODES.VALIDATION_ERROR, `Invalid value for ${err.path}`);
  }
  return new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Internal server error');
}

// Express recognises error handlers by their four-argument signature.
export function errorHandler(err, req, res, _next) {
  const appErr = normalise(err);
  if (appErr.status >= 500) {
    req.log?.error({ err }, 'Unhandled error');
    reportError(err, req);
  }
  res.status(appErr.status).json({
    error: { code: appErr.code, message: appErr.message, details: appErr.details },
  });
}

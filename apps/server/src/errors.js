import { ERROR_CODES } from '@factoryflow/shared';

/** Error with an HTTP status and a stable machine-readable code. */
export class AppError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (message = 'Resource not found') =>
  new AppError(404, ERROR_CODES.NOT_FOUND, message);

export const unauthenticated = (message = 'Sign in to continue', code = 'UNAUTHENTICATED') =>
  new AppError(401, ERROR_CODES[code] ?? ERROR_CODES.UNAUTHENTICATED, message);

export const forbidden = (message = 'You do not have permission to do this') =>
  new AppError(403, ERROR_CODES.FORBIDDEN, message);

export const conflict = (message, details = null) =>
  new AppError(409, ERROR_CODES.CONFLICT, message, details);

export const badRequest = (message, details = null) =>
  new AppError(400, ERROR_CODES.VALIDATION_ERROR, message, details);

/** Invite or reset link that is unknown, used, superseded or expired. One message for all. */
export const invalidLink = () =>
  new AppError(
    400,
    ERROR_CODES.INVALID_TOKEN,
    'This link is invalid or has expired. Ask for a new one.',
  );

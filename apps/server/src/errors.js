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

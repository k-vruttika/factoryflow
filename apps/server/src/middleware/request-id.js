import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';

const SAFE_ID = /^[\w.-]{1,64}$/;

/**
 * pino-http middleware: assigns req.id (honours a sane x-request-id), echoes it, and writes exactly
 * one log line per request when it finishes: method, url, status, response time and request ID.
 * Request and response headers are never serialized.
 */
export function requestLogger(logger) {
  return pinoHttp({
    logger,
    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, url: req.url }),
      res: (res) => ({ statusCode: res.statusCode }),
      err: (err) => ({ type: err.name, message: err.message }),
    },
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    // req.url is relative to the router mount here, so log originalUrl.
    customSuccessMessage: (req, res, ms) =>
      `${req.method} ${req.originalUrl ?? req.url} ${res.statusCode} ${ms}ms`,
    customErrorMessage: (req, res, err) =>
      `${req.method} ${req.originalUrl ?? req.url} ${res.statusCode} ${err?.message ?? 'request failed'}`,
  });
}

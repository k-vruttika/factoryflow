import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';

const SAFE_ID = /^[\w.-]{1,64}$/;

/** pino-http middleware: assigns req.id (honours a sane x-request-id), echoes it, logs each request. */
export function requestLogger(logger) {
  return pinoHttp({
    logger,
    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
  });
}

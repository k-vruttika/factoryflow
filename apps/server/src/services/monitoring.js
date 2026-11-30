import * as Sentry from '@sentry/node';
import { version } from '../version.js';

let enabled = false;

/**
 * Error tracking (SYNOPSIS 12: Sentry). Off unless SENTRY_DSN is set; then unexpected errors
 * (5xx) are reported with the request ID. Request bodies and headers are never sent.
 */
export function initMonitoring(config, logger) {
  if (!config.SENTRY_DSN) return false;
  Sentry.init({
    dsn: config.SENTRY_DSN,
    environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
    release: `factoryflow@${version}`,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    beforeSend(event) {
      if (event.request) {
        delete event.request.headers;
        delete event.request.data;
        delete event.request.cookies;
      }
      return event;
    },
  });
  enabled = true;
  logger?.info('Error tracking (Sentry) enabled');
  return true;
}

/** Report an unexpected error. Does nothing when monitoring is off. */
export function reportError(err, req) {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (req?.id) scope.setTag('requestId', String(req.id));
    if (req?.user?.role) scope.setTag('role', req.user.role);
    if (req?.method)
      scope.setTag('route', `${req.method} ${req.baseUrl ?? ''}${req.route?.path ?? ''}`);
    Sentry.captureException(err);
  });
}

/** Flush pending reports (on shutdown). */
export const flushMonitoring = () => (enabled ? Sentry.close(2000) : Promise.resolve(true));

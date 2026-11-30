// Error tracking (SYNOPSIS 12: Sentry). Off unless VITE_SENTRY_DSN is set at build time; the
// SDK is then loaded as its own chunk, so builds without a DSN do not carry it.
const dsn = import.meta.env.VITE_SENTRY_DSN;
let sentry = null;
const pending = [];

export function initMonitoring() {
  if (!dsn || import.meta.env.MODE === 'test') return;
  import('@sentry/react')
    .then((Sentry) => {
      Sentry.init({
        dsn,
        environment: import.meta.env.VITE_SENTRY_ENVIRONMENT ?? import.meta.env.MODE,
        tracesSampleRate: 0,
        sendDefaultPii: false,
      });
      sentry = Sentry;
      pending.splice(0).forEach((err) => Sentry.captureException(err));
    })
    .catch(() => {});
}

/** Report an error that broke a page. Does nothing when monitoring is off. */
export function reportError(err) {
  if (!dsn || !err) return;
  if (sentry) sentry.captureException(err);
  else if (pending.length < 10) pending.push(err);
}

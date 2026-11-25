import { Router } from 'express';
import { isDbConnected } from '../db.js';
import { version } from '../version.js';

// TODO(Phase 9): also report the AI adapter (SYNOPSIS section 12).
export function createHealthRouter({ jobs } = {}) {
  const router = Router();
  router.get('/health', (_req, res) => {
    const dbOk = isDbConnected();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk ? 'connected' : 'disconnected',
      ...(jobs && { jobs: jobs.state }),
      uptime: Math.round(process.uptime()),
      version,
    });
  });
  return router;
}

/** Back-compat: the router without job queue status. */
export const healthRouter = createHealthRouter();

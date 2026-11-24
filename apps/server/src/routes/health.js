import { Router } from 'express';
import { isDbConnected } from '../db.js';
import { version } from '../version.js';

export const healthRouter = Router();

// TODO(later phases): also report job queue and AI adapter health (SYNOPSIS section 12).
healthRouter.get('/health', (_req, res) => {
  const dbOk = isDbConnected();
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'degraded',
    db: dbOk ? 'connected' : 'disconnected',
    uptime: Math.round(process.uptime()),
    version,
  });
});

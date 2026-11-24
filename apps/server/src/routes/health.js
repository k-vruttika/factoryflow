import { Router } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDbConnected } from '../db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(path.join(here, '..', '..', 'package.json'), 'utf8'));

export const healthRouter = Router();

// TODO(Phase 2+): also report job queue and AI adapter health (SYNOPSIS section 12).
healthRouter.get('/health', (_req, res) => {
  const dbOk = isDbConnected();
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'degraded',
    db: dbOk ? 'connected' : 'disconnected',
    uptime: Math.round(process.uptime()),
    version,
  });
});

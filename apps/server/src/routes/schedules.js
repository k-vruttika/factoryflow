import { Router } from 'express';
import {
  PERMISSIONS,
  lineParamsSchema,
  moveBatchSchema,
  resequenceSchema,
  simulateScheduleSchema,
} from '@factoryflow/shared';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { loadSchedule, moveBatch, resequence, simulateSchedule } from '../services/planning.js';

export const SCHEDULES_MOUNT = '/schedules';

/**
 * Line production schedules (module 10): the Gantt board. Changes carry the schedule version
 * (409 with the current schedule when stale). Simulating a schedule needs runSimulations.
 */
export function createSchedulesRouter({ config, jobs }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canManage = requireRole(PERMISSIONS.MANAGE_ORDERS);
  const canRun = requireRole(PERMISSIONS.RUN_SIMULATIONS);

  router.get('/:lineId', canView, validate({ params: lineParamsSchema }), async (req, res) => {
    res.json({ schedule: (await loadSchedule(req.plantScope, req.valid.params.lineId)).dto });
  });

  router.post(
    '/:lineId/move',
    canManage,
    validate({ params: lineParamsSchema, body: moveBatchSchema }),
    async (req, res) => {
      res.json({ schedule: await moveBatch(req, req.valid.params.lineId, req.valid.body) });
    },
  );

  router.post(
    '/:lineId/resequence',
    canManage,
    validate({ params: lineParamsSchema, body: resequenceSchema }),
    async (req, res) => {
      res.json(await resequence(req, req.valid.params.lineId, req.valid.body));
    },
  );

  router.post(
    '/:lineId/simulate',
    canRun,
    validate({ params: lineParamsSchema, body: simulateScheduleSchema }),
    async (req, res) => {
      res
        .status(201)
        .json(await simulateSchedule(req, req.valid.params.lineId, req.valid.body, jobs));
    },
  );

  return router;
}

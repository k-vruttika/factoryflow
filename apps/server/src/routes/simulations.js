import { Router } from 'express';
import {
  PERMISSIONS,
  createSimulationSchema,
  idParamsSchema,
  runEventsQuerySchema,
  simulationListQuerySchema,
} from '@factoryflow/shared';
import { notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { RunEvent, SimulationRun, User, toRunDto, toRunEventDto } from '../models/index.js';
import { cancelRun, createRun, retryRun } from '../services/simulations.js';

export const SIMULATIONS_MOUNT = '/simulations';

/**
 * Simulation runs (module 04). POST queues a run as an Agenda job; the client polls
 * GET /simulations/:id for progress (Socket.IO progress arrives in Phase 6).
 * Reading needs viewDashboards; queuing, cancelling and retrying need runSimulations.
 */
export function createSimulationsRouter({ config, jobs }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canRun = requireRole(PERMISSIONS.RUN_SIMULATIONS);

  const loadRun = async (req, id = req.valid.params.id) => {
    const run = await SimulationRun.scoped(req.plantScope)
      .findById(id)
      .populate('createdBy', 'name')
      .lean();
    if (!run) throw notFound('Simulation not found');
    return run;
  };

  router.get('/', canView, validate({ query: simulationListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, scenarioId, lineId, status, plantId, purpose } =
      req.valid.query;
    const filter = {
      purpose: purpose === 'verification' ? 'verification' : { $ne: 'verification' },
      ...(scenarioId && { scenarioId }),
      ...(lineId && { lineId }),
      ...(status && { status }),
      ...(q && { scenarioName: containsRegex(q) }),
    };
    const page = await paginate(SimulationRun.scoped(req.plantScope, { plantId }), {
      filter,
      sort,
      limit,
      cursor,
    });
    const users = await User.find(
      { _id: { $in: page.data.map((r) => r.createdBy).filter(Boolean) } },
      { name: 1 },
    ).lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    res.json({
      data: page.data.map((r) =>
        toRunDto({ ...r, createdBy: byId.get(String(r.createdBy)) ?? null }, { summary: true }),
      ),
      nextCursor: page.nextCursor,
    });
  });

  router.post('/', canRun, validate({ body: createSimulationSchema }), async (req, res) => {
    const { run, created } = await createRun(req, req.valid.body, jobs);
    res.status(created ? 201 : 200).json({ simulation: toRunDto(await loadRun(req, run._id)) });
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    res.json({ simulation: toRunDto(await loadRun(req)) });
  });

  // Cancel (the run is kept, with status cancelled).
  router.delete('/:id', canRun, validate({ params: idParamsSchema }), async (req, res) => {
    await cancelRun(req, req.valid.params.id, jobs);
    res.json({ simulation: toRunDto(await loadRun(req)) });
  });

  router.post('/:id/retry', canRun, validate({ params: idParamsSchema }), async (req, res) => {
    await retryRun(req, req.valid.params.id, jobs);
    res.status(202).json({ simulation: toRunDto(await loadRun(req)) });
  });

  router.get(
    '/:id/events',
    canView,
    validate({ params: idParamsSchema, query: runEventsQuerySchema }),
    async (req, res) => {
      const run = await loadRun(req);
      const { type, machineId, fromSec, toSec, limit } = req.valid.query;
      const sec = {
        ...(fromSec !== undefined && { $gte: fromSec }),
        ...(toSec !== undefined && { $lte: toSec }),
      };
      const events = await RunEvent.find({
        'meta.runId': run._id,
        ...(type && { 'meta.type': type }),
        ...(machineId && { 'meta.machineId': machineId }),
        ...(Object.keys(sec).length && { sec }),
      })
        .sort({ t: 1 })
        .limit(limit)
        .lean();
      res.json({ data: events.map(toRunEventDto) });
    },
  );

  return router;
}

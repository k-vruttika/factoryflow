import { Router } from 'express';
import {
  PERMISSIONS,
  createOptimiserJobSchema,
  idParamsSchema,
  optimiserJobListQuerySchema,
} from '@factoryflow/shared';
import { notFound } from '../errors.js';
import { paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { OptimiserJob, toOptimiserJobDto } from '../models/index.js';
import {
  applyOptimiserJob,
  cancelOptimiserJob,
  createOptimiserJob,
} from '../services/optimiser.js';

export const OPTIMISER_MOUNT = '/optimiser';

const P = PERMISSIONS;
const POPULATE = [
  { path: 'createdBy', select: 'name' },
  { path: 'appliedBy', select: 'name' },
];

/**
 * Cost-aware optimiser (module 08). Starting, watching and cancelling need runSimulations;
 * applying the result as a new scenario needs approveChanges (SYNOPSIS 6.1).
 */
export function createOptimiserRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(P.RUN_SIMULATIONS));

  router.get('/jobs', validate({ query: optimiserJobListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, scenarioId, status, plantId } = req.valid.query;
    const page = await paginate(OptimiserJob.scoped(req.plantScope, { plantId }), {
      filter: { ...(scenarioId && { scenarioId }), ...(status && { status }) },
      sort,
      limit,
      cursor,
    });
    const ids = page.data.map((j) => j._id);
    const withUsers = await OptimiserJob.find({ _id: { $in: ids } })
      .populate(POPULATE)
      .lean();
    const byId = new Map(withUsers.map((j) => [String(j._id), j]));
    res.json({
      data: page.data.map((j) => toOptimiserJobDto(byId.get(String(j._id)) ?? j)),
      nextCursor: page.nextCursor,
    });
  });

  router.post('/jobs', validate({ body: createOptimiserJobSchema }), async (req, res) => {
    const job = await createOptimiserJob(req, req.valid.body);
    res.status(201).json({ job: toOptimiserJobDto(job) });
  });

  router.get('/jobs/:id', validate({ params: idParamsSchema }), async (req, res) => {
    const job = await OptimiserJob.scoped(req.plantScope)
      .findById(req.valid.params.id)
      .populate(POPULATE)
      .lean();
    if (!job) throw notFound('Optimisation not found');
    res.json({ job: toOptimiserJobDto(job) });
  });

  router.post('/jobs/:id/cancel', validate({ params: idParamsSchema }), async (req, res) => {
    res.json({ job: toOptimiserJobDto(await cancelOptimiserJob(req, req.valid.params.id)) });
  });

  router.post(
    '/jobs/:id/apply',
    requireRole(P.APPROVE_CHANGES),
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { job, scenario } = await applyOptimiserJob(req, req.valid.params.id);
      res.status(201).json({ job: toOptimiserJobDto(job), scenario });
    },
  );

  return router;
}

import { Router } from 'express';
import {
  PERMISSIONS,
  RUN_STATUSES,
  idParamsSchema,
  latestAnalysisQuerySchema,
  shiftListQuerySchema,
} from '@factoryflow/shared';
import { notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { BottleneckShift, SimulationRun, toRunDto, toShiftDto } from '../models/index.js';

export const ANALYSIS_MOUNT = '/analysis';

/** A run's analysis carries at most this many shifts; the list endpoint pages through more. */
const RUN_SHIFT_LIMIT = 500;

const SOURCE_FIELDS = 'code name type lineId sku';

/**
 * Cause-attributed bottleneck analysis (module 06). Read-only; needs viewDashboards.
 * - GET /analysis/shifts: shift records across runs (cursor pagination, filters, ?q=).
 * - GET /analysis/shifts/:id: one shift with its source record populated.
 * - GET /analysis/runs/:id: a run's bottleneck timeline, per-machine shares and its shifts.
 * - GET /analysis/latest: the same for the latest finished run (optionally of one line).
 */
export function createAnalysisRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(PERMISSIONS.VIEW_DASHBOARDS));

  async function runAnalysis(req, run) {
    const shifts = await BottleneckShift.scoped(req.plantScope)
      .find({ runId: run._id })
      .sort({ sec: 1 })
      .limit(RUN_SHIFT_LIMIT)
      .populate('source.id', SOURCE_FIELDS)
      .lean();
    const total = run.bottleneck?.shiftCount ?? shifts.length;
    return {
      run: toRunDto(run, { summary: true }),
      stations: (run.config?.stations ?? []).map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        type: s.type ?? null,
      })),
      bottleneck: run.bottleneck ?? null,
      shifts: shifts.map(toShiftDto),
      shiftsTruncated: total > shifts.length,
    };
  }

  router.get('/shifts', validate({ query: shiftListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, runId, lineId, machineId, cause, plantId } = req.valid.query;
    const filter = {
      ...(runId && { runId }),
      ...(lineId && { lineId }),
      ...(machineId && { 'to.id': machineId }),
      ...(cause && { cause }),
      ...(q && { $or: [{ summary: containsRegex(q) }, { scenarioName: containsRegex(q) }] }),
    };
    const page = await paginate(BottleneckShift.scoped(req.plantScope, { plantId }), {
      filter,
      sort,
      limit,
      cursor,
      map: toShiftDto,
    });
    res.json(page);
  });

  router.get('/shifts/:id', validate({ params: idParamsSchema }), async (req, res) => {
    const shift = await BottleneckShift.scoped(req.plantScope)
      .findById(req.valid.params.id)
      .populate('source.id', SOURCE_FIELDS)
      .lean();
    if (!shift) throw notFound('Shift not found');
    res.json({ shift: toShiftDto(shift) });
  });

  router.get('/runs/:id', validate({ params: idParamsSchema }), async (req, res) => {
    const run = await SimulationRun.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!run) throw notFound('Simulation not found');
    res.json(await runAnalysis(req, run));
  });

  router.get('/latest', validate({ query: latestAnalysisQuerySchema }), async (req, res) => {
    const { lineId, plantId } = req.valid.query;
    const run = await SimulationRun.scoped(req.plantScope, { plantId })
      .findOne({
        status: RUN_STATUSES.SUCCEEDED,
        bottleneck: { $ne: null },
        ...(lineId && { lineId }),
      })
      .sort({ finishedAt: -1, _id: -1 })
      .lean();
    if (!run) throw notFound('No finished run with bottleneck analysis yet');
    res.json(await runAnalysis(req, run));
  });

  return router;
}

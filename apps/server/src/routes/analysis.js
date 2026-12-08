import { Router } from 'express';
import { replicationSeed, simulate, toSeed } from '@factoryflow/sim-engine';
import {
  FLOW_OPTIONS,
  PERMISSIONS,
  RUN_STATUSES,
  idParamsSchema,
  latestAnalysisQuerySchema,
  compactSamples,
  shiftListQuerySchema,
} from '@factoryflow/shared';
import { notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  BottleneckShift,
  RunEvent,
  RunFlow,
  SimulationRun,
  toRunDto,
  toShiftDto,
} from '../models/index.js';
import { saveRunFlow, withPackSizes } from '../services/simulations.js';

export const ANALYSIS_MOUNT = '/analysis';

/** Incidents returned with a playback (breakdowns, repairs, changeovers, rework sends). */
const PLAYBACK_EVENT_LIMIT = 5000;

/** A run's analysis carries at most this many shifts; the list endpoint pages through more. */
const RUN_SHIFT_LIMIT = 500;

const SOURCE_FIELDS =
  'code name type lineId sku productName quantity orderId start end status title machineCode kind batchId batchCode unitId failed result inspectedAt';

/**
 * Cause-attributed bottleneck analysis (module 06). Read-only; needs viewDashboards.
 * - GET /analysis/shifts: shift records across runs (cursor pagination, filters, ?q=).
 * - GET /analysis/shifts/:id: one shift with its source record populated.
 * - GET /analysis/runs/:id: a run's bottleneck timeline, per-machine shares and its shifts.
 * - GET /analysis/latest: the same for the latest finished run (optionally of one line).
 * - GET /analysis/runs/:id/flow: the unit flow of a finished run (counters, packing, journeys).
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

  // The 3D twin's playback of a run: per-minute frames of every machine (replication 0, the
  // same shape as the live `sim:tick` event) and the incidents in time order.
  router.get('/runs/:id/playback', validate({ params: idParamsSchema }), async (req, res) => {
    const run = await SimulationRun.scoped(req.plantScope)
      .findById(req.valid.params.id, { config: 1, lineId: 1, shiftMinutes: 1, status: 1 })
      .lean();
    if (!run) throw notFound('Simulation not found');
    const events = await RunEvent.find({ 'meta.runId': run._id }, { sec: 1, meta: 1, data: 1 })
      .sort({ t: 1 })
      .lean();
    const samples = new Map();
    const incidents = [];
    for (const e of events) {
      if (e.meta.type === 'sample') {
        if (!samples.has(e.meta.machineId)) samples.set(e.meta.machineId, []);
        samples.get(e.meta.machineId).push({ sec: e.sec, ...e.data });
      } else if (incidents.length < PLAYBACK_EVENT_LIMIT) {
        incidents.push({ t: e.sec, type: e.meta.type, machineId: e.meta.machineId, data: e.data });
      }
    }
    const first = samples.values().next().value ?? [];
    const bucketSec = first.length > 1 ? first[1].sec - first[0].sec : 60;
    const stations = run.config?.stations ?? [];
    res.json({
      runId: String(run._id),
      lineId: String(run.lineId),
      status: run.status,
      shiftSec: run.shiftMinutes * 60,
      bucketSec,
      machines: stations.map((st) => compactSamples(st.id, samples.get(st.id) ?? [])),
      events: incidents,
    });
  });

  // The unit flow of a finished run's stored replication. Runs from before unit flow existed
  // are simulated again (deterministic: same config and seed give the same replication 0)
  // and stored, once.
  router.get('/runs/:id/flow', validate({ params: idParamsSchema }), async (req, res) => {
    const run = await SimulationRun.scoped(req.plantScope)
      .findById(req.valid.params.id, {
        config: 1,
        lineId: 1,
        plantId: 1,
        seed: 1,
        shiftMinutes: 1,
        status: 1,
      })
      .lean();
    if (!run) throw notFound('Simulation not found');
    if (run.status !== RUN_STATUSES.SUCCEEDED) throw notFound('This run has not finished');
    let flow = (await RunFlow.findOne({ runId: run._id }, { flow: 1 }).lean())?.flow;
    if (!flow) {
      const config = await withPackSizes(run.config);
      flow = simulate(config, {
        seed: replicationSeed(toSeed(run.seed), 0),
        shiftMinutes: run.shiftMinutes,
        warmupMinutes: config.warmupMin ?? 0,
        flow: FLOW_OPTIONS,
      }).flow;
      await saveRunFlow(run, flow);
    }
    res.json({
      runId: String(run._id),
      lineId: String(run.lineId),
      shiftSec: run.shiftMinutes * 60,
      flow,
    });
  });

  router.get('/latest', validate({ query: latestAnalysisQuerySchema }), async (req, res) => {
    const { lineId, plantId } = req.valid.query;
    const run = await SimulationRun.scoped(req.plantScope, { plantId })
      .findOne({
        status: RUN_STATUSES.SUCCEEDED,
        bottleneck: { $ne: null },
        purpose: { $ne: 'verification' },
        ...(lineId && { lineId }),
      })
      .sort({ finishedAt: -1, _id: -1 })
      .lean();
    if (!run) throw notFound('No finished run with bottleneck analysis yet');
    res.json(await runAnalysis(req, run));
  });

  return router;
}

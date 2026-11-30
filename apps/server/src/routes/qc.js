import { Router } from 'express';
import {
  PERMISSIONS,
  batchParamsSchema,
  checksFor,
  inspectionInputSchema,
  inspectionListQuerySchema,
  lineToScenarioConfig,
  qcBatchesQuerySchema,
  syncInspectionsSchema,
} from '@factoryflow/shared';
import { notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  Batch,
  BottleneckShift,
  InventoryItem,
  Product,
  ProductionOrder,
  QcInspection,
  StockMovement,
  toBatchDto,
  toInspectionDto,
  toMovementDto,
  toOrderDto,
} from '../models/index.js';
import { writeAudit } from '../services/audit.js';
import { loadLineDto } from '../services/lines.js';
import { batchRejectRate, recordInspection, releaseHold, syncInspections } from '../services/qc.js';

export const QC_MOUNT = '/qc';
export const TRACE_MOUNT = '/trace';

const DAY = 86_400_000;
/** Units listed on a trace page (newest first); counts cover every unit. */
const TRACE_UNIT_LIMIT = 500;

const productForStation = (p) =>
  p && {
    id: String(p._id),
    name: p.name,
    sku: p.sku,
    type: p.type,
    qcLimits: p.qcLimits ?? {},
    checks: checksFor(p).map(({ key, kind, unit }) => ({ key, kind, unit: unit ?? null })),
  };

/**
 * Quality control (module 15). Recording needs recordQc (admin, operator, QC inspector);
 * reading needs viewDashboards; lifting a QC hold needs manageOrders and is audited.
 */
export function createQcRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canRecord = requireRole(PERMISSIONS.RECORD_QC);
  const canManage = requireRole(PERMISSIONS.MANAGE_ORDERS);

  /**
   * Batches the station can inspect: those planned on a line, and those finished in the last
   * two weeks, with the product's QC limits so the station can judge units offline.
   */
  router.get('/batches', canView, validate({ query: qcBatchesQuerySchema }), async (req, res) => {
    const { lineId, plantId } = req.valid.query;
    const batches = await Batch.scoped(req.plantScope, { plantId })
      .find({
        ...(lineId && { lineId }),
        $or: [
          { status: 'planned' },
          { status: 'done', updatedAt: { $gte: new Date(Date.now() - 14 * DAY) } },
        ],
      })
      .sort({ status: -1, sequence: 1, updatedAt: -1 })
      .limit(100)
      .lean();
    const products = await Product.find({ _id: { $in: batches.map((b) => b.productId) } }).lean();
    const byId = new Map(products.map((p) => [String(p._id), p]));
    const data = await Promise.all(
      batches.map(async (b) => ({
        batch: toBatchDto(b),
        product: productForStation(byId.get(String(b.productId))),
        rejectRate: b.qc?.inspected ? await batchRejectRate(b._id) : 0,
      })),
    );
    res.json({ data });
  });

  router.post(
    '/inspections',
    canRecord,
    validate({ body: inspectionInputSchema }),
    async (req, res) => {
      const r = await recordInspection(req, req.valid.body);
      res.status(r.status === 'created' ? 201 : 200).json({
        status: r.status,
        inspection: toInspectionDto(r.inspection),
        batch: r.batch ? toBatchDto(r.batch) : null,
        rejectRate: r.rate ?? null,
      });
    },
  );

  /** Offline queue: idempotent by clientId; each inspection is created, a duplicate or rejected. */
  router.post(
    '/inspections/sync',
    canRecord,
    validate({ body: syncInspectionsSchema }),
    async (req, res) => {
      res.json({ results: await syncInspections(req, req.valid.body.inspections) });
    },
  );

  router.get(
    '/inspections',
    canView,
    validate({ query: inspectionListQuerySchema }),
    async (req, res) => {
      const { cursor, limit, sort, batchId, lineId, result, unitId, plantId } = req.valid.query;
      const page = await paginate(QcInspection.scoped(req.plantScope, { plantId }), {
        filter: {
          ...(batchId && { batchId }),
          ...(lineId && { lineId }),
          ...(result && { result }),
          ...(unitId && { unitId: containsRegex(unitId) }),
        },
        sort,
        limit,
        cursor,
        map: toInspectionDto,
      });
      res.json(page);
    },
  );

  router.post(
    '/batches/:batchId/release-hold',
    canManage,
    validate({ params: batchParamsSchema }),
    async (req, res) => {
      const batch = await releaseHold(req, req.valid.params.batchId);
      await writeAudit(req, {
        action: 'qc.releaseHold',
        entityType: 'batch',
        entityId: batch._id,
        plantId: batch.plantId,
        summary: `${req.user.email} released the QC hold of ${batch.code}`,
        before: { hold: true },
        after: { hold: false },
      });
      res.json({ batch: toBatchDto(batch) });
    },
  );

  return router;
}

/**
 * Traceability (module 15): everything about one batch, for the page a QR code opens: order,
 * product, the machines it passed, QC results with each unit's rework history, the packaging
 * it consumed (stock ledger) and simulated bottleneck shifts that point at it.
 */
export function createTraceRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(PERMISSIONS.VIEW_DASHBOARDS));

  router.get('/:batchId', validate({ params: batchParamsSchema }), async (req, res) => {
    const batch = await Batch.scoped(req.plantScope).findById(req.valid.params.batchId).lean();
    if (!batch) throw notFound('Batch not found');
    const [order, product, line, inspections, movements, shifts] = await Promise.all([
      ProductionOrder.findById(batch.orderId).populate('createdBy', 'name').lean(),
      Product.findById(batch.productId).lean(),
      loadLineDto(req.plantScope, batch.lineId).catch(() => null),
      QcInspection.find({ batchId: batch._id })
        .sort({ inspectedAt: -1, attempt: -1 })
        .populate('inspectorId', 'name')
        .lean(),
      StockMovement.find({ orderId: batch.orderId }).sort({ createdAt: 1 }).lean(),
      BottleneckShift.find({ 'source.model': 'Batch', 'source.id': batch._id })
        .sort({ createdAt: -1, sec: 1 })
        .limit(20)
        .lean(),
    ]);
    const items = await InventoryItem.find(
      { _id: { $in: [...new Set(movements.map((m) => String(m.itemId)))] } },
      { sku: 1, name: 1 },
    ).lean();
    const itemById = new Map(items.map((i) => [String(i._id), i]));

    // Units with their attempts in order; the final result is the last attempt's.
    const units = new Map();
    for (const i of [...inspections].reverse()) {
      if (!units.has(i.unitId)) units.set(i.unitId, []);
      units.get(i.unitId).push(toInspectionDto(i));
    }
    const unitList = [...units]
      .map(([unitId, attempts]) => ({ unitId, final: attempts.at(-1).result, attempts }))
      .sort((a, b) => (a.attempts.at(-1).inspectedAt < b.attempts.at(-1).inspectedAt ? 1 : -1));

    const snap = line ? lineToScenarioConfig(line) : null;
    res.json({
      batch: toBatchDto(batch),
      order: order ? toOrderDto(order) : null,
      product: product && {
        id: String(product._id),
        name: product.name,
        sku: product.sku,
        type: product.type,
        container: product.container,
        qcLimits: product.qcLimits ?? {},
      },
      line: line && { id: line.id, name: line.name },
      path: (snap?.config?.stations ?? []).map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        type: s.type,
      })),
      qc: { ...toBatchDto(batch).qc, rejectRate: await batchRejectRate(batch._id) },
      units: unitList.slice(0, TRACE_UNIT_LIMIT),
      unitsTruncated: unitList.length > TRACE_UNIT_LIMIT,
      packaging: movements.map((m) =>
        toMovementDto({ ...m, itemId: itemById.get(String(m.itemId)) ?? m.itemId }),
      ),
      shifts: shifts.map((s) => ({
        id: String(s._id),
        runId: String(s.runId),
        t: s.sec,
        summary: s.summary,
        cause: s.cause,
      })),
    });
  });

  return router;
}

import { Router } from 'express';
import {
  OEE_WORLD_CLASS,
  PERMISSIONS,
  addDays,
  analyticsQuerySchema,
  auditListQuerySchema,
  createProductionLogSchema,
  createReportSchema,
  dayToDate,
  idParamsSchema,
  objectIdSchema,
  productionDraftQuerySchema,
  productionLogListQuerySchema,
  reportListQuerySchema,
  updateProductionLogSchema,
} from '@factoryflow/shared';
import { z } from 'zod';
import { notFound } from '../errors.js';
import { openFile } from '../lib/gridfs.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  AuditLog,
  Plant,
  ProductionLog,
  Report,
  User,
  toProductionLogDto,
  toReportDto,
} from '../models/index.js';
import { oeeSummary, previousTotals } from '../services/analytics.js';
import {
  createProductionLog,
  productionDraft,
  updateProductionLog,
} from '../services/production.js';
import { REPORTS_BUCKET, generateReport, sendWeeklyReports } from '../services/reports.js';

export const PRODUCTION_LOGS_MOUNT = '/production-logs';
export const ANALYTICS_MOUNT = '/analytics';
export const REPORTS_MOUNT = '/reports';
export const AUDIT_MOUNT = '/audit';

const P = PERMISSIONS;
/** Who records a shift's output: the people who run the line (admin, plant manager, operator). */
export const LOG_PRODUCTION = [P.MANAGE_ORDERS, P.RUN_SIMULATIONS];

const dayRange = (field, from, to) =>
  from || to
    ? {
        [field]: {
          ...(from && { $gte: dayToDate(from) }),
          ...(to && { $lte: dayToDate(to) }),
        },
      }
    : {};

/** Shift production logs (module 12): the record OEE is computed from. */
export function createProductionLogsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(P.VIEW_DASHBOARDS));

  router.get('/', validate({ query: productionLogListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, lineId, shift, from, to, plantId } = req.valid.query;
    const filter = {
      ...(lineId && { lineId }),
      ...(shift && { shift }),
      ...dayRange('date', from, to),
      ...(q && { $or: [{ productName: containsRegex(q) }, { notes: containsRegex(q) }] }),
    };
    res.json(
      await paginate(ProductionLog.scoped(req.plantScope, { plantId }), {
        filter,
        sort,
        limit,
        cursor,
        map: toProductionLogDto,
      }),
    );
  });

  router.get(
    '/draft',
    requireRole(...LOG_PRODUCTION),
    validate({ query: productionDraftQuerySchema }),
    async (req, res) => {
      res.json({ draft: await productionDraft(req.plantScope, req.valid.query) });
    },
  );

  router.post(
    '/',
    requireRole(...LOG_PRODUCTION),
    validate({ body: createProductionLogSchema }),
    async (req, res) => {
      res.status(201).json({ log: await createProductionLog(req, req.valid.body) });
    },
  );

  router.patch(
    '/:id',
    requireRole(...LOG_PRODUCTION),
    validate({ params: idParamsSchema, body: updateProductionLogSchema }),
    async (req, res) => {
      res.json({ log: await updateProductionLog(req, req.valid.params.id, req.valid.body) });
    },
  );

  return router;
}

/** OEE analytics (module 12): one aggregation per request, see services/analytics.js. */
export function createAnalyticsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(P.VIEW_DASHBOARDS));

  router.get('/oee', validate({ query: analyticsQuerySchema }), async (req, res) => {
    const [summary, previous] = await Promise.all([
      oeeSummary(req.plantScope, req.valid.query),
      previousTotals(req.plantScope, req.valid.query),
    ]);
    res.json({ ...summary, previous, target: OEE_WORLD_CLASS });
  });

  return router;
}

/** Reports (module 18): PDF and Excel files kept in GridFS; the weekly email. */
export function createReportsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(P.VIEW_DASHBOARDS));

  router.get('/', validate({ query: reportListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, type, lineId, plantId } = req.valid.query;
    const page = await paginate(Report.scoped(req.plantScope, { plantId }), {
      filter: {
        ...(type && { type }),
        ...(lineId && { lineId }),
        ...(q && { title: containsRegex(q) }),
      },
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
        toReportDto({ ...r, createdBy: r.createdBy ? byId.get(String(r.createdBy)) : null }),
      ),
      nextCursor: page.nextCursor,
    });
  });

  router.post('/', validate({ body: createReportSchema }), async (req, res) => {
    const { report } = await generateReport(req.plantScope, req.valid.body, {
      actorId: req.user.id,
    });
    const creator = await User.findById(req.user.id, { name: 1 }).lean();
    res.status(201).json({ report: toReportDto({ ...report.toObject(), createdBy: creator }) });
  });

  router.post(
    '/weekly/send',
    requireRole(P.MANAGE_ORDERS),
    validate({ body: z.object({ plantId: objectIdSchema.optional() }).optional() }),
    async (req, res) => {
      const plantId = req.plantScope.assign(req.valid.body?.plantId);
      res.json({ sent: await sendWeeklyReports({ plantId }) });
    },
  );

  router.get('/:id/download', validate({ params: idParamsSchema }), async (req, res, next) => {
    const report = await Report.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!report) throw notFound('Report not found');
    res.set({
      'Content-Type': report.contentType,
      'Content-Length': String(report.size),
      'Content-Disposition': `attachment; filename="${report.fileName}"`,
      'Cache-Control': 'private, no-store',
    });
    const stream = openFile(REPORTS_BUCKET, report.fileId);
    stream.on('error', (err) => (res.headersSent ? res.destroy(err) : next(err)));
    stream.pipe(res);
  });

  return router;
}

/**
 * The audit log (module 18): every configuration change, newest first, with cursor pagination,
 * filters and text search over summaries and actions. Admins see every plant; plant managers
 * their own.
 */
export function createAuditRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(P.VIEW_AUDIT));

  router.get('/', validate({ query: auditListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, action, entityType, userId, from, to, plantId } =
      req.valid.query;
    const filter = {
      ...(action && { action }),
      ...(entityType && { entityType }),
      ...(userId && { userId }),
      ...(from || to
        ? {
            createdAt: {
              ...(from && { $gte: dayToDate(from) }),
              ...(to && { $lt: dayToDate(addDays(to, 1)) }),
            },
          }
        : {}),
      ...(q && { $text: { $search: q } }),
    };
    const page = await paginate(AuditLog.scoped(req.plantScope, { plantId }), {
      filter,
      sort,
      limit,
      cursor,
      collation: q ? null : undefined,
    });
    const ids = (key) => [
      ...new Set(
        page.data
          .map((e) => e[key])
          .filter(Boolean)
          .map(String),
      ),
    ];
    const [users, plants] = await Promise.all([
      User.find({ _id: { $in: ids('userId') } }, { name: 1, email: 1, role: 1 }).lean(),
      Plant.find({ _id: { $in: ids('plantId') } }, { name: 1 }).lean(),
    ]);
    const userById = new Map(users.map((u) => [String(u._id), u]));
    const plantById = new Map(plants.map((p) => [String(p._id), p]));
    res.json({
      data: page.data.map((e) => {
        const u = e.userId ? userById.get(String(e.userId)) : null;
        const p = e.plantId ? plantById.get(String(e.plantId)) : null;
        return {
          id: String(e._id),
          at: e.createdAt.toISOString(),
          action: e.action,
          entityType: e.entityType,
          entityId: e.entityId ? String(e.entityId) : null,
          summary: e.summary ?? '',
          before: e.before ?? null,
          after: e.after ?? null,
          user: u ? { id: String(u._id), name: u.name, email: u.email, role: u.role } : null,
          plant: p ? { id: String(p._id), name: p.name } : null,
          requestId: e.requestId ?? null,
          ip: e.ip ?? null,
        };
      }),
      nextCursor: page.nextCursor,
    });
  });

  /** The values the filters offer: actions, entity types and people that appear in the log. */
  router.get('/facets', async (req, res) => {
    const where = AuditLog.scoped(req.plantScope).filter({});
    const [actions, entityTypes, userIds] = await Promise.all([
      AuditLog.distinct('action', where),
      AuditLog.distinct('entityType', where),
      AuditLog.distinct('userId', where),
    ]);
    const users = await User.find({ _id: { $in: userIds.filter(Boolean) } }, { name: 1 })
      .sort({ name: 1 })
      .lean();
    res.json({
      actions: actions.sort(),
      entityTypes: entityTypes.sort(),
      users: users.map((u) => ({ id: String(u._id), name: u.name })),
    });
  });

  return router;
}

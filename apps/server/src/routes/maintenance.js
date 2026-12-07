import { Router } from 'express';
import {
  PERMISSIONS,
  createWorkOrderSchema,
  idParamsSchema,
  moveWorkOrderSchema,
  notificationListQuerySchema,
  reportBreakdownSchema,
  updateWorkOrderSchema,
  workOrderListQuerySchema,
} from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  Notification,
  User,
  WorkOrder,
  toNotificationDto,
  toWorkOrderDto,
} from '../models/index.js';
import {
  OPEN_WORK_ORDER_STATUSES,
  createWorkOrder,
  machineBoard,
  moveWorkOrder,
  planPreventive,
  preventiveSchedule,
  reportBreakdown,
  technicians,
} from '../services/maintenance.js';
import { unreadCounts } from '../services/notify.js';

export const WORK_ORDERS_MOUNT = '/work-orders';
export const MAINTENANCE_MOUNT = '/maintenance';
export const NOTIFICATIONS_MOUNT = '/notifications';

const DAY = 86_400_000;

/**
 * Work orders (module 16). Reading and changing need handleMaintenance (admin, plant manager,
 * maintenance tech). Moves carry the version (409 with the current work order when stale).
 */
export function createWorkOrdersRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(PERMISSIONS.HANDLE_MAINTENANCE));

  const load = async (req, id = req.valid.params.id) => {
    const wo = await WorkOrder.scoped(req.plantScope)
      .findById(id)
      .populate('assigneeId', 'name')
      .lean();
    if (!wo) throw notFound('Work order not found');
    return wo;
  };

  router.get('/', validate({ query: workOrderListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, status, kind, assigneeId, machineId, lineId, board, plantId } =
      req.valid.query;
    const filter = {
      ...(lineId && { lineId }),
      ...(status && { status }),
      ...(kind && { kind }),
      ...(assigneeId && { assigneeId }),
      ...(machineId && { machineId }),
      ...(board && {
        $or: [
          { status: { $in: OPEN_WORK_ORDER_STATUSES } },
          { status: 'done', doneAt: { $gte: new Date(Date.now() - 7 * DAY) } },
        ],
      }),
      ...(q && {
        $and: [
          {
            $or: [
              { code: containsRegex(q) },
              { title: containsRegex(q) },
              { machineCode: containsRegex(q) },
            ],
          },
        ],
      }),
    };
    const page = await paginate(WorkOrder.scoped(req.plantScope, { plantId }), {
      filter,
      sort,
      limit,
      cursor,
    });
    const users = await User.find(
      { _id: { $in: page.data.map((w) => w.assigneeId).filter(Boolean) } },
      { name: 1 },
    ).lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    res.json({
      data: page.data.map((w) =>
        toWorkOrderDto({ ...w, assigneeId: byId.get(String(w.assigneeId)) ?? w.assigneeId }),
      ),
      nextCursor: page.nextCursor,
    });
  });

  router.post('/', validate({ body: createWorkOrderSchema }), async (req, res) => {
    const wo = await createWorkOrder(req, req.valid.body);
    res.status(201).json({ workOrder: toWorkOrderDto(await load(req, wo._id)) });
  });

  router.get('/:id', validate({ params: idParamsSchema }), async (req, res) => {
    res.json({ workOrder: toWorkOrderDto(await load(req)) });
  });

  router.patch(
    '/:id',
    validate({ params: idParamsSchema, body: updateWorkOrderSchema }),
    async (req, res) => {
      const { version, ...changes } = req.valid.body;
      const wo = await WorkOrder.scoped(req.plantScope).findById(req.valid.params.id);
      if (!wo) throw notFound('Work order not found');
      if (wo.version !== version) {
        throw conflict('This work order was changed by someone else', {
          current: toWorkOrderDto(await load(req)),
        });
      }
      if (['done', 'cancelled'].includes(wo.status))
        throw conflict(`The work order is ${wo.status}`);
      Object.assign(wo, changes);
      wo.version += 1;
      await wo.save();
      res.json({ workOrder: toWorkOrderDto(await load(req)) });
    },
  );

  /** Drag on the board: status, and maybe the technician or the resolution. */
  router.post(
    '/:id/move',
    validate({ params: idParamsSchema, body: moveWorkOrderSchema }),
    async (req, res) => {
      const wo = await moveWorkOrder(req, req.valid.params.id, req.valid.body);
      res.json({ workOrder: toWorkOrderDto(wo) });
    },
  );

  return router;
}

/**
 * Maintenance views (module 16): machine status (anyone can report a breakdown), technicians
 * and their load, and the preventive plan.
 */
export function createMaintenanceRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canMaintain = requireRole(PERMISSIONS.HANDLE_MAINTENANCE);

  router.get('/machines', canView, async (req, res) => {
    res.json({ data: await machineBoard(req.plantScope) });
  });

  /** Report a machine down (operators, QC, anyone on the floor). */
  router.post(
    '/machines/:id/breakdown',
    canView,
    validate({ params: idParamsSchema, body: reportBreakdownSchema }),
    async (req, res) => {
      const m = await reportBreakdown(req, req.valid.params.id, req.valid.body.reason);
      res
        .status(202)
        .json({ machine: { id: String(m._id), status: m.state.status, since: m.state.since } });
    },
  );

  router.get('/technicians', canMaintain, async (req, res) => {
    res.json({ data: await technicians(req.plantScope) });
  });

  router.get('/preventive', canMaintain, async (req, res) => {
    res.json({ data: await preventiveSchedule(req.plantScope) });
  });

  /** Create the preventive work orders due within a day (the daily job does the same). */
  router.post('/preventive/plan', canMaintain, async (req, res) => {
    const created = await planPreventive({
      plantId: req.plantScope.all ? null : req.plantScope.plantId,
      actorId: req.user.id,
    });
    res.status(201).json({ created: created.map((w) => toWorkOrderDto(w.toObject())) });
  });

  return router;
}

/** In-app notifications (module 17): your own only. */
export function createNotificationsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config));

  router.get('/', validate({ query: notificationListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, unread } = req.valid.query;
    const page = await paginate(Notification, {
      filter: { userId: req.user.id, ...(unread && { read: false }) },
      sort,
      limit,
      cursor,
      map: toNotificationDto,
    });
    res.json({ ...page, unread: await unreadCounts(req.user.id) });
  });

  router.get('/unread-count', async (req, res) => {
    res.json({ unread: await unreadCounts(req.user.id) });
  });

  router.post('/:id/read', validate({ params: idParamsSchema }), async (req, res) => {
    const n = await Notification.findOneAndUpdate(
      { _id: req.valid.params.id, userId: req.user.id },
      { $set: { read: true, readAt: new Date() } },
      { returnDocument: 'after' },
    ).lean();
    if (!n) throw notFound('Notification not found');
    res.json({ notification: toNotificationDto(n), unread: await unreadCounts(req.user.id) });
  });

  router.post('/read-all', async (req, res) => {
    const r = await Notification.updateMany(
      { userId: req.user.id, read: false },
      { $set: { read: true, readAt: new Date() } },
    );
    res.json({ marked: r.modifiedCount, unread: await unreadCounts(req.user.id) });
  });

  return router;
}

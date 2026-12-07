import { Router } from 'express';
import mongoose from 'mongoose';
import {
  ORDER_STATUSES,
  PERMISSIONS,
  createOrderSchema,
  idParamsSchema,
  orderListQuerySchema,
  scheduleOrderSchema,
  updateOrderSchema,
} from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Batch, Product, ProductionOrder, toOrderDto } from '../models/index.js';
import { diff, writeAudit } from '../services/audit.js';
import { completeOrder, releaseOrder, reserveOrder } from '../services/inventory.js';
import {
  nextOrderCode,
  productForOrder,
  scheduleOrder,
  unscheduleOrder,
} from '../services/planning.js';

export const ORDERS_MOUNT = '/orders';

const auditFields = (o) => ({
  quantity: o.quantity,
  dueDate: o.dueDate,
  priority: o.priority,
  notes: o.notes,
  status: o.status,
});

/**
 * Production orders (module 10). Reading needs viewDashboards; creating, editing, scheduling,
 * reserving packaging and completing need manageOrders. Create, edit and delete are audited.
 */
export function createOrdersRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canManage = requireRole(PERMISSIONS.MANAGE_ORDERS);

  const load = async (req, id = req.valid.params.id) => {
    const order = await ProductionOrder.scoped(req.plantScope)
      .findById(id)
      .populate('createdBy', 'name')
      .lean();
    if (!order) throw notFound('Order not found');
    return order;
  };

  router.get('/', canView, validate({ query: orderListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, status, productId, lineId, plantId } = req.valid.query;
    const and = [];
    if (lineId) {
      // The line's orders, and drafts not yet on a line whose product is made there.
      const products = await Product.scoped(req.plantScope).distinct('_id', { lineIds: lineId });
      and.push({ $or: [{ lineId }, { lineId: null, productId: { $in: products } }] });
    }
    if (q) and.push({ $or: [{ code: containsRegex(q) }, { productName: containsRegex(q) }] });
    const filter = {
      ...(status && { status }),
      ...(productId && { productId }),
      ...(and.length && { $and: and }),
    };
    res.json(
      await paginate(ProductionOrder.scoped(req.plantScope, { plantId }), {
        filter,
        sort,
        limit,
        cursor,
        map: toOrderDto,
      }),
    );
  });

  router.post('/', canManage, validate({ body: createOrderSchema }), async (req, res) => {
    const { plantId, productId, ...fields } = req.valid.body;
    const plant = req.plantScope.assign(plantId);
    const product = await productForOrder(req, productId, plant);
    let order;
    for (let attempt = 0; attempt < 5 && !order; attempt++) {
      try {
        await mongoose.connection.transaction(async (session) => {
          [order] = await ProductionOrder.create(
            [
              {
                ...fields,
                plantId: plant,
                code: await nextOrderCode(plant),
                productId,
                productName: product.name,
                productSku: product.sku,
                productType: product.type,
                createdBy: req.user.id,
              },
            ],
            { session },
          );
          await writeAudit(
            req,
            {
              action: 'order.create',
              entityType: 'order',
              entityId: order._id,
              plantId: order.plantId,
              summary: `${req.user.email} created ${order.code}: ${order.quantity} × ${product.name}`,
              after: auditFields(order),
            },
            { session },
          );
        });
      } catch (err) {
        order = null;
        if (err?.code !== 11000) throw err; // two orders took the same code: try the next one
      }
    }
    if (!order) throw conflict('Could not allocate an order code; try again');
    res.status(201).json({ order: toOrderDto(await load(req, order._id)) });
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    const order = await load(req);
    const batches = await Batch.find({ orderId: order._id }).sort({ createdAt: 1 }).lean();
    res.json({
      order: toOrderDto(order),
      batches: batches.map((b) => ({
        id: String(b._id),
        code: b.code,
        lineId: String(b.lineId),
        status: b.status,
        start: b.start,
        end: b.end,
      })),
    });
  });

  router.patch(
    '/:id',
    canManage,
    validate({ params: idParamsSchema, body: updateOrderSchema }),
    async (req, res) => {
      const { version, ...changes } = req.valid.body;
      await mongoose.connection.transaction(async (session) => {
        const order = await ProductionOrder.scoped(req.plantScope)
          .findById(req.valid.params.id)
          .session(session);
        if (!order) throw notFound('Order not found');
        if (order.version !== version) {
          throw conflict('This order was changed by someone else', {
            current: toOrderDto(order.toObject()),
          });
        }
        if (order.status !== ORDER_STATUSES.DRAFT) {
          throw conflict('Only a draft order can be edited; unschedule it first');
        }
        const before = auditFields(order);
        Object.assign(order, changes);
        order.version += 1;
        await order.save({ session });
        await writeAudit(
          req,
          {
            action: 'order.update',
            entityType: 'order',
            entityId: order._id,
            plantId: order.plantId,
            summary: `${req.user.email} edited ${order.code}`,
            ...diff(before, auditFields(order)),
          },
          { session },
        );
      });
      res.json({ order: toOrderDto(await load(req)) });
    },
  );

  router.delete('/:id', canManage, validate({ params: idParamsSchema }), async (req, res) => {
    await mongoose.connection.transaction(async (session) => {
      const order = await ProductionOrder.scoped(req.plantScope)
        .findById(req.valid.params.id)
        .session(session)
        .lean();
      if (!order) throw notFound('Order not found');
      if (order.status !== ORDER_STATUSES.DRAFT || order.reservation?.status !== 'none') {
        throw conflict(
          'Only a draft order without reserved packaging can be deleted; cancel it instead',
        );
      }
      await ProductionOrder.deleteOne({ _id: order._id }, { session });
      await writeAudit(
        req,
        {
          action: 'order.delete',
          entityType: 'order',
          entityId: order._id,
          plantId: order.plantId,
          summary: `${req.user.email} deleted ${order.code}`,
          before: auditFields(order),
        },
        { session },
      );
    });
    res.status(204).end();
  });

  const action = (path, fn, status = 200) =>
    router.post(
      `/:id/${path}`,
      canManage,
      validate({ params: idParamsSchema }),
      async (req, res) => {
        await fn(req);
        res.status(status).json({ order: toOrderDto(await load(req)) });
      },
    );

  router.post(
    '/:id/schedule',
    canManage,
    validate({ params: idParamsSchema, body: scheduleOrderSchema }),
    async (req, res) => {
      await scheduleOrder(req, req.valid.params.id, req.valid.body.lineId);
      res.json({ order: toOrderDto(await load(req)) });
    },
  );
  router.delete(
    '/:id/schedule',
    canManage,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      await unscheduleOrder(req, req.valid.params.id);
      res.json({ order: toOrderDto(await load(req)) });
    },
  );
  action('cancel', (req) => unscheduleOrder(req, req.valid.params.id, { cancel: true }));
  action('reserve', (req) => reserveOrder(req, req.valid.params.id));
  action('release', (req) => releaseOrder(req, req.valid.params.id));
  action('complete', (req) => completeOrder(req, req.valid.params.id));

  return router;
}

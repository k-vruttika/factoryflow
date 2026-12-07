import { Router } from 'express';
import mongoose from 'mongoose';
import {
  MOVEMENT_TYPES,
  PERMISSIONS,
  adjustmentSchema,
  createItemSchema,
  idParamsSchema,
  itemListQuerySchema,
  movementListQuerySchema,
  receiptSchema,
  suggestedReorder,
  updateItemSchema,
} from '@factoryflow/shared';
import { badRequest, conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  InventoryItem,
  Product,
  StockMovement,
  toItemDto,
  toMovementDto,
} from '../models/index.js';
import { diff, writeAudit } from '../services/audit.js';
import { announceLowStock, moveStock } from '../services/inventory.js';

export const INVENTORY_MOUNT = '/inventory';
export const STOCK_MOVEMENTS_MOUNT = '/stock-movements';

const LOW = { $expr: { $lte: [{ $subtract: ['$stock', '$reserved'] }, '$reorderLevel'] } };

const auditFields = (i) => ({
  name: i.name,
  category: i.category,
  unit: i.unit,
  reorderLevel: i.reorderLevel,
  reorderQty: i.reorderQty,
  unitCostPaise: i.unitCostPaise,
  supplier: i.supplier,
  usage: (i.usage ?? []).map((u) => ({ productId: String(u.productId), perUnit: u.perUnit })),
});

/** Every product named in `usage` must exist in the item's plant. */
async function checkUsage(usage, plantId) {
  if (!usage?.length) return;
  const ids = usage.map((u) => u.productId);
  const found = await Product.countDocuments({ _id: { $in: ids }, plantId });
  if (found !== ids.length) {
    throw badRequest('Unknown product in usage', [{ path: ['usage'], message: 'Unknown product' }]);
  }
}

/**
 * Packaging inventory (module 11). Reading needs viewDashboards; items, receipts and
 * adjustments need manageOrders. Item create, edit and delete are audited; every stock change
 * is in the ledger (/stock-movements).
 */
export function createInventoryRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canManage = requireRole(PERMISSIONS.MANAGE_ORDERS);

  const audited = (req, item, action, verb, change, session) =>
    writeAudit(
      req,
      {
        action,
        entityType: 'inventoryItem',
        entityId: item._id,
        plantId: item.plantId,
        summary: `${req.user.email} ${verb} ${item.sku}`,
        ...change,
      },
      { session },
    );

  router.get('/', canView, validate({ query: itemListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, category, low, productId, lineId, plantId } = req.valid.query;
    // A line: the items any of its products use.
    const lineProducts = lineId
      ? await Product.scoped(req.plantScope).distinct('_id', { lineIds: lineId })
      : null;
    const filter = {
      ...(category && { category }),
      ...(productId && { 'usage.productId': productId }),
      ...(lineProducts && { 'usage.productId': { $in: lineProducts } }),
      ...(low && LOW),
      ...(q && { $or: [{ name: containsRegex(q) }, { sku: containsRegex(q) }] }),
    };
    res.json(
      await paginate(InventoryItem.scoped(req.plantScope, { plantId }), {
        filter,
        sort,
        limit,
        cursor,
        map: toItemDto,
      }),
    );
  });

  /** Items at or below their reorder level, with a suggested order quantity and its cost. */
  router.get('/reorder-list', canView, async (req, res) => {
    const items = await InventoryItem.scoped(req.plantScope).find(LOW).sort({ name: 1 }).lean();
    const data = items.map((i) => {
      const qty = suggestedReorder(i);
      return { item: toItemDto(i), suggestedQty: qty, costPaise: qty * (i.unitCostPaise ?? 0) };
    });
    res.json({ data, totalCostPaise: data.reduce((a, r) => a + r.costPaise, 0) });
  });

  router.post('/', canManage, validate({ body: createItemSchema }), async (req, res) => {
    const { plantId, stock, ...fields } = req.valid.body;
    const plant = req.plantScope.assign(plantId);
    await checkUsage(fields.usage, plant);
    let item;
    try {
      await mongoose.connection.transaction(async (session) => {
        [item] = await InventoryItem.create([{ ...fields, plantId: plant, stock: 0 }], { session });
        if (stock > 0) {
          await StockMovement.create(
            [
              {
                plantId: plant,
                itemId: item._id,
                type: MOVEMENT_TYPES.RECEIPT,
                quantity: stock,
                stockAfter: stock,
                reservedAfter: 0,
                note: 'Opening stock',
                by: req.user.id,
              },
            ],
            { session },
          );
          await InventoryItem.updateOne({ _id: item._id }, { $set: { stock } }, { session });
          item.stock = stock;
        }
        await audited(
          req,
          item,
          'inventory.create',
          'added item',
          { after: auditFields(item) },
          session,
        );
      });
    } catch (err) {
      if (err?.code === 11000) throw conflict(`SKU ${fields.sku} is already used`);
      throw err;
    }
    const saved = await InventoryItem.findById(item._id).lean();
    announceLowStock([saved]);
    res.status(201).json({ item: toItemDto(saved) });
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    const item = await InventoryItem.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!item) throw notFound('Item not found');
    res.json({ item: toItemDto(item) });
  });

  router.patch(
    '/:id',
    canManage,
    validate({ params: idParamsSchema, body: updateItemSchema }),
    async (req, res) => {
      const { version, ...changes } = req.valid.body;
      let item;
      await mongoose.connection.transaction(async (session) => {
        item = await InventoryItem.scoped(req.plantScope)
          .findById(req.valid.params.id)
          .session(session);
        if (!item) throw notFound('Item not found');
        if (item.version !== version) {
          throw conflict('This item was changed by someone else', {
            current: toItemDto(item.toObject()),
          });
        }
        if (changes.usage) await checkUsage(changes.usage, item.plantId);
        const before = auditFields(item);
        Object.assign(item, changes);
        item.version += 1;
        await item.save({ session });
        await audited(
          req,
          item,
          'inventory.update',
          'edited item',
          diff(before, auditFields(item)),
          session,
        );
      });
      const saved = await InventoryItem.findById(item._id).lean();
      announceLowStock([saved]);
      res.json({ item: toItemDto(saved) });
    },
  );

  router.delete('/:id', canManage, validate({ params: idParamsSchema }), async (req, res) => {
    await mongoose.connection.transaction(async (session) => {
      const item = await InventoryItem.scoped(req.plantScope)
        .findById(req.valid.params.id)
        .session(session)
        .lean();
      if (!item) throw notFound('Item not found');
      if (item.reserved > 0) throw conflict('Release the reservations of this item first');
      await InventoryItem.deleteOne({ _id: item._id }, { session });
      await audited(
        req,
        item,
        'inventory.delete',
        'deleted item',
        { before: auditFields(item) },
        session,
      );
    });
    res.status(204).end();
  });

  router.post(
    '/:id/receipts',
    canManage,
    validate({ params: idParamsSchema, body: receiptSchema }),
    async (req, res) => {
      const { quantity, note } = req.valid.body;
      const item = await moveStock(req, req.valid.params.id, {
        type: MOVEMENT_TYPES.RECEIPT,
        quantity,
        note: note || 'Received',
      });
      res.status(201).json({ item: toItemDto(item) });
    },
  );

  router.post(
    '/:id/adjustments',
    canManage,
    validate({ params: idParamsSchema, body: adjustmentSchema }),
    async (req, res) => {
      const { quantity, reason } = req.valid.body;
      const item = await moveStock(req, req.valid.params.id, {
        type: MOVEMENT_TYPES.ADJUSTMENT,
        quantity,
        note: reason,
      });
      res.status(201).json({ item: toItemDto(item) });
    },
  );

  return router;
}

/** The stock ledger, newest first (cursor pagination). */
export function createStockMovementsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope, requireRole(PERMISSIONS.VIEW_DASHBOARDS));
  router.get('/', validate({ query: movementListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, itemId, orderId, type, plantId } = req.valid.query;
    const page = await paginate(StockMovement.scoped(req.plantScope, { plantId }), {
      filter: { ...(itemId && { itemId }), ...(orderId && { orderId }), ...(type && { type }) },
      sort,
      limit,
      cursor,
    });
    const ids = [...new Set(page.data.map((m) => String(m.itemId)))];
    const items = await InventoryItem.find({ _id: { $in: ids } }, { sku: 1, name: 1 }).lean();
    const byId = new Map(items.map((i) => [String(i._id), i]));
    res.json({
      data: page.data.map((m) =>
        toMovementDto({ ...m, itemId: byId.get(String(m.itemId)) ?? m.itemId }),
      ),
      nextCursor: page.nextCursor,
    });
  });
  return router;
}

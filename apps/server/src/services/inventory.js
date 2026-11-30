import mongoose from 'mongoose';
import {
  MOVEMENT_TYPES,
  ORDER_STATUSES,
  RESERVATION_STATUSES,
  SOCKET_EVENTS,
  availableOf,
  isLowStock,
  requirementsFor,
} from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import {
  Batch,
  InventoryItem,
  ProductionOrder,
  StockMovement,
  toItemDto,
} from '../models/index.js';
import { publishToPlant } from '../realtime/bus.js';
import { notifySoon } from './notify.js';

/**
 * Change one item's stock and reservations and write the ledger row, inside `session`.
 * The update is conditional: stock and reserved stay ≥ 0 and reserved never exceeds stock, so
 * two orders racing for the last bottles cannot both win. Returns the updated item, or null
 * when the guard fails (not enough stock).
 */
export async function applyMovement(
  session,
  req,
  item,
  { type, quantity = 0, reservedChange = 0, order = null, note = '' },
) {
  const guard = {
    $expr: {
      $and: [
        { $gte: [{ $add: ['$stock', quantity] }, 0] },
        { $gte: [{ $add: ['$reserved', reservedChange] }, 0] },
        {
          $gte: [{ $add: ['$stock', quantity] }, { $add: ['$reserved', reservedChange] }],
        },
      ],
    },
  };
  const updated = await InventoryItem.findOneAndUpdate(
    { _id: item._id, ...guard },
    { $inc: { stock: quantity, reserved: reservedChange, version: 1 } },
    { session, returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  await StockMovement.create(
    [
      {
        plantId: updated.plantId,
        itemId: updated._id,
        orderId: order?._id ?? null,
        orderCode: order?.code ?? null,
        type,
        quantity,
        reservedChange,
        stockAfter: updated.stock,
        reservedAfter: updated.reserved,
        note,
        by: req.user.id,
      },
    ],
    { session },
  );
  return updated;
}

/** Tell the plant about items that are at or below their reorder level after a change. */
export function announceLowStock(items) {
  for (const item of items) {
    if (item && isLowStock(item)) {
      const dto = toItemDto(item);
      publishToPlant(item.plantId, SOCKET_EVENTS.INVENTORY_LOW_STOCK, { item: dto });
      // Plant managers, once per item per day (module 17).
      notifySoon({
        type: 'inventory.lowStock',
        plantId: item.plantId,
        title: `Low stock: ${item.name}`,
        body: `${dto.available.toLocaleString('en-IN')} ${item.unit} available, reorder level ${item.reorderLevel.toLocaleString('en-IN')}.`,
        link: '/inventory?tab=reorder',
        dedupeKey: `lowStock:${item._id}:${new Date().toISOString().slice(0, 10)}`,
      });
    }
  }
}

const loadOrder = async (req, id, session) => {
  const order = await ProductionOrder.scoped(req.plantScope).findById(id).session(session);
  if (!order) throw notFound('Order not found');
  return order;
};

/**
 * Reserve all packaging of an order, or none (SYNOPSIS 8.2: multi-document transaction).
 * A shortage of any item aborts the transaction; the 409 lists every short item.
 */
export async function reserveOrder(req, orderId) {
  const touched = [];
  await mongoose.connection.transaction(async (session) => {
    touched.length = 0;
    const order = await loadOrder(req, orderId, session);
    if ([ORDER_STATUSES.COMPLETED, ORDER_STATUSES.CANCELLED].includes(order.status)) {
      throw conflict(`The order is ${order.status}`);
    }
    if (order.reservation.status !== RESERVATION_STATUSES.NONE) {
      throw conflict('Packaging is already reserved for this order');
    }
    const items = await InventoryItem.find({
      plantId: order.plantId,
      'usage.productId': order.productId,
    })
      .session(session)
      .lean();
    const needs = requirementsFor(items, order.productId, order.quantity);
    if (needs.length === 0) {
      throw conflict(`No packaging is set up for ${order.productName}. Add it in Inventory first.`);
    }
    const shortages = [];
    for (const { itemId, need } of needs) {
      const item = items.find((i) => String(i._id) === itemId);
      const updated = await applyMovement(session, req, item, {
        type: MOVEMENT_TYPES.RESERVATION,
        reservedChange: need,
        order,
        note: `Reserved for ${order.code}`,
      });
      if (updated) touched.push(updated);
      else
        shortages.push({
          itemId,
          sku: item.sku,
          name: item.name,
          need,
          available: availableOf(item),
        });
    }
    if (shortages.length) {
      throw conflict(
        `Not enough packaging for ${order.code}: ${shortages.map((s) => `${s.name} (need ${s.need}, ${s.available} available)`).join('; ')}. Nothing was reserved.`,
        { shortages },
      );
    }
    order.reservation = {
      status: RESERVATION_STATUSES.RESERVED,
      at: new Date(),
      lines: needs.map((n) => ({ itemId: n.itemId, quantity: n.need })),
    };
    order.version += 1;
    await order.save({ session });
  });
  announceLowStock(touched);
  return ProductionOrder.findById(orderId).lean();
}

/** Give an order's reserved packaging back (cancel, or the plan changed). */
export async function releaseOrder(req, orderId, { session: outer } = {}) {
  const run = async (session) => {
    const order = await loadOrder(req, orderId, session);
    if (order.reservation.status !== RESERVATION_STATUSES.RESERVED) {
      throw conflict('Nothing is reserved for this order');
    }
    for (const line of order.reservation.lines) {
      const updated = await applyMovement(
        session,
        req,
        { _id: line.itemId },
        {
          type: MOVEMENT_TYPES.RELEASE,
          reservedChange: -line.quantity,
          order,
          note: `Released from ${order.code}`,
        },
      );
      if (!updated) throw conflict('The reservation no longer matches the stock; reload');
    }
    order.reservation = { status: RESERVATION_STATUSES.NONE, at: null, lines: [] };
    order.version += 1;
    await order.save({ session });
  };
  if (outer) await run(outer);
  else await mongoose.connection.transaction(run);
  return ProductionOrder.findById(orderId).lean();
}

/**
 * The order was produced: its reserved packaging is consumed (stock and reservation go down
 * together), its batch is done and the order completed, in one transaction.
 */
export async function completeOrder(req, orderId) {
  const touched = [];
  await mongoose.connection.transaction(async (session) => {
    touched.length = 0;
    const order = await loadOrder(req, orderId, session);
    if (order.status !== ORDER_STATUSES.SCHEDULED) {
      throw conflict('Only a scheduled order can be completed');
    }
    if (order.reservation.status !== RESERVATION_STATUSES.RESERVED) {
      throw conflict('Reserve the packaging before completing the order');
    }
    for (const line of order.reservation.lines) {
      const updated = await applyMovement(
        session,
        req,
        { _id: line.itemId },
        {
          type: MOVEMENT_TYPES.CONSUMPTION,
          quantity: -line.quantity,
          reservedChange: -line.quantity,
          order,
          note: `Consumed by ${order.code}`,
        },
      );
      if (!updated) throw conflict('The reservation no longer matches the stock; reload');
      touched.push(updated);
    }
    order.reservation.status = RESERVATION_STATUSES.CONSUMED;
    order.status = ORDER_STATUSES.COMPLETED;
    order.completedAt = new Date();
    order.version += 1;
    await order.save({ session });
    await Batch.updateMany(
      { orderId: order._id, status: 'planned' },
      { $set: { status: 'done' } },
      { session },
    );
  });
  announceLowStock(touched);
  return ProductionOrder.findById(orderId).lean();
}

/** A receipt or a manual adjustment of one item. */
export async function moveStock(req, itemId, { type, quantity, note }) {
  let updated;
  await mongoose.connection.transaction(async (session) => {
    const item = await InventoryItem.scoped(req.plantScope)
      .findById(itemId)
      .session(session)
      .lean();
    if (!item) throw notFound('Item not found');
    updated = await applyMovement(session, req, item, { type, quantity, note });
    if (!updated) {
      throw conflict(
        `Stock cannot go below what is reserved (${item.reserved} reserved, ${item.stock} in stock)`,
      );
    }
  });
  announceLowStock([updated]);
  return updated;
}

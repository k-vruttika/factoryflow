import mongoose from 'mongoose';
import { ITEM_CATEGORIES, ITEM_UNITS, MOVEMENT_TYPE_VALUES } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;
const iso = (d) => (d ? new Date(d).toISOString() : null);

const usageSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    perUnit: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

/**
 * A packaging material (module 11, SYNOPSIS 10.1). `stock` and `reserved` change only inside
 * transactions that also write a stock movement (the ledger), and never below zero or above
 * the stock. `usage` says which products consume it and how much per finished unit.
 */
const inventoryItemSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    sku: { type: String, required: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, enum: ITEM_CATEGORIES, required: true },
    unit: { type: String, enum: ITEM_UNITS, default: 'pcs' },
    stock: { type: Number, required: true, min: 0 },
    reserved: { type: Number, default: 0, min: 0 },
    reorderLevel: { type: Number, default: 0, min: 0 },
    reorderQty: { type: Number, default: 0, min: 0 },
    unitCostPaise: { type: Number, default: 0, min: 0 },
    supplier: { type: String, default: '' },
    usage: { type: [usageSchema], default: [] },
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
inventoryItemSchema.index({ plantId: 1, sku: 1 }, { unique: true });
inventoryItemSchema.index({ plantId: 1, category: 1, name: 1 });
inventoryItemSchema.index({ 'usage.productId': 1 });
inventoryItemSchema.plugin(plantScoped);

export const InventoryItem =
  mongoose.models.InventoryItem ?? mongoose.model('InventoryItem', inventoryItemSchema);

export function toItemDto(i) {
  const available = i.stock - (i.reserved ?? 0);
  return {
    id: String(i._id),
    plantId: String(i.plantId),
    sku: i.sku,
    name: i.name,
    category: i.category,
    unit: i.unit,
    stock: i.stock,
    reserved: i.reserved ?? 0,
    available,
    low: available <= (i.reorderLevel ?? 0),
    reorderLevel: i.reorderLevel ?? 0,
    reorderQty: i.reorderQty ?? 0,
    unitCostPaise: i.unitCostPaise ?? 0,
    supplier: i.supplier ?? '',
    usage: (i.usage ?? []).map((u) => ({ productId: String(u.productId), perUnit: u.perUnit })),
    version: i.version,
    createdAt: iso(i.createdAt),
    updatedAt: iso(i.updatedAt),
  };
}

/**
 * The stock ledger (SYNOPSIS 10.1): append-only. Every change of stock or reservations writes
 * one movement with the balances after it, in the same transaction.
 */
const stockMovementSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    itemId: { type: Schema.Types.ObjectId, ref: 'InventoryItem', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'ProductionOrder', default: null },
    orderCode: { type: String, default: null },
    type: { type: String, enum: MOVEMENT_TYPE_VALUES, required: true },
    /** Change of stock (receipt +, consumption −, adjustment ±); 0 for reservations. */
    quantity: { type: Number, required: true },
    /** Change of the reserved amount (reservation +, release −, consumption −). */
    reservedChange: { type: Number, default: 0 },
    stockAfter: { type: Number, required: true },
    reservedAfter: { type: Number, required: true },
    note: { type: String, default: '' },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
stockMovementSchema.index({ itemId: 1, createdAt: -1 });
stockMovementSchema.index({ orderId: 1 });
stockMovementSchema.index({ plantId: 1, createdAt: -1 });
stockMovementSchema.plugin(plantScoped);
// Append-only: the model refuses updates and deletes of single movements.
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne']) {
  stockMovementSchema.pre(op, function refuse() {
    throw new Error('stockMovements is append-only');
  });
}

export const StockMovement =
  mongoose.models.StockMovement ?? mongoose.model('StockMovement', stockMovementSchema);

export function toMovementDto(m) {
  return {
    id: String(m._id),
    itemId: String(m.itemId?._id ?? m.itemId),
    item: m.itemId?.sku ? { sku: m.itemId.sku, name: m.itemId.name } : null,
    orderId: m.orderId ? String(m.orderId) : null,
    orderCode: m.orderCode ?? null,
    type: m.type,
    quantity: m.quantity,
    reservedChange: m.reservedChange ?? 0,
    stockAfter: m.stockAfter,
    reservedAfter: m.reservedAfter,
    note: m.note ?? '',
    by: m.by?._id ? { id: String(m.by._id), name: m.by.name } : null,
    createdAt: iso(m.createdAt),
  };
}

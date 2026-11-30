import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustmentSchema,
  availableOf,
  changeoverBetween,
  createItemSchema,
  createOrderSchema,
  isLowStock,
  lineChangeover,
  moveItem,
  planTimeline,
  requirementsFor,
  sequenceForChangeovers,
  suggestedReorder,
} from './index.js';

const line = { changeover: { sameTypeMin: 10, crossTypeMin: 30 } };
const START = '2026-12-01T06:00:00.000Z';
const b = (id, productId, productType, quantity, dueDate) => ({
  id,
  productId,
  productType,
  quantity,
  dueDate,
});

test('line changeover is the longest machine changeover', () => {
  assert.deepEqual(
    lineChangeover([
      { changeover: { sameTypeMin: 5, crossTypeMin: 20 } },
      { changeover: { sameTypeMin: 12, crossTypeMin: 15 } },
    ]),
    { sameTypeMin: 12, crossTypeMin: 20 },
  );
  assert.equal(changeoverBetween(b(1, 'p', 'liquid'), b(2, 'p', 'liquid'), line), 0);
  assert.equal(changeoverBetween(b(1, 'p', 'liquid'), b(2, 'q', 'liquid'), line), 10);
  assert.equal(changeoverBetween(b(1, 'p', 'liquid'), b(2, 'r', 'solid'), line), 30);
});

test('planTimeline places batches back to back with changeovers and marks late ones', () => {
  const plan = planTimeline(
    [
      b('a', 'p', 'liquid', 1000, '2026-12-01T07:00:00Z'),
      b('b', 'r', 'solid', 500, '2026-12-01T07:00:00Z'),
    ],
    { start: START, ratePerHour: 1000, line },
  );
  assert.equal(plan.batches[0].start, '2026-12-01T06:00:00.000Z');
  assert.equal(plan.batches[0].end, '2026-12-01T07:00:00.000Z');
  assert.equal(plan.batches[0].late, false);
  assert.equal(plan.batches[1].changeoverMin, 30);
  assert.equal(plan.batches[1].start, '2026-12-01T07:30:00.000Z');
  assert.equal(plan.batches[1].end, '2026-12-01T08:00:00.000Z');
  assert.equal(plan.batches[1].late, true);
  assert.equal(plan.changeoverMin, 30);
  assert.equal(plan.lateCount, 1);
  assert.equal(plan.end, '2026-12-01T08:00:00.000Z');
});

test('sequencing groups products and types to cut changeovers without making more late', () => {
  const day = (d) => `2026-12-0${d}T00:00:00Z`;
  const batches = [
    b(1, 'juice', 'liquid', 100, day(3)),
    b(2, 'soap', 'solid', 100, day(3)),
    b(3, 'juice', 'liquid', 100, day(4)),
    b(4, 'oil', 'liquid', 100, day(4)),
    b(5, 'soap', 'solid', 100, day(5)),
  ];
  const opts = { start: START, ratePerHour: 1000, line };
  const before = planTimeline(batches, opts);
  const seq = sequenceForChangeovers(batches, opts);
  const after = planTimeline(seq, opts);
  assert.deepEqual(
    seq.map((x) => x.id),
    [1, 3, 4, 2, 5],
  );
  assert.ok(
    after.changeoverMin < before.changeoverMin,
    `${after.changeoverMin} < ${before.changeoverMin}`,
  );
  assert.equal(after.lateCount, 0);

  // When grouping would make an order late, the due-date order wins.
  const tight = [
    b('x', 'juice', 'liquid', 1000, '2026-12-01T07:00:00Z'),
    b('y', 'soap', 'solid', 1000, '2026-12-01T08:40:00Z'),
    b('z', 'juice', 'liquid', 1000, '2026-12-01T12:00:00Z'),
  ];
  assert.deepEqual(
    sequenceForChangeovers(tight, opts).map((x) => x.id),
    ['x', 'y', 'z'],
  );
  assert.deepEqual(moveItem([1, 2, 3, 4], 0, 2), [2, 3, 1, 4]);
  assert.deepEqual(moveItem([1, 2, 3], 2, 0), [3, 1, 2]);
});

test('packaging requirements, availability and reorder suggestions', () => {
  const items = [
    { _id: 'bottle', usage: [{ productId: 'juice', perUnit: 1 }] },
    { _id: 'box', usage: [{ productId: 'juice', perUnit: 1 / 12 }] },
    { _id: 'pouch', usage: [{ productId: 'flour', perUnit: 1 }] },
  ];
  assert.deepEqual(requirementsFor(items, 'juice', 100), [
    { itemId: 'bottle', need: 100 },
    { itemId: 'box', need: 9 },
  ]);
  const item = { stock: 500, reserved: 300, reorderLevel: 250, reorderQty: 1000 };
  assert.equal(availableOf(item), 200);
  assert.equal(isLowStock(item), true);
  assert.equal(suggestedReorder(item), 1000);
  assert.equal(suggestedReorder({ ...item, reorderQty: 100 }), 300);
});

test('order and item schemas', () => {
  const order = createOrderSchema.parse({
    productId: 'a'.repeat(24),
    quantity: '1200',
    dueDate: '2026-12-05',
  });
  assert.equal(order.quantity, 1200);
  assert.equal(order.priority, 'normal');
  assert.ok(order.dueDate instanceof Date);
  assert.equal(createOrderSchema.safeParse({ productId: 'x', quantity: 0 }).success, false);

  const item = createItemSchema.parse({
    sku: 'pet-500',
    name: 'PET bottle 500 ml',
    category: 'bottle',
    reorderLevel: 1000,
    reorderQty: 5000,
    unitCostPaise: 350,
    usage: [{ productId: 'a'.repeat(24), perUnit: 1 }],
  });
  assert.equal(item.sku, 'PET-500');
  assert.equal(item.stock, 0);
  assert.equal(
    createItemSchema.safeParse({
      ...item,
      usage: [
        { productId: 'a'.repeat(24), perUnit: 1 },
        { productId: 'a'.repeat(24), perUnit: 2 },
      ],
    }).success,
    false,
  );
  assert.equal(adjustmentSchema.safeParse({ quantity: 0, reason: 'count' }).success, false);
  assert.equal(adjustmentSchema.parse({ quantity: -5, reason: 'damaged' }).quantity, -5);
});

import mongoose from 'mongoose';
import request from 'supertest';
import { SOCKET_EVENTS, defaultMachine } from '@factoryflow/shared';
import {
  AuditLog,
  Batch,
  BottleneckShift,
  InventoryItem,
  StockMovement,
} from '../src/models/index.js';
import { bus } from '../src/realtime/bus.js';
import {
  bearer,
  buildTestContext,
  connectTestDb,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
  waitFor,
} from './helpers.js';

const { app, jobs } = buildTestContext();
const oid = () => new mongoose.Types.ObjectId().toString();
const tokens = {};
let juice;
let biscuits;
let line;
const messages = [];
const record = (m) => messages.push(m);

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    patch: (url, body) => request(app).patch(url).set(t).send(body),
    delete: (url) => request(app).delete(url).set(t),
  };
};
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
};

let seq = 0;
const product = async (type) => {
  seq += 1;
  const body =
    type === 'liquid'
      ? {
          type,
          name: 'Mango Juice',
          sku: `MJ-${seq}`,
          container: 'pet-bottle',
          material: 'PET plastic',
          pricePaise: 4500,
          fill: { volumeMl: 500 },
          qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
        }
      : {
          type,
          name: 'Butter Biscuits',
          sku: `BB-${seq}`,
          container: 'box',
          material: 'Carton',
          pricePaise: 3000,
          fill: { unitsPerPack: 12, targetWeightG: 200 },
          qcLimits: { weightMinG: 196, weightMaxG: 206, checkBatchCode: true, checkExpiry: true },
        };
  return ok(await as('manager').post('/api/v1/products', body), 201).product;
};

const item = async (overrides) =>
  ok(
    await as('manager').post('/api/v1/inventory', {
      sku: `IT-${++seq}`,
      name: 'Item',
      category: 'bottle',
      reorderLevel: 100,
      reorderQty: 1000,
      unitCostPaise: 300,
      ...overrides,
    }),
    201,
  ).item;

const order = async (productId, quantity, dueDate = '2030-01-01T00:00:00Z') =>
  ok(await as('manager').post('/api/v1/orders', { productId, quantity, dueDate }), 201).order;

/** A three-machine line with long cross-type changeovers. */
async function makeLine() {
  const created = ok(await as('manager').post('/api/v1/lines', { name: 'Plan line' }), 201).line;
  const machines = ['filler', 'labeller', 'packer'].map((type, i) => {
    const m = defaultMachine(type, { code: `M0${i + 1}` });
    return {
      id: oid(),
      ...m,
      speed: [120, 100, 60][i],
      mtbfMin: 100_000,
      changeover: { sameTypeMin: 5, crossTypeMin: i === 1 ? 45 : 10 },
    };
  });
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  return ok(
    await as('manager').put(`/api/v1/lines/${created.id}`, {
      version: 1,
      name: 'Plan line',
      description: '',
      layout: { nodes, edges },
      buffers: [],
      machines,
    }),
  ).line;
}

beforeAll(async () => {
  await connectTestDb();
  await jobs.start(mongoose.connection.db);
  const plantA = await createPlant({ name: 'Alpha', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta', code: 'BETA' });
  for (const [key, role, plant] of [
    ['manager', 'plantManager', plantA],
    ['operator', 'operator', plantA],
    ['other', 'plantManager', plantB],
  ]) {
    tokens[key] = (await login(app, await createUser({ role, plant }))).token;
  }
  juice = await product('liquid');
  biscuits = await product('solid');
  line = await makeLine();
  bus.on('message', record);
});
afterAll(async () => {
  bus.off('message', record);
  await jobs.stop();
  await disconnectTestDb();
});

describe('production orders', () => {
  test('codes, edits with the version, roles, scoping and audit', async () => {
    const a = await order(juice.id, 1000);
    const b = await order(biscuits.id, 500);
    const year = new Date().getUTCFullYear();
    expect(a.code).toBe(`PO-${year}-0001`);
    expect(b.code).toBe(`PO-${year}-0002`);
    expect(a).toMatchObject({
      status: 'draft',
      product: { name: 'Mango Juice', type: 'liquid' },
      reservation: { status: 'none' },
      version: 1,
    });

    const edited = ok(
      await as('manager').patch(`/api/v1/orders/${a.id}`, { version: 1, quantity: 1200 }),
    );
    expect(edited.order).toMatchObject({ quantity: 1200, version: 2 });
    const stale = await as('manager').patch(`/api/v1/orders/${a.id}`, { version: 1, quantity: 5 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.current.quantity).toBe(1200);

    expect((await as('operator').get('/api/v1/orders')).status).toBe(200);
    expect(
      (
        await as('operator').post('/api/v1/orders', {
          productId: juice.id,
          quantity: 1,
          dueDate: '2030-01-01',
        })
      ).status,
    ).toBe(403);
    expect((await as('other').get(`/api/v1/orders/${a.id}`)).status).toBe(404);
    expect(
      (
        await as('other').post('/api/v1/orders', {
          productId: juice.id,
          quantity: 1,
          dueDate: '2030-01-01',
        })
      ).status,
    ).toBe(400);

    const found = ok(await as('manager').get(`/api/v1/orders?q=${a.code}`));
    expect(found.data.map((o) => o.id)).toEqual([a.id]);

    expect((await as('manager').delete(`/api/v1/orders/${b.id}`)).status).toBe(204);
    const actions = (await AuditLog.find({ entityId: { $in: [a.id, b.id] } }).lean()).map(
      (e) => e.action,
    );
    expect(actions.sort()).toEqual([
      'order.create',
      'order.create',
      'order.delete',
      'order.update',
    ]);
  });
});

describe('packaging inventory', () => {
  test('opening stock, receipts and adjustments go through the ledger', async () => {
    const bottle = await item({
      name: 'PET bottle',
      stock: 500,
      usage: [{ productId: juice.id, perUnit: 1 }],
    });
    expect(bottle).toMatchObject({ stock: 500, reserved: 0, available: 500, low: false });
    ok(await as('manager').post(`/api/v1/inventory/${bottle.id}/receipts`, { quantity: 250 }), 201);
    ok(
      await as('manager').post(`/api/v1/inventory/${bottle.id}/adjustments`, {
        quantity: -50,
        reason: 'Damaged',
      }),
      201,
    );
    const ledger = ok(await as('manager').get(`/api/v1/stock-movements?itemId=${bottle.id}`));
    expect(ledger.data.map((m) => [m.type, m.quantity, m.stockAfter])).toEqual([
      ['adjustment', -50, 700],
      ['receipt', 250, 750],
      ['receipt', 500, 500],
    ]);
    expect(ledger.data[0].item.sku).toBe(bottle.sku);
    expect(
      (
        await as('manager').post(`/api/v1/inventory/${bottle.id}/adjustments`, {
          quantity: -800,
          reason: 'Count',
        })
      ).status,
    ).toBe(409);
    await expect(
      StockMovement.updateOne({ itemId: bottle.id }, { $set: { quantity: 1 } }),
    ).rejects.toThrow('append-only');

    expect(
      (
        await as('manager').post('/api/v1/inventory', {
          sku: bottle.sku,
          name: 'x',
          category: 'cap',
          reorderLevel: 0,
          reorderQty: 0,
          unitCostPaise: 0,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await as('manager').post('/api/v1/inventory', {
          sku: 'NEW-1',
          name: 'x',
          category: 'cap',
          reorderLevel: 0,
          reorderQty: 0,
          unitCostPaise: 0,
          usage: [{ productId: oid(), perUnit: 1 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (await as('operator').post(`/api/v1/inventory/${bottle.id}/receipts`, { quantity: 1 }))
        .status,
    ).toBe(403);
  });

  test('the reorder list and a low-stock event', async () => {
    messages.length = 0;
    const label = await item({
      name: 'Label low',
      category: 'label',
      stock: 120,
      reorderLevel: 100,
      reorderQty: 400,
      unitCostPaise: 50,
    });
    ok(
      await as('manager').post(`/api/v1/inventory/${label.id}/adjustments`, {
        quantity: -30,
        reason: 'Count',
      }),
      201,
    );
    const low = messages.filter((m) => m.event === SOCKET_EVENTS.INVENTORY_LOW_STOCK);
    expect(low.at(-1).payload.item).toMatchObject({ id: label.id, available: 90, low: true });
    const list = ok(await as('manager').get('/api/v1/inventory/reorder-list'));
    const row = list.data.find((r) => r.item.id === label.id);
    expect(row).toMatchObject({ suggestedQty: 400, costPaise: 20000 });
    const filtered = ok(await as('manager').get('/api/v1/inventory?low=true&limit=100'));
    expect(filtered.data.every((i) => i.low)).toBe(true);
  });
});

describe('reserving packaging (transaction)', () => {
  test('all or nothing: a shortage reserves nothing; enough reserves everything', async () => {
    const p = await product('solid');
    const wrap = await item({
      name: 'Wrapper',
      category: 'film',
      stock: 10_000,
      usage: [{ productId: p.id, perUnit: 1 }],
    });
    const box = await item({
      name: 'Carton 12',
      category: 'box',
      stock: 50,
      usage: [{ productId: p.id, perUnit: 1 / 12 }],
    });
    const big = await order(p.id, 1200); // needs 1200 wrappers and 100 boxes
    const refused = await as('manager').post(`/api/v1/orders/${big.id}/reserve`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.shortages).toEqual([
      expect.objectContaining({ itemId: box.id, need: 100, available: 50 }),
    ]);
    expect(refused.body.error.message).toMatch(/Nothing was reserved/);
    expect((await InventoryItem.findById(wrap.id).lean()).reserved).toBe(0);
    expect(await StockMovement.countDocuments({ orderId: big.id })).toBe(0);

    ok(await as('manager').post(`/api/v1/inventory/${box.id}/receipts`, { quantity: 100 }), 201);
    const reserved = ok(await as('manager').post(`/api/v1/orders/${big.id}/reserve`)).order;
    expect(reserved.reservation.status).toBe('reserved');
    expect(reserved.reservation.lines).toEqual(
      expect.arrayContaining([
        { itemId: wrap.id, quantity: 1200 },
        { itemId: box.id, quantity: 100 },
      ]),
    );
    expect(await InventoryItem.findById(box.id).lean()).toMatchObject({
      stock: 150,
      reserved: 100,
    });
    expect((await as('manager').post(`/api/v1/orders/${big.id}/reserve`)).status).toBe(409);
    // Stock cannot be adjusted below what is reserved.
    expect(
      (
        await as('manager').post(`/api/v1/inventory/${box.id}/adjustments`, {
          quantity: -60,
          reason: 'Count',
        })
      ).status,
    ).toBe(409);

    ok(await as('manager').post(`/api/v1/orders/${big.id}/release`));
    expect((await InventoryItem.findById(box.id).lean()).reserved).toBe(0);
    const noPackaging = await order(juice.id, 1);
    await InventoryItem.updateMany(
      {},
      { $pull: { usage: { productId: new mongoose.Types.ObjectId(juice.id) } } },
    );
    expect(
      (await as('manager').post(`/api/v1/orders/${noPackaging.id}/reserve`)).body.error.message,
    ).toMatch(/No packaging/);
  });

  test('two orders racing for the last stock: exactly one wins', async () => {
    const p = await product('solid');
    const pouch = await item({
      name: 'Pouch',
      category: 'pouch',
      stock: 100,
      usage: [{ productId: p.id, perUnit: 1 }],
    });
    const [o1, o2] = [await order(p.id, 80), await order(p.id, 80)];
    const results = await Promise.all(
      [o1, o2].map((o) => as('manager').post(`/api/v1/orders/${o.id}/reserve`)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await InventoryItem.findById(pouch.id).lean()).toMatchObject({
      stock: 100,
      reserved: 80,
    });
  });
});

describe('line schedule', () => {
  let orders;
  test('scheduling orders, timing, moving with the version, re-sequencing and completing', async () => {
    const bottle = await item({
      name: 'Bottle sched',
      stock: 100_000,
      usage: [{ productId: juice.id, perUnit: 1 }],
    });
    await item({
      name: 'Wrap sched',
      category: 'film',
      stock: 100_000,
      usage: [{ productId: biscuits.id, perUnit: 1 }],
    });
    orders = [
      await order(juice.id, 600, '2030-01-01T00:00:00Z'),
      await order(biscuits.id, 600, '2030-01-01T00:00:00Z'),
      await order(juice.id, 600, '2030-01-02T00:00:00Z'),
      await order(biscuits.id, 600, '2030-01-02T00:00:00Z'),
    ];
    for (const o of orders) {
      const r = ok(
        await as('manager').post(`/api/v1/orders/${o.id}/schedule`, { lineId: line.id }),
      ).order;
      expect(r).toMatchObject({ status: 'scheduled', lineId: line.id });
    }
    expect(
      (await as('manager').post(`/api/v1/orders/${orders[0].id}/schedule`, { lineId: line.id }))
        .status,
    ).toBe(409);

    let s = ok(await as('operator').get(`/api/v1/schedules/${line.id}`)).schedule;
    expect(s.batches.map((b) => b.code)).toEqual(orders.map((o) => `${o.code}/1`));
    expect(s).toMatchObject({
      rateSource: 'design',
      ratePerHour: 3600,
      changeover: { sameTypeMin: 5, crossTypeMin: 45 },
    });
    // 600 units at 3600/h = 10 min each, with a 45 min cross-type changeover between each.
    expect(s.changeoverMin).toBe(135);
    expect(new Date(s.batches[1].start) - new Date(s.batches[0].end)).toBe(45 * 60_000);
    expect(s.batches[1].changeoverMin).toBe(45);

    messages.length = 0;
    const moved = ok(
      await as('manager').post(`/api/v1/schedules/${line.id}/move`, {
        version: s.version,
        batchId: s.batches[2].id,
        toIndex: 1,
      }),
    ).schedule;
    expect(moved.batches.map((b) => b.orderId)).toEqual(
      [orders[0], orders[2], orders[1], orders[3]].map((o) => o.id),
    );
    expect(moved.changeoverMin).toBe(45); // juice, juice (same product), biscuits, biscuits
    expect(moved.version).toBe(s.version + 1);
    expect(messages.some((m) => m.event === SOCKET_EVENTS.SCHEDULE_UPDATED)).toBe(true);
    const stale = await as('manager').post(`/api/v1/schedules/${line.id}/move`, {
      version: s.version,
      batchId: s.batches[0].id,
      toIndex: 3,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.current.version).toBe(moved.version);
    expect(
      (
        await as('operator').post(`/api/v1/schedules/${line.id}/move`, {
          version: moved.version,
          batchId: s.batches[0].id,
          toIndex: 3,
        })
      ).status,
    ).toBe(403);

    // Undo the good move, then let the optimiser find it.
    s = ok(
      await as('manager').post(`/api/v1/schedules/${line.id}/move`, {
        version: moved.version,
        batchId: moved.batches[1].id,
        toIndex: 2,
      }),
    ).schedule;
    expect(s.changeoverMin).toBe(135);
    const re = ok(
      await as('manager').post(`/api/v1/schedules/${line.id}/resequence`, { version: s.version }),
    );
    expect(re.before.changeoverMin).toBe(135);
    expect(re.schedule.changeoverMin).toBe(45);
    expect(re.schedule.lateCount).toBe(0);
    expect(await AuditLog.countDocuments({ action: 'schedule.update' })).toBe(3);

    // Reserve, complete: packaging consumed, batch done, order completed.
    ok(await as('manager').post(`/api/v1/orders/${orders[0].id}/reserve`));
    const done = ok(await as('manager').post(`/api/v1/orders/${orders[0].id}/complete`)).order;
    expect(done).toMatchObject({ status: 'completed', reservation: { status: 'consumed' } });
    expect(await InventoryItem.findById(bottle.id).lean()).toMatchObject({
      stock: 99_400,
      reserved: 0,
    });
    expect((await Batch.findOne({ orderId: orders[0].id }).lean()).status).toBe('done');
    s = ok(await as('manager').get(`/api/v1/schedules/${line.id}`)).schedule;
    expect(s.batches).toHaveLength(3);

    // Cancel releases the reservation and removes the batch.
    ok(await as('manager').post(`/api/v1/orders/${orders[1].id}/reserve`));
    const cancelled = ok(await as('manager').post(`/api/v1/orders/${orders[1].id}/cancel`)).order;
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      reservation: { status: 'none' },
      lineId: null,
    });
    s = ok(await as('manager').get(`/api/v1/schedules/${line.id}`)).schedule;
    expect(s.batches.map((b) => b.orderId)).toEqual([orders[2].id, orders[3].id]);
    expect((await as('other').get(`/api/v1/schedules/${line.id}`)).status).toBe(404);
  });

  test('simulating the schedule links changeover shifts to their batches', async () => {
    const res = ok(
      await as('operator').post(`/api/v1/schedules/${line.id}/simulate`, {
        replications: 2,
        seed: 5,
      }),
      201,
    );
    expect(res.shiftMinutes).toBeGreaterThanOrEqual(60);
    const run = await waitFor(
      async () => {
        const r = (await as('manager').get(`/api/v1/simulations/${res.runId}`)).body.simulation;
        return r.status === 'succeeded' ? r : null;
      },
      { label: 'schedule run', timeout: 60_000 },
    );
    expect(run.config.batches.map((b) => b.orderCode)).toEqual([orders[2].code, orders[3].code]);
    const shifts = await BottleneckShift.find({ runId: run.id, 'source.model': 'Batch' }).lean();
    expect(shifts.length).toBeGreaterThan(0);
    const one = ok(await as('manager').get(`/api/v1/analysis/shifts/${shifts[0]._id}`)).shift;
    expect(one.source).toMatchObject({
      model: 'Batch',
      exists: true,
      record: { code: `${orders[3].code}/1` },
    });
    // Simulating again reuses the schedule scenario.
    const again = ok(
      await as('manager').post(`/api/v1/schedules/${line.id}/simulate`, { replications: 1 }),
      201,
    );
    expect(again.scenarioId).toBe(res.scenarioId);
    // A simulated schedule does not become the line's capacity (it includes changeovers and idle).
    const s = ok(await as('manager').get(`/api/v1/schedules/${line.id}`)).schedule;
    expect(s).toMatchObject({ rateSource: 'design', ratePerHour: 3600 });
  });
});

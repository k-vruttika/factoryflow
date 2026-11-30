import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { SOCKET_EVENTS, defaultMachine } from '@factoryflow/shared';
import { AuditLog, Batch, QcInspection } from '../src/models/index.js';
import { bus } from '../src/realtime/bus.js';
import {
  bearer,
  buildTestContext,
  connectTestDb,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
} from './helpers.js';

const { app } = buildTestContext();
const oid = () => new mongoose.Types.ObjectId().toString();
const tokens = {};
const messages = [];
const record = (m) => messages.push(m);
let juice;
let line;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
  };
};
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
};

const GOOD = { fillMl: 500, labelOffsetMm: 1, seal: true, barcode: true };
const BAD = { fillMl: 480, labelOffsetMm: 1, seal: true, barcode: true };
let t0 = Date.parse('2026-12-01T08:00:00Z');
const unit = (batchId, unitId, values = GOOD, extra = {}) => ({
  clientId: randomUUID(),
  batchId,
  unitId,
  values,
  inspectedAt: new Date((t0 += 1000)).toISOString(),
  ...extra,
});

/** A scheduled batch of juice on the test line. */
async function newBatch(quantity = 1000) {
  const order = ok(
    await as('manager').post('/api/v1/orders', {
      productId: juice.id,
      quantity,
      dueDate: '2030-01-01',
    }),
    201,
  ).order;
  ok(await as('manager').post(`/api/v1/orders/${order.id}/schedule`, { lineId: line.id }));
  const batch = await Batch.findOne({ orderId: order.id }).lean();
  return { order, batchId: String(batch._id) };
}

beforeAll(async () => {
  await connectTestDb();
  const plantA = await createPlant({ name: 'Alpha', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta', code: 'BETA' });
  for (const [key, role, plant] of [
    ['manager', 'plantManager', plantA],
    ['qc', 'qcInspector', plantA],
    ['tech', 'maintenanceTech', plantA],
    ['other', 'qcInspector', plantB],
  ]) {
    tokens[key] = (await login(app, await createUser({ role, plant }))).token;
  }
  juice = ok(
    await as('manager').post('/api/v1/products', {
      type: 'liquid',
      name: 'Mango Juice',
      sku: 'MJ-QC',
      container: 'pet-bottle',
      material: 'PET plastic',
      pricePaise: 4500,
      fill: { volumeMl: 500 },
      qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
    }),
    201,
  ).product;
  const created = ok(await as('manager').post('/api/v1/lines', { name: 'QC line' }), 201).line;
  const machines = ['filler', 'qcInspection', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  line = ok(
    await as('manager').put(`/api/v1/lines/${created.id}`, {
      version: 1,
      name: 'QC line',
      description: '',
      layout: { nodes, edges },
      buffers: [],
      machines,
    }),
  ).line;
  bus.on('message', record);
});
afterAll(async () => {
  bus.off('message', record);
  await disconnectTestDb();
});

describe('QC inspections', () => {
  test('pass, rework then scrap; the batch counts and the scrap cost', async () => {
    const { batchId } = await newBatch();
    const pass = ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'U-1')), 201);
    expect(pass).toMatchObject({
      status: 'created',
      inspection: { result: 'pass', attempt: 1, failed: [] },
    });

    const first = ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'U-2', BAD)), 201);
    expect(first.inspection).toMatchObject({ result: 'rework', attempt: 1, failed: ['fillMl'] });
    expect(first.inspection.checks.fillMl).toEqual({ value: 480, ok: false });
    const second = ok(
      await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'U-2', BAD)),
      201,
    );
    expect(second.inspection).toMatchObject({ result: 'scrap', attempt: 2, costPaise: 4500 });
    const again = await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'U-2'));
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/scrapped/);
    expect((await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'U-1'))).status).toBe(409);

    const reworked = unit(batchId, 'U-3', BAD);
    ok(await as('qc').post('/api/v1/qc/inspections', reworked), 201);
    const fixed = ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'U-3')), 201);
    expect(fixed.inspection).toMatchObject({ result: 'pass', attempt: 2 });

    expect(fixed.batch.qc).toMatchObject({
      inspected: 3,
      passed: 2,
      reworked: 2,
      scrapped: 1,
      scrapCostPaise: 4500,
      hold: false,
    });
    const events = messages.filter(
      (m) => m.event === SOCKET_EVENTS.QC_INSPECTION && m.payload.batchId === batchId,
    );
    expect(events).toHaveLength(5);
    expect(events[0].payload.inspection.inspector.name).toBeTruthy();
  });

  test('the same clientId twice stores one inspection (idempotent)', async () => {
    const { batchId } = await newBatch();
    const body = unit(batchId, 'U-9', BAD);
    expect((await as('qc').post('/api/v1/qc/inspections', body)).status).toBe(201);
    const replay = await as('qc').post('/api/v1/qc/inspections', body);
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe('duplicate');
    expect(await QcInspection.countDocuments({ clientId: body.clientId })).toBe(1);
    expect((await Batch.findById(batchId).lean()).qc.reworked).toBe(1);
  });

  test('sync: in time order, duplicates and refusals reported per item', async () => {
    const { batchId } = await newBatch();
    const a1 = unit(batchId, 'S-1', BAD);
    const a2 = unit(batchId, 'S-1');
    const b = unit(batchId, 'S-2');
    const bAgain = unit(batchId, 'S-2'); // already passed by then
    ok(await as('qc').post('/api/v1/qc/inspections', b), 201); // b was synced before
    const res = ok(
      await as('qc').post('/api/v1/qc/inspections/sync', { inspections: [a2, bAgain, b, a1] }),
    );
    const byClient = Object.fromEntries(res.results.map((r) => [r.clientId, r]));
    expect(byClient[a1.clientId]).toMatchObject({
      status: 'created',
      inspection: { result: 'rework', source: 'sync' },
    });
    expect(byClient[a2.clientId]).toMatchObject({
      status: 'created',
      inspection: { result: 'pass', attempt: 2 },
    });
    expect(byClient[b.clientId].status).toBe('duplicate');
    expect(byClient[bAgain.clientId]).toMatchObject({
      status: 'rejected',
      error: 'Unit S-2 has already passed',
    });
    expect((await as('qc').post('/api/v1/qc/inspections/sync', { inspections: [] })).status).toBe(
      400,
    );
  });

  test('a reject rate above 5% puts the batch on hold; a manager releases it', async () => {
    const { batchId } = await newBatch();
    messages.length = 0;
    for (let i = 0; i < 18; i++)
      ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, `H-${i}`)), 201);
    ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'H-18', BAD)), 201);
    expect((await Batch.findById(batchId).lean()).qc.hold).toBe(false); // 19 units: too few
    const last = ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'H-19', BAD)), 201);
    expect(last.rejectRate).toBeCloseTo(0.1, 9);
    expect(last.batch.qc).toMatchObject({ hold: true, holdRate: 0.1 });
    const alert = messages.filter((m) => m.event === SOCKET_EVENTS.QC_REJECT_RATE);
    expect(alert).toHaveLength(1);
    expect(alert[0].payload).toMatchObject({ batchId, hold: true, limit: 0.05 });

    // Still recorded while on hold; no second alert.
    ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'H-20', BAD)), 201);
    expect(messages.filter((m) => m.event === SOCKET_EVENTS.QC_REJECT_RATE)).toHaveLength(1);

    expect((await as('qc').post(`/api/v1/qc/batches/${batchId}/release-hold`)).status).toBe(403);
    const released = ok(await as('manager').post(`/api/v1/qc/batches/${batchId}/release-hold`));
    expect(released.batch.qc.hold).toBe(false);
    expect(await AuditLog.countDocuments({ action: 'qc.releaseHold', entityId: batchId })).toBe(1);
    expect((await as('manager').post(`/api/v1/qc/batches/${batchId}/release-hold`)).status).toBe(
      409,
    );
  });

  test('two stations on the same unit at once: one wins', async () => {
    const { batchId } = await newBatch();
    // Both stations pass the unit, so the second is refused whether the requests overlap (the
    // unique attempt index) or not ("already passed"). With a fail and a pass, a fail that lands
    // first would make the pass a legitimate rework re-inspection.
    const results = await Promise.all([
      as('qc').post('/api/v1/qc/inspections', unit(batchId, 'R-1')),
      as('qc').post('/api/v1/qc/inspections', unit(batchId, 'R-1')),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await QcInspection.countDocuments({ batchId, unitId: 'R-1' })).toBe(1);
  });

  test('roles and plant scope', async () => {
    const { batchId } = await newBatch();
    expect((await as('tech').post('/api/v1/qc/inspections', unit(batchId, 'X-1'))).status).toBe(
      403,
    );
    expect((await as('tech').get('/api/v1/qc/batches')).status).toBe(200);
    expect((await as('other').post('/api/v1/qc/inspections', unit(batchId, 'X-1'))).status).toBe(
      404,
    );
    expect((await as('other').get(`/api/v1/trace/${batchId}`)).status).toBe(404);
    expect((await as('qc').post('/api/v1/qc/inspections', unit(oid(), 'X-1'))).status).toBe(404);
  });
});

describe('station batches and the trace page', () => {
  test('the station gets batches with the product checks', async () => {
    const res = ok(await as('qc').get(`/api/v1/qc/batches?lineId=${line.id}`));
    expect(res.data.length).toBeGreaterThan(0);
    const one = res.data[0];
    expect(one.product).toMatchObject({
      name: 'Mango Juice',
      type: 'liquid',
      qcLimits: { fillMinMl: 495 },
      checks: [
        { key: 'fillMl', kind: 'measure', unit: 'ml' },
        { key: 'labelOffsetMm', kind: 'measure', unit: 'mm' },
        { key: 'seal', kind: 'flag', unit: null },
        { key: 'barcode', kind: 'flag', unit: null },
      ],
    });
    expect(one.batch.qc).toBeDefined();
  });

  test('a trace has the order, machine path, units with their rework history and packaging', async () => {
    const { batchId, order } = await newBatch(24);
    // Packaging so the order can reserve and consume (genealogy of materials).
    const bottle = ok(
      await as('manager').post('/api/v1/inventory', {
        sku: 'PET-QC',
        name: 'Bottle',
        category: 'bottle',
        stock: 1000,
        reorderLevel: 0,
        reorderQty: 0,
        unitCostPaise: 300,
        usage: [{ productId: juice.id, perUnit: 1 }],
      }),
      201,
    ).item;
    ok(await as('manager').post(`/api/v1/orders/${order.id}/reserve`));
    ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'T-1', BAD)), 201);
    ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'T-1')), 201);
    ok(await as('qc').post('/api/v1/qc/inspections', unit(batchId, 'T-2')), 201);
    ok(await as('manager').post(`/api/v1/orders/${order.id}/complete`));

    const trace = ok(await as('tech').get(`/api/v1/trace/${batchId}`));
    expect(trace.order).toMatchObject({ code: order.code, status: 'completed' });
    expect(trace.product).toMatchObject({ name: 'Mango Juice', type: 'liquid' });
    expect(trace.path.map((m) => m.code)).toEqual(['M01', 'M02', 'M03']);
    expect(trace.qc).toMatchObject({ inspected: 2, passed: 2, reworked: 1, scrapped: 0 });
    const t1 = trace.units.find((u) => u.unitId === 'T-1');
    expect(t1.final).toBe('pass');
    expect(t1.attempts.map((a) => a.result)).toEqual(['rework', 'pass']);
    expect(t1.attempts[0].inspector.name).toBeTruthy();
    expect(trace.packaging.map((m) => [m.type, m.item.sku])).toEqual([
      ['reservation', bottle.sku],
      ['consumption', bottle.sku],
    ]);
    expect(trace.shifts).toEqual([]);
  });
});

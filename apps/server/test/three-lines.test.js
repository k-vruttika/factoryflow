import request from 'supertest';
import { defaultMachine, lineOverviewSchema } from '@factoryflow/shared';
import { Line, Machine, Product, SimulationRun } from '../src/models/index.js';
import { DEFAULT_SEED_PASSWORD, seedDatabase } from '../src/seed.js';
import {
  bearer,
  buildTestContext,
  connectTestDb,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
} from './helpers.js';

// Three production lines across modules: the overview, the remembered line and line filters.
const { app, config } = buildTestContext();
let seeded;
let token;
const lineByName = {};

const get = (url) => request(app).get(url).set(bearer(token));

beforeAll(async () => {
  await connectTestDb();
  seeded = await seedDatabase(config);
  for (const l of seeded.lines) lineByName[l.name] = l.id;
  ({ token } = await login(app, { email: 'manager@factoryflow.local' }, DEFAULT_SEED_PASSWORD));
}, 300_000);
afterAll(disconnectTestDb);

describe('GET /lines/overview', () => {
  test('one row per line with status, throughput and the typical bottleneck', async () => {
    const res = await get('/api/v1/lines/overview');
    expect(res.status).toBe(200);
    const rows = res.body.data.map((r) => lineOverviewSchema.parse(r));
    expect(rows.map((r) => r.name)).toEqual(['Line A', 'Line B', 'Line C']);
    for (const r of rows) {
      expect(r.run?.throughputPerHour).toBeGreaterThan(500);
      expect(r.bottleneck).not.toBeNull();
    }
    expect(rows.map((r) => r.bottleneck.name)).toEqual([
      'Labeller',
      'Oven / Dryer',
      'Auger Filler',
    ]);
    // The seed leaves Line C's Auger Filler breakdown in progress.
    expect(rows[2].openWorkOrders).toBeGreaterThanOrEqual(1);
  });

  test('a machine that is down marks its line down', async () => {
    const lineB = lineByName['Line B'];
    await Machine.updateOne(
      { lineId: lineB, code: 'M03' },
      { $set: { 'state.status': 'down', 'state.since': new Date() } },
    );
    try {
      const rows = (await get('/api/v1/lines/overview')).body.data;
      const b = rows.find((r) => r.id === lineB);
      expect(b.status).toBe('down');
      expect(b.machinesDown.map((m) => m.code)).toEqual(['M03']);
    } finally {
      await Machine.updateOne(
        { lineId: lineB, code: 'M03' },
        { $set: { 'state.status': 'running' } },
      );
    }
  });

  test('only shows lines of the caller plant', async () => {
    const other = await createPlant({ name: 'Other', code: 'OTHER' });
    const user = await createUser({ role: 'plantManager', plant: other });
    const { token: t } = await login(app, user);
    const res = await request(app).get('/api/v1/lines/overview').set(bearer(t));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('remembered line', () => {
  test('PATCH /auth/me saves preferredLineId; a line of another plant is refused', async () => {
    const lineC = lineByName['Line C'];
    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set(bearer(token))
      .send({ preferredLineId: lineC });
    expect(res.status).toBe(200);
    expect(res.body.user.preferredLineId).toBe(lineC);
    const me = await get('/api/v1/auth/me');
    expect(me.body.user.preferredLineId).toBe(lineC);

    const foreign = await Line.create({ plantId: (await createPlant())._id, name: 'Elsewhere' });
    const bad = await request(app)
      .patch('/api/v1/auth/me')
      .set(bearer(token))
      .send({ preferredLineId: String(foreign._id) });
    expect(bad.status).toBe(404);

    const cleared = await request(app)
      .patch('/api/v1/auth/me')
      .set(bearer(token))
      .send({ preferredLineId: null });
    expect(cleared.body.user.preferredLineId).toBeNull();
  });
});

describe('line filters', () => {
  test('products, inventory, orders, work orders and reports filter by line', async () => {
    const lineB = lineByName['Line B'];
    const products = (await get(`/api/v1/products?lineId=${lineB}`)).body.data;
    expect(products.map((p) => p.sku).sort()).toEqual(['BB-12', 'VT-30']);
    expect(products.every((p) => p.lineIds.includes(lineB))).toBe(true);

    const inv = await get(`/api/v1/inventory?lineId=${lineB}`);
    expect(inv.status).toBe(200);
    const items = inv.body.data;
    expect(items.map((i) => i.sku).sort()).toEqual(['BLS-VT', 'BOX-BB', 'CTN-24', 'WRP-BB']);
    const all = (await get('/api/v1/inventory?limit=100')).body.data;
    expect(all).toHaveLength(14);

    const orders = (await get(`/api/v1/orders?lineId=${lineB}&limit=100`)).body.data;
    expect(orders.length).toBeGreaterThan(0);
    const ids = new Set(
      (await Product.find({ lineIds: lineB }, { _id: 1 })).map((p) => String(p._id)),
    );
    for (const o of orders) {
      expect(o.lineId === lineB || (o.lineId === null && ids.has(o.product.id))).toBe(true);
    }

    const wos = (await get(`/api/v1/work-orders?lineId=${lineB}`)).body.data;
    expect(wos.length).toBeGreaterThan(0);
    expect(wos.every((w) => w.lineId === lineB)).toBe(true);

    const reports = (await get(`/api/v1/reports?lineId=${lineB}`)).body.data;
    expect(reports).toHaveLength(1);
    expect(reports[0].lineName).toBe('Line B');
  });

  test('a product can only name lines of its plant', async () => {
    const product = (await get('/api/v1/products?q=MJ-500')).body.data[0];
    const foreign = await Line.create({ plantId: (await createPlant())._id, name: 'Far' });
    const { id, plantId: _p, image: _i, createdAt: _c, updatedAt: _u, ...fields } = product;
    const { method: _m, ...fill } = fields.fill;
    const res = await request(app)
      .put(`/api/v1/products/${id}`)
      .set(bearer(token))
      .send({ ...fields, fill, lineIds: [String(foreign._id)] });
    expect(res.status).toBe(400);
    // Omitting lineIds keeps them.
    const kept = await request(app)
      .put(`/api/v1/products/${id}`)
      .set(bearer(token))
      .send({ ...fields, fill, lineIds: undefined, description: 'Kept lines' });
    expect(kept.status).toBe(200);
    expect(kept.body.product.lineIds).toEqual(product.lineIds);
  });
});

describe('seeding again', () => {
  test('a line with an unconnected machine skips its baseline run instead of failing', async () => {
    const lineA = lineByName['Line A'];
    const runsBefore = await SimulationRun.countDocuments({ lineId: lineA });
    const res = await request(app)
      .post('/api/v1/machines')
      .set(bearer(token))
      .send({ lineId: lineA, ...defaultMachine('packer') });
    expect(res.status).toBe(201);
    const again = await seedDatabase(config);
    expect(again.warnings).toEqual([
      expect.stringMatching(/^Line A: baseline run skipped \(.+\)\.$/),
    ]);
    // No run of an older, other-shaped baseline is added to the line.
    expect(await SimulationRun.countDocuments({ lineId: lineA })).toBe(runsBefore);
  }, 300_000);
});

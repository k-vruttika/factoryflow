import mongoose from 'mongoose';
import request from 'supertest';
import { defaultMachine } from '@factoryflow/shared';
import {
  InventoryItem,
  Plant,
  ProductionOrder,
  QcInspection,
  WorkOrder,
  Batch,
} from '../src/models/index.js';
import { linkRecords } from '../src/services/analysis.js';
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
let plantA;
let line;
let machines;
let product;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    delete: (url) => request(app).delete(url).set(t),
  };
};

const workOrder = (over = {}) =>
  WorkOrder.create({
    plantId: plantA._id,
    code: `WO-2026-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}`,
    kind: 'breakdown',
    machineId: machines[0].id,
    machineCode: 'M01',
    machineName: 'Filler',
    lineId: line.id,
    title: 'Filler jam',
    source: { kind: 'manual' },
    ...over,
  });

beforeAll(async () => {
  await connectTestDb();
  plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['admin', 'admin', plantA],
    ['managerA', 'plantManager', plantA],
    ['operatorA', 'operator', plantA],
    ['techA', 'maintenanceTech', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    tokens[key] = (await login(app, await createUser({ role, plant }))).token;
  }
  const created = await as('managerA').post('/api/v1/lines', { name: 'Search line' });
  machines = ['filler', 'qcInspection', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  line = (
    await as('managerA').put(`/api/v1/lines/${created.body.line.id}`, {
      version: 1,
      name: 'Search line',
      description: '',
      layout: { nodes, edges },
      buffers: [],
      machines,
    })
  ).body.line;
  product = (
    await as('managerA').post('/api/v1/products', {
      type: 'liquid',
      name: 'Mango Juice',
      sku: 'MJ-SRCH',
      container: 'pet-bottle',
      material: 'PET plastic',
      pricePaise: 4500,
      fill: { volumeMl: 500 },
      qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
    })
  ).body.product;
});
afterAll(disconnectTestDb);

describe('search', () => {
  test('finds records in scope, only of types the role can open', async () => {
    await workOrder({ code: 'WO-2026-0100', title: 'Mango filler leak' });
    const res = await as('managerA').get('/api/v1/search?q=mango');
    expect(res.status).toBe(200);
    const types = res.body.data.map((r) => r.type);
    expect(types).toEqual(expect.arrayContaining(['product', 'workOrder']));
    expect(res.body.data.find((r) => r.type === 'product')).toMatchObject({
      label: 'Mango Juice',
      path: `/products/${product.id}`,
    });
    expect(res.body.data.find((r) => r.type === 'workOrder').path).toMatch(/^\/maintenance\?wo=/);

    const m = await as('operatorA').get('/api/v1/search?q=M02');
    expect(m.body.data).toEqual([
      expect.objectContaining({
        type: 'machine',
        label: `M02 ${machines[1].name}`,
        path: `/line-designer/${line.id}`,
      }),
    ]);
    // Operators cannot open maintenance: no work orders.
    const op = await as('operatorA').get('/api/v1/search?q=mango');
    expect(op.body.data.map((r) => r.type)).not.toContain('workOrder');
    // Another plant sees nothing of plant A.
    expect((await as('managerB').get('/api/v1/search?q=mango')).body.data).toEqual([]);
    expect((await as('managerA').get('/api/v1/search?q=m')).status).toBe(400);
    // Regex characters are matched literally.
    expect((await as('managerA').get('/api/v1/search?q=.*')).body.data).toEqual([]);
  });
});

describe('delete guards', () => {
  test('a machine with open work orders cannot be removed', async () => {
    const target = machines[2];
    const wo = await workOrder({ machineId: target.id, machineCode: 'M03', status: 'open' });
    const res = await as('managerA').delete(`/api/v1/machines/${target.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({ workOrders: 1 });
    await WorkOrder.updateOne({ _id: wo._id }, { $set: { status: 'done' } });
    expect((await as('managerA').delete(`/api/v1/machines/${target.id}`)).status).toBe(200);
  });

  test('a product used by production orders cannot be deleted', async () => {
    const order = await ProductionOrder.create({
      plantId: plantA._id,
      code: 'PO-2026-0001',
      productId: product.id,
      productName: product.name,
      productSku: product.sku,
      productType: 'liquid',
      quantity: 100,
      dueDate: new Date(),
    });
    const res = await as('managerA').delete(`/api/v1/products/${product.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({ orders: 1 });
    await ProductionOrder.deleteOne({ _id: order._id });
  });

  test('a plant with orders, inventory or work orders cannot be deleted', async () => {
    const empty = await createPlant({ name: 'Gamma', code: 'GAMMA' });
    await InventoryItem.create({
      plantId: empty._id,
      sku: 'BTL-1',
      name: 'Bottle',
      category: Object.values(InventoryItem.schema.path('category').enumValues)[0],
      stock: 10,
    });
    const res = await as('admin').delete(`/api/v1/plants/${empty._id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({ orders: 0, inventoryItems: 1, workOrders: 0 });
    await InventoryItem.deleteMany({ plantId: empty._id });
    expect((await as('admin').delete(`/api/v1/plants/${empty._id}`)).status).toBe(204);
    expect(await Plant.exists({ _id: empty._id })).toBeNull();
  });
});

describe('shift records link to real work orders and QC inspections', () => {
  test('breakdown → latest breakdown work order; rework → latest failed inspection', async () => {
    const m = machines[0];
    await workOrder({ code: 'WO-2026-0001', createdAt: new Date('2026-01-01') });
    const latest = await workOrder({ code: 'WO-2026-0002', title: 'Valve replaced' });
    await workOrder({ code: 'WO-2026-0003', kind: 'preventive' });
    const batch = await Batch.create({
      plantId: plantA._id,
      orderId: oid(),
      lineId: line.id,
      code: 'PO-2026-0009/1',
      productId: product.id,
      productName: product.name,
      productType: 'liquid',
      quantity: 10,
      dueDate: new Date(),
      sequence: 1,
    });
    const qc = await QcInspection.create({
      plantId: plantA._id,
      clientId: 'c1',
      batchId: batch._id,
      batchCode: batch.code,
      orderId: batch.orderId,
      lineId: line.id,
      productId: product.id,
      productType: 'liquid',
      unitId: 'U-7',
      attempt: 1,
      checks: {},
      failed: ['labelOffsetMm'],
      result: 'rework',
      inspectedAt: new Date(),
      inspectorId: oid(),
    });
    const ref = { id: m.id, code: 'M01', name: 'Filler' };
    const machineSource = { model: 'Machine', id: m.id, label: 'M01 Filler' };
    const docs = await linkRecords({ plantId: plantA._id, lineId: line.id }, [
      { cause: 'breakdown', to: ref, source: machineSource },
      { cause: 'rework', to: ref, source: machineSource },
      { cause: 'process', to: ref, source: machineSource },
      { cause: 'breakdown', to: { id: machines[1].id }, source: machineSource },
    ]);
    expect(docs[0].source).toEqual({
      model: 'WorkOrder',
      id: latest._id,
      label: 'WO-2026-0002 Valve replaced',
    });
    expect(docs[1].source).toEqual({
      model: 'QcInspection',
      id: qc._id,
      label: 'QC PO-2026-0009/1 unit U-7: labelOffsetMm',
    });
    expect(docs[2].source).toBe(machineSource);
    // No work order for that machine: the machine stays the source.
    expect(docs[3].source).toBe(machineSource);
  });
});

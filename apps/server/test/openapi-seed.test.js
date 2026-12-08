import request from 'supertest';
import bcrypt from 'bcrypt';
import { ROLE_VALUES, designIssues } from '@factoryflow/shared';
import { createAuthRouter, AUTH_MOUNT } from '../src/routes/auth.js';
import { createUsersRouter, USERS_MOUNT } from '../src/routes/users.js';
import { createPlantsRouter, PLANTS_MOUNT } from '../src/routes/plants.js';
import { createLinesRouter, LINES_MOUNT } from '../src/routes/lines.js';
import { createMachinesRouter, MACHINES_MOUNT } from '../src/routes/machines.js';
import { createProductsRouter, PRODUCTS_MOUNT } from '../src/routes/products.js';
import { createScenariosRouter, SCENARIOS_MOUNT } from '../src/routes/scenarios.js';
import { createSimulationsRouter, SIMULATIONS_MOUNT } from '../src/routes/simulations.js';
import { ANALYSIS_MOUNT, createAnalysisRouter } from '../src/routes/analysis.js';
import { ORDERS_MOUNT, createOrdersRouter } from '../src/routes/orders.js';
import { SCHEDULES_MOUNT, createSchedulesRouter } from '../src/routes/schedules.js';
import {
  INVENTORY_MOUNT,
  STOCK_MOVEMENTS_MOUNT,
  createInventoryRouter,
  createStockMovementsRouter,
} from '../src/routes/inventory.js';
import { QC_MOUNT, TRACE_MOUNT, createQcRouter, createTraceRouter } from '../src/routes/qc.js';
import {
  MAINTENANCE_MOUNT,
  NOTIFICATIONS_MOUNT,
  WORK_ORDERS_MOUNT,
  createMaintenanceRouter,
  createNotificationsRouter,
  createWorkOrdersRouter,
} from '../src/routes/maintenance.js';
import {
  ANALYTICS_MOUNT,
  AUDIT_MOUNT,
  PRODUCTION_LOGS_MOUNT,
  REPORTS_MOUNT,
  createAnalyticsRouter,
  createAuditRouter,
  createProductionLogsRouter,
  createReportsRouter,
} from '../src/routes/analytics.js';
import { OPTIMISER_MOUNT, createOptimiserRouter } from '../src/routes/optimiser.js';
import { healthRouter } from '../src/routes/health.js';
import { createRateLimiters } from '../src/middleware/rate-limit.js';
import {
  Batch,
  InventoryItem,
  Line,
  Machine,
  Plant,
  Product,
  ProductionLog,
  ProductionOrder,
  QcInspection,
  Report,
  RunFlow,
  Scenario,
  SimulationRun,
  StockMovement,
  User,
  WorkOrder,
} from '../src/models/index.js';
import { DEFAULT_SEED_PASSWORD, SEED_PLANT, seedDatabase } from '../src/seed.js';
import {
  buildTestContext,
  captureMailer,
  connectTestDb,
  disconnectTestDb,
  login,
  testConfig,
} from './helpers.js';

const { app, config } = buildTestContext();

function routesOf(router, mount = '') {
  return router.stack
    .filter((layer) => layer.route)
    .flatMap((layer) =>
      Object.keys(layer.route.methods).map(
        (method) => `${method} ${`${mount}${layer.route.path}`.replace(/\/$/, '') || '/'}`,
      ),
    );
}

describe('OpenAPI', () => {
  test('every route is documented', async () => {
    const cfg = testConfig();
    const deps = { config: cfg, mailer: captureMailer(), limiters: createRateLimiters(cfg) };
    const routes = [
      ...routesOf(healthRouter),
      ...routesOf(createAuthRouter(deps), AUTH_MOUNT),
      ...routesOf(createUsersRouter(deps), USERS_MOUNT),
      ...routesOf(createPlantsRouter(deps), PLANTS_MOUNT),
      ...routesOf(createLinesRouter(deps), LINES_MOUNT),
      ...routesOf(createMachinesRouter(deps), MACHINES_MOUNT),
      ...routesOf(createProductsRouter(deps), PRODUCTS_MOUNT),
      ...routesOf(createScenariosRouter(deps), SCENARIOS_MOUNT),
      ...routesOf(createSimulationsRouter(deps), SIMULATIONS_MOUNT),
      ...routesOf(createAnalysisRouter(deps), ANALYSIS_MOUNT),
      ...routesOf(createOrdersRouter(deps), ORDERS_MOUNT),
      ...routesOf(createSchedulesRouter(deps), SCHEDULES_MOUNT),
      ...routesOf(createInventoryRouter(deps), INVENTORY_MOUNT),
      ...routesOf(createStockMovementsRouter(deps), STOCK_MOVEMENTS_MOUNT),
      ...routesOf(createQcRouter(deps), QC_MOUNT),
      ...routesOf(createTraceRouter(deps), TRACE_MOUNT),
      ...routesOf(createWorkOrdersRouter(deps), WORK_ORDERS_MOUNT),
      ...routesOf(createMaintenanceRouter(deps), MAINTENANCE_MOUNT),
      ...routesOf(createNotificationsRouter(deps), NOTIFICATIONS_MOUNT),
      ...routesOf(createProductionLogsRouter(deps), PRODUCTION_LOGS_MOUNT),
      ...routesOf(createAnalyticsRouter(deps), ANALYTICS_MOUNT),
      ...routesOf(createReportsRouter(deps), REPORTS_MOUNT),
      ...routesOf(createAuditRouter(deps), AUDIT_MOUNT),
      ...routesOf(createOptimiserRouter(deps), OPTIMISER_MOUNT),
    ];
    const res = await request(app).get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    const documented = new Set(
      Object.entries(res.body.paths).flatMap(([path, ops]) =>
        Object.keys(ops).map((m) => `${m} ${path.replace(/\{(\w+)\}/g, ':$1')}`),
      ),
    );
    const missing = routes.filter((r) => !documented.has(r));
    expect(missing).toEqual([]);
    expect(routes.length).toBeGreaterThan(50);
  });

  test('Swagger UI is served in development', async () => {
    const res = await request(app).get('/api/v1/docs/');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/swagger/i);
  });
});

describe('seed', () => {
  beforeAll(connectTestDb);
  afterAll(disconnectTestDb);

  test('creates one plant and one active user per role, idempotently', async () => {
    const first = await seedDatabase(config);
    const second = await seedDatabase(config);
    expect(second.plant.id).toBe(first.plant.id);
    expect(await Plant.countDocuments()).toBe(1);
    expect(first.users.map((u) => u.role).sort()).toEqual([...ROLE_VALUES].sort());
    expect(await User.countDocuments({ status: 'active' })).toBe(5);

    const admin = await User.findOne({ role: 'admin' }).select('+passwordHash');
    expect(await bcrypt.compare(DEFAULT_SEED_PASSWORD, admin.passwordHash)).toBe(true);
    await login(app, admin, DEFAULT_SEED_PASSWORD);
  });

  test('creates three lines, connected in flow order, with two products each', async () => {
    const { lines, products } = await seedDatabase(config);
    expect(lines.map((l) => [l.name, l.machines])).toEqual([
      ['Line A', 6],
      ['Line B', 7],
      ['Line C', 7],
    ]);
    expect(await Line.countDocuments()).toBe(3);
    const flows = {
      'Line A': ['Rinser', 'Filler', 'Capper', 'Labeller', 'QC Inspection', 'Packer'],
      'Line B': [
        'Feeder',
        'Former',
        'Oven / Dryer',
        'Cooling',
        'QC Inspection',
        'Wrapper',
        'Cartoner',
      ],
      'Line C': [
        'Sifter',
        'Blender',
        'Auger Filler',
        'Sealer',
        'Checkweigher',
        'QC Inspection',
        'Case Packer',
      ],
    };
    for (const l of lines) {
      const stored = await Line.findById(l.id).lean();
      const machines = await Machine.find({ lineId: l.id }).lean();
      const dto = { ...stored, machines: machines.map((m) => ({ ...m, id: String(m._id) })) };
      expect(designIssues(dto)).toEqual([]);
      // Walk the edges from the source: the flow order of the line.
      const byId = new Map(machines.map((m) => [String(m._id), m.name]));
      const next = new Map(stored.layout.edges.map((e) => [e.from, e.to]));
      const targets = new Set(stored.layout.edges.map((e) => e.to));
      let node = stored.layout.nodes.find((n) => !targets.has(n.id)).id;
      const order = [];
      while (node) {
        if (byId.has(node)) order.push(byId.get(node));
        node = next.get(node);
      }
      expect(order).toEqual(flows[l.name]);
    }
    expect(products.map((p) => p.sku).sort()).toEqual(
      ['BB-12', 'DP-1000', 'MJ-500', 'MW-1000', 'VT-30', 'WF-1000'].sort(),
    );
    const lineA = lines[0].id;
    const onA = await Product.find({ lineIds: lineA }, { sku: 1 }).lean();
    expect(onA.map((p) => p.sku).sort()).toEqual(['MJ-500', 'MW-1000']);
    // Units per case by line: A 12, B 24, C 6.
    for (const [i, size] of [12, 24, 6].entries()) {
      const made = await Product.find({ lineIds: lines[i].id }, { packSize: 1 }).lean();
      expect(made.map((p) => p.packSize)).toEqual([size, size]);
    }

    // An edited line is left alone by a re-seed, and nothing is duplicated
    await Line.updateOne({ _id: lineA }, { $set: { description: 'edited' } });
    const again = await seedDatabase(config);
    expect(again.lines.map((l) => l.status)).toEqual(['kept', 'kept', 'kept']);
    expect((await Line.findById(lineA).lean()).description).toBe('edited');
    expect(await Product.countDocuments()).toBe(6);
    expect(await Machine.countDocuments()).toBe(20);
  });

  test('upgrades an older Line A in place, keeping its machine ids', async () => {
    const { lines } = await seedDatabase(config);
    const lineA = lines[0].id;
    // An older Line A had no Capper.
    await Machine.deleteOne({ lineId: lineA, code: 'M06' });
    const kept = await Machine.find({ lineId: lineA }).lean();
    const again = await seedDatabase(config);
    expect(again.lines[0]).toMatchObject({ name: 'Line A', status: 'upgraded', machines: 6 });
    const after = await Machine.find({ lineId: lineA }).lean();
    expect(after).toHaveLength(6);
    for (const m of kept) expect(after.some((x) => String(x._id) === String(m._id))).toBe(true);
    const stored = await Line.findById(lineA).lean();
    expect(stored.layout.edges).toHaveLength(10); // six machines, five buffers
  });

  test('adds packaging, orders, QC, work orders, reports and a run per line, once', async () => {
    const first = await seedDatabase(config);
    const again = await seedDatabase(config);
    const plant = await Plant.findOne({ code: SEED_PLANT.code }).lean();
    expect(again.inventory).toEqual({ items: 14, created: 0 });
    expect(await InventoryItem.countDocuments({ plantId: plant._id })).toBe(14);
    expect(await StockMovement.countDocuments({ plantId: plant._id, type: 'receipt' })).toBe(14);
    const bottle = await InventoryItem.findOne({ plantId: plant._id, sku: 'PET-500' }).lean();
    expect(bottle.stock).toBe(60000);
    expect(again).toMatchObject({
      runs: 0,
      orders: 0,
      inspections: 0,
      workOrders: 0,
      productionLogs: 0,
      reports: 0,
    });
    const lineIds = first.lines.map((l) => l.id);
    for (const lineId of lineIds) {
      expect(await ProductionOrder.countDocuments({ lineId })).toBeGreaterThan(0);
      expect(await SimulationRun.countDocuments({ lineId, status: 'succeeded' })).toBe(1);
      // The run's unit flow is stored, packed with its products' case sizes.
      const runFlow = await RunFlow.findOne({ lineId }).lean();
      expect(runFlow.flow.totals.cases).toBeGreaterThan(0);
      expect(runFlow.flow.products.map((p) => p.packSize)).toEqual(
        expect.arrayContaining([{ 0: 12, 1: 24, 2: 6 }[lineIds.indexOf(lineId)]]),
      );
      expect(await WorkOrder.countDocuments({ lineId, kind: 'breakdown' })).toBe(1);
      expect(await Report.countDocuments({ lineId })).toBe(1);
      expect(await Batch.countDocuments({ lineId })).toBeGreaterThan(0);
    }
    expect(await QcInspection.countDocuments()).toBeGreaterThan(60);
  });

  test('each line has its typical bottleneck cause', async () => {
    const { lines } = await seedDatabase(config);
    const causeOf = async (lineId) => {
      const run = await SimulationRun.findOne({ lineId, status: 'succeeded' }).lean();
      const primary = run.bottleneck.machines.find((m) => m.id === run.bottleneck.primaryId);
      const causes = Object.entries(primary.causes).filter(([c]) => c !== 'process');
      return [primary.name, causes.sort((a, b) => b[1] - a[1])[0][0]];
    };
    expect(await causeOf(lines[0].id)).toEqual(['Labeller', 'rework']);
    expect(await causeOf(lines[1].id)).toEqual(['Oven / Dryer', 'breakdown']);
    expect(await causeOf(lines[2].id)).toEqual(['Auger Filler', 'changeover']);
  });

  test('creates one baseline scenario per line, once', async () => {
    const { scenarios, lines } = await seedDatabase(config);
    const again = await seedDatabase(config);
    expect(again.scenarios.map((s) => s.id)).toEqual(scenarios.map((s) => s.id));
    expect(scenarios.map((s) => s.name)).toEqual([
      'Line A baseline',
      'Line B baseline',
      'Line C baseline',
    ]);
    expect(await Scenario.countDocuments()).toBe(3);
    const a = await Scenario.findById(scenarios[0].id).lean();
    expect(String(a.lineId)).toBe(lines[0].id);
    expect(a.config.stations.map((s) => s.code)).toEqual([
      'M01',
      'M02',
      'M06',
      'M03',
      'M04',
      'M05',
    ]);
    expect(a.config.rework).toHaveLength(1);
    expect(a.config.batches[0]).toMatchObject({
      name: 'Mango Juice 500 ml',
      productType: 'liquid',
    });
    const c = await Scenario.findById(scenarios[2].id).lean();
    expect(c.config.batches.length).toBeGreaterThan(1); // Line C alternates products
  });

  test('adds a month of shift production logs per line once, with realistic OEE', async () => {
    const { lines } = await seedDatabase(config);
    const again = await seedDatabase(config);
    expect(again.productionLogs).toBe(0);
    for (const line of lines) {
      const logs = await ProductionLog.find({ lineId: line.id }).lean();
      // 30 days × 3 shifts (the newest night shift may not have ended when tests run near 06:00).
      expect(logs.length).toBeGreaterThanOrEqual(89);
      expect(logs.length).toBeLessThanOrEqual(90);
      expect(new Set(logs.map((l) => `${l.day} ${l.shift}`)).size).toBe(logs.length);
      for (const l of logs) {
        expect(l.oee).toBeGreaterThan(0.4);
        expect(l.oee).toBeLessThan(1);
        expect(l.goodCount).toBeLessThanOrEqual(l.totalCount);
        expect(l.rejects.reduce((a, r) => a + r.count, 0)).toBe(l.totalCount - l.goodCount);
      }
    }
    const reasons = new Set(
      (await ProductionLog.find({}).lean()).flatMap((l) => l.downtime.map((d) => d.reason)),
    );
    expect([...reasons]).toEqual(expect.arrayContaining(['breakdown', 'changeover', 'minorStop']));
  });

  test('refuses a password that breaks the policy', async () => {
    await expect(seedDatabase(config, { password: 'weak' })).rejects.toThrow();
  });
});

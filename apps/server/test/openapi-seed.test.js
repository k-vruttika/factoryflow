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
  InventoryItem,
  Line,
  Machine,
  Plant,
  Product,
  ProductionLog,
  ProductionOrder,
  Scenario,
  StockMovement,
  User,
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

  test('creates Line A with five machines in order and one product of each type', async () => {
    const { line, products } = await seedDatabase(config);
    expect(line.name).toBe('Line A');
    expect(await Line.countDocuments()).toBe(1);
    const machines = await Machine.find({ lineId: line.id }).sort({ code: 1 }).lean();
    expect(machines.map((m) => m.name)).toEqual([
      'Rinser',
      'Filler',
      'Labeller',
      'QC Inspection',
      'Packer',
    ]);
    const stored = await Line.findById(line.id).lean();
    expect(stored.layout.nodes).toHaveLength(6); // five machines and a buffer
    expect(stored.layout.edges).toHaveLength(5);
    expect(
      designIssues({ ...stored, machines: machines.map((m) => ({ ...m, id: String(m._id) })) }),
    ).toEqual([]);
    expect(products.map((p) => p.type).sort()).toEqual(['liquid', 'powder', 'solid']);
    expect(await Product.countDocuments()).toBe(3);

    // An edited Line A is left alone by a re-seed
    await Line.updateOne({ _id: line.id }, { $set: { description: 'edited' } });
    await seedDatabase(config);
    expect((await Line.findById(line.id).lean()).description).toBe('edited');
    expect(await Product.countDocuments()).toBe(3);
  });

  test('adds packaging with opening stock and a few draft orders, once', async () => {
    await seedDatabase(config);
    const again = await seedDatabase(config);
    const plant = await Plant.findOne({ code: SEED_PLANT.code }).lean();
    expect(again.inventory).toEqual({ items: 7, created: 0 });
    expect(await InventoryItem.countDocuments({ plantId: plant._id })).toBe(7);
    expect(await StockMovement.countDocuments({ plantId: plant._id, type: 'receipt' })).toBe(7);
    const bottle = await InventoryItem.findOne({ plantId: plant._id, sku: 'PET-500' }).lean();
    expect(bottle.usage).toHaveLength(1);
    expect(bottle.stock).toBe(60000);
    const orders = await ProductionOrder.find({ plantId: plant._id }).sort({ code: 1 }).lean();
    expect(orders).toHaveLength(5);
    expect(orders.every((o) => o.status === 'draft')).toBe(true);
    expect(again.orders).toBe(0);
  });

  test('creates the Line A baseline scenario once, from the line', async () => {
    const { scenario, line } = await seedDatabase(config);
    const again = await seedDatabase(config);
    expect(again.scenario.id).toBe(scenario.id);
    expect(await Scenario.countDocuments()).toBe(1);
    const stored = await Scenario.findById(scenario.id).lean();
    expect(stored.name).toBe('Line A baseline');
    expect(String(stored.lineId)).toBe(line.id);
    expect(stored.config.stations.map((s) => [s.code, s.bufferCapacity])).toEqual([
      ['M01', 2],
      ['M02', 2],
      ['M03', 60],
      ['M04', 2],
      ['M05', 2],
    ]);
    expect(stored.config.rework).toHaveLength(1);
    expect(stored.config.batches[0]).toMatchObject({
      name: 'Mango Juice 500 ml',
      productType: 'liquid',
    });
  });

  test('adds a month of shift production logs once, with realistic OEE', async () => {
    await seedDatabase(config);
    const again = await seedDatabase(config);
    expect(again.productionLogs).toBe(0);
    const logs = await ProductionLog.find({}).lean();
    // 30 days × 3 shifts (the newest night shift may not have ended when tests run near 06:00).
    expect(logs.length).toBeGreaterThanOrEqual(89);
    expect(logs.length).toBeLessThanOrEqual(90);
    expect(new Set(logs.map((l) => `${l.day} ${l.shift}`)).size).toBe(logs.length);
    for (const l of logs) {
      expect(l.oee).toBeGreaterThan(0.5);
      expect(l.oee).toBeLessThan(1);
      expect(l.goodCount).toBeLessThanOrEqual(l.totalCount);
      expect(l.rejects.reduce((a, r) => a + r.count, 0)).toBe(l.totalCount - l.goodCount);
    }
    const reasons = new Set(logs.flatMap((l) => l.downtime.map((d) => d.reason)));
    expect([...reasons].sort()).toEqual(
      expect.arrayContaining(['breakdown', 'changeover', 'minorStop']),
    );
    expect(logs.some((l) => l.notes === 'Filler down 95 min, nozzle replaced')).toBe(true);
  });

  test('refuses a password that breaks the policy', async () => {
    await expect(seedDatabase(config, { password: 'weak' })).rejects.toThrow();
  });
});

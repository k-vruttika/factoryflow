import request from 'supertest';
import bcrypt from 'bcrypt';
import { ROLE_VALUES, designIssues } from '@factoryflow/shared';
import { createAuthRouter, AUTH_MOUNT } from '../src/routes/auth.js';
import { createUsersRouter, USERS_MOUNT } from '../src/routes/users.js';
import { createPlantsRouter, PLANTS_MOUNT } from '../src/routes/plants.js';
import { createLinesRouter, LINES_MOUNT } from '../src/routes/lines.js';
import { createMachinesRouter, MACHINES_MOUNT } from '../src/routes/machines.js';
import { createProductsRouter, PRODUCTS_MOUNT } from '../src/routes/products.js';
import { healthRouter } from '../src/routes/health.js';
import { createRateLimiters } from '../src/middleware/rate-limit.js';
import { Line, Machine, Plant, Product, User } from '../src/models/index.js';
import { DEFAULT_SEED_PASSWORD, seedDatabase } from '../src/seed.js';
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
    expect(routes.length).toBeGreaterThan(40);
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

  test('refuses a password that breaks the policy', async () => {
    await expect(seedDatabase(config, { password: 'weak' })).rejects.toThrow();
  });
});

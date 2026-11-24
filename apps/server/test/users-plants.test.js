import request from 'supertest';
import { ROLE_VALUES, listResponseSchema, plantSchema, userSchema } from '@factoryflow/shared';
import { AuditLog, Plant, RefreshToken, User } from '../src/models/index.js';
import { createPlantScope } from '../src/lib/plant-scope.js';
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

let plantA;
let plantB;
let admin;
let adminToken;

beforeAll(async () => {
  await connectTestDb();
  plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  admin = await createUser({ role: 'admin', plant: plantA });
  adminToken = (await login(app, admin)).token;
});
afterAll(disconnectTestDb);

const as = (token) => ({
  get: (url) => request(app).get(url).set(bearer(token)),
  post: (url, body) => request(app).post(url).set(bearer(token)).send(body),
  patch: (url, body) => request(app).patch(url).set(bearer(token)).send(body),
  delete: (url) => request(app).delete(url).set(bearer(token)),
});

describe('role guard', () => {
  test.each(ROLE_VALUES.filter((r) => r !== 'admin'))(
    '%s cannot reach the user admin routes',
    async (role) => {
      const user = await createUser({ role, plant: plantA });
      const { token } = await login(app, user);
      const api = as(token);
      expect((await api.get('/api/v1/users')).status).toBe(403);
      expect((await api.patch(`/api/v1/users/${user._id}`, { role: 'admin' })).status).toBe(403);
      expect((await api.post('/api/v1/plants', { name: 'X', code: 'XX' })).status).toBe(403);
      expect((await api.get('/api/v1/plants')).status).toBe(200); // viewDashboards
    },
  );

  test('admin can list users', async () => {
    const res = await as(adminToken).get('/api/v1/users');
    expect(res.status).toBe(200);
    listResponseSchema(userSchema).parse(res.body);
  });

  test('unauthenticated requests are 401, not 403', async () => {
    expect((await request(app).get('/api/v1/users')).status).toBe(401);
    expect((await request(app).get('/api/v1/plants')).status).toBe(401);
  });

  test('a role change takes effect on the next request without re-login', async () => {
    const user = await createUser({ role: 'operator', plant: plantA });
    const { token } = await login(app, user);
    expect((await as(token).get('/api/v1/users')).status).toBe(403);
    await as(adminToken).patch(`/api/v1/users/${user._id}`, { role: 'admin' });
    expect((await as(token).get('/api/v1/users')).status).toBe(200);
  });
});

describe('plant scoping', () => {
  test('a user from plant A cannot read plant B', async () => {
    const manager = await createUser({ role: 'plantManager', plant: plantA });
    const { token } = await login(app, manager);
    const api = as(token);

    const own = await api.get(`/api/v1/plants/${plantA._id}`);
    expect(own.status).toBe(200);
    expect(plantSchema.parse(own.body.plant).code).toBe('ALPHA');

    const other = await api.get(`/api/v1/plants/${plantB._id}`);
    expect(other.status).toBe(404);

    const list = await api.get('/api/v1/plants');
    expect(list.body.data.map((p) => p.code)).toEqual(['ALPHA']);
  });

  test('admins see every plant and can narrow users to one plant', async () => {
    const list = await as(adminToken).get('/api/v1/plants?limit=100');
    expect(list.body.data.map((p) => p.code)).toEqual(expect.arrayContaining(['ALPHA', 'BETA']));

    const bUser = await createUser({ plant: plantB });
    const onlyB = await as(adminToken).get(`/api/v1/users?plantId=${plantB._id}&limit=100`);
    expect(onlyB.status).toBe(200);
    expect(onlyB.body.data.every((u) => u.plantId === String(plantB._id))).toBe(true);
    expect(onlyB.body.data.map((u) => u.id)).toContain(String(bUser._id));
  });

  test('the scope helper confines non-admin queries and refuses other plants', async () => {
    const aUser = await createUser({ plant: plantA });
    const bUser = await createUser({ plant: plantB });
    const scopeA = createPlantScope({ role: 'qcInspector', plantId: String(plantA._id) });

    const visible = await User.scoped(scopeA).find({}).lean();
    expect(visible.every((u) => String(u.plantId) === String(plantA._id))).toBe(true);
    expect(visible.map((u) => String(u._id))).toContain(String(aUser._id));
    expect(await User.scoped(scopeA).findById(bUser._id)).toBeNull();
    // Even an explicit filter on plant B cannot escape the scope
    expect(await User.scoped(scopeA).find({ plantId: plantB._id })).toEqual([]);
    expect(() => User.scoped(scopeA, { plantId: plantB._id })).toThrow(/own plant/);
    expect(() => scopeA.assign(plantB._id)).toThrow(/own plant/);
    expect(scopeA.assign()).toBe(String(plantA._id));

    const adminScope = createPlantScope({ role: 'admin', plantId: String(plantA._id) });
    expect(await User.scoped(adminScope).findById(bUser._id)).not.toBeNull();
    expect(() => User.scoped()).toThrow(/plant scope/);
  });
});

describe('users admin', () => {
  test('cursor pagination walks every user exactly once', async () => {
    const plant = await createPlant();
    for (let i = 0; i < 7; i++) await createUser({ plant, name: `Pager ${i}` });
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const qs = new URLSearchParams({ plantId: String(plant._id), limit: '3', sort: 'name' });
      if (cursor) qs.set('cursor', cursor);
      const res = await as(adminToken).get(`/api/v1/users?${qs}`);
      expect(res.status).toBe(200);
      seen.push(...res.body.data.map((u) => u.name));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual([...seen].sort());
    expect(new Set(seen).size).toBe(7);
  });

  test('descending sort, search and filters', async () => {
    const plant = await createPlant();
    await createUser({ plant, name: 'Zed Search', role: 'operator' });
    await createUser({ plant, name: 'Amy Search', role: 'qcInspector' });
    const base = `/api/v1/users?plantId=${plant._id}`;
    const desc = await as(adminToken).get(`${base}&sort=-name`);
    expect(desc.body.data.map((u) => u.name)).toEqual(['Zed Search', 'Amy Search']);
    const q = await as(adminToken).get(`${base}&q=amy`);
    expect(q.body.data.map((u) => u.name)).toEqual(['Amy Search']);
    const role = await as(adminToken).get(`${base}&role=operator`);
    expect(role.body.data.map((u) => u.name)).toEqual(['Zed Search']);
    expect((await as(adminToken).get(`${base}&sort=passwordHash`)).status).toBe(400);
    expect((await as(adminToken).get(`${base}&cursor=garbage`)).status).toBe(400);
  });

  test('role change writes an audit entry with before and after', async () => {
    const user = await createUser({ role: 'operator', plant: plantA });
    const res = await as(adminToken).patch(`/api/v1/users/${user._id}`, { role: 'qcInspector' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('qcInspector');
    const entry = await AuditLog.findOne({ entityId: user._id, action: 'user.roleChange' }).lean();
    expect(entry).toMatchObject({
      before: { role: 'operator' },
      after: { role: 'qcInspector' },
      entityType: 'user',
    });
    expect(String(entry.userId)).toBe(String(admin._id));
    expect(String(entry.plantId)).toBe(String(plantA._id));
    expect(entry.requestId).toBeTruthy();
  });

  test('deactivate revokes sessions and blocks sign-in; reactivate restores it', async () => {
    const user = await createUser({ plant: plantA });
    const { token } = await login(app, user);
    const res = await as(adminToken).delete(`/api/v1/users/${user._id}`);
    expect(res.status).toBe(200);
    expect(res.body.user.status).toBe('deactivated');
    expect(await RefreshToken.countDocuments({ userId: user._id, revokedAt: null })).toBe(0);
    expect((await as(token).get('/api/v1/auth/me')).status).toBe(401);
    await expect(login(app, user)).rejects.toThrow(/403/);
    expect(await AuditLog.exists({ entityId: user._id, action: 'user.deactivate' })).toBeTruthy();

    await as(adminToken).patch(`/api/v1/users/${user._id}`, { status: 'active' });
    await login(app, user);
    expect(await AuditLog.exists({ entityId: user._id, action: 'user.reactivate' })).toBeTruthy();
  });

  test('admins cannot change their own role or deactivate themselves', async () => {
    const self = as(adminToken);
    expect((await self.patch(`/api/v1/users/${admin._id}`, { role: 'operator' })).status).toBe(409);
    expect((await self.delete(`/api/v1/users/${admin._id}`)).status).toBe(409);
  });

  test('moving a user to an unknown plant is a 404; bad ids are 400', async () => {
    const user = await createUser({ plant: plantA });
    const res = await as(adminToken).patch(`/api/v1/users/${user._id}`, {
      plantId: '0123456789abcdef01234567',
    });
    expect(res.status).toBe(404);
    expect((await as(adminToken).get('/api/v1/users/not-an-id')).status).toBe(400);
  });
});

describe('plants admin', () => {
  test('create, update and delete write audit entries', async () => {
    const created = await as(adminToken).post('/api/v1/plants', {
      name: 'Gamma Works',
      code: 'gamma',
      location: 'Mysuru',
      shifts: [{ name: 'A', start: '06:00', end: '14:00' }],
    });
    expect(created.status).toBe(201);
    const plant = plantSchema.parse(created.body.plant);
    expect(plant.code).toBe('GAMMA');

    const updated = await as(adminToken).patch(`/api/v1/plants/${plant.id}`, {
      location: 'Hubballi',
    });
    expect(updated.body.plant.location).toBe('Hubballi');

    const dup = await as(adminToken).post('/api/v1/plants', { name: 'gamma works', code: 'G2' });
    expect(dup.status).toBe(409);

    expect((await as(adminToken).delete(`/api/v1/plants/${plant.id}`)).status).toBe(204);
    expect(await Plant.findById(plant.id)).toBeNull();

    const actions = await AuditLog.find({ entityId: plant.id })
      .sort({ createdAt: 1 })
      .distinct('action');
    expect(actions.sort()).toEqual(['plant.create', 'plant.delete', 'plant.update']);
  });

  test('a plant with users cannot be deleted', async () => {
    const res = await as(adminToken).delete(`/api/v1/plants/${plantB._id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details.users).toBeGreaterThan(0);
  });
});

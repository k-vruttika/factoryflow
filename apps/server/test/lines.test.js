import mongoose from 'mongoose';
import request from 'supertest';
import {
  defaultMachine,
  lineSchema,
  lineSummarySchema,
  listResponseSchema,
} from '@factoryflow/shared';
import { AuditLog, Line, Machine } from '../src/models/index.js';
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

let plantA;
let plantB;
const tokens = {};
const users = {};

beforeAll(async () => {
  await connectTestDb();
  plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['admin', 'admin', plantA],
    ['managerA', 'plantManager', plantA],
    ['managerA2', 'plantManager', plantA],
    ['operatorA', 'operator', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    users[key] = await createUser({ role, plant, name: `${key} person` });
    tokens[key] = (await login(app, users[key])).token;
  }
});
afterAll(disconnectTestDb);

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

/** A straight-chain design of the given machine types. */
function chain(types, { name = 'Line', buffers = [] } = {}) {
  const machines = types.map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  return { name, description: '', layout: { nodes, edges }, buffers, machines };
}

let seq = 0;
async function newLine(who = 'managerA', name) {
  seq += 1;
  const res = await as(who).post('/api/v1/lines', { name: name ?? `Line ${seq}` });
  expect(res.status).toBe(201);
  return res.body.line;
}

async function savedLine(types = ['rinser', 'filler', 'packer'], who = 'managerA') {
  const line = await newLine(who);
  const res = await as(who).put(`/api/v1/lines/${line.id}`, {
    version: line.version,
    ...chain(types, { name: line.name }),
  });
  expect(res.status).toBe(200);
  return res.body.line;
}

describe('lines CRUD and design save', () => {
  test('create starts at version 1 and writes an audit entry', async () => {
    const line = await newLine('managerA', 'Bottling 1');
    expect(lineSchema.parse(line)).toMatchObject({ version: 1, machines: [], name: 'Bottling 1' });
    expect(line.plantId).toBe(String(plantA._id));
    expect(line.updatedBy.name).toBe('managerA person');
    expect(await AuditLog.countDocuments({ action: 'line.create', entityId: line.id })).toBe(1);
    // names are unique per plant, case-insensitively
    const dupe = await as('managerA').post('/api/v1/lines', { name: 'bottling 1' });
    expect(dupe.status).toBe(409);
    // another plant may reuse it
    expect((await as('managerB').post('/api/v1/lines', { name: 'Bottling 1' })).status).toBe(201);
  });

  test('PUT saves layout and machines and increments the version', async () => {
    const line = await newLine();
    const design = chain(['rinser', 'filler', 'labeller', 'qcInspection', 'packer'], {
      name: line.name,
    });
    const res = await as('managerA').put(`/api/v1/lines/${line.id}`, { version: 1, ...design });
    expect(res.status).toBe(200);
    const saved = lineSchema.parse(res.body.line);
    expect(saved.version).toBe(2);
    expect(saved.machines.map((m) => m.code)).toEqual(['M01', 'M02', 'M03', 'M04', 'M05']);
    expect(saved.layout.edges).toHaveLength(4);
    // node id === machine id, and machines carry the plant for scoping
    const stored = await Machine.find({ lineId: line.id }).lean();
    expect(stored.map((m) => String(m._id)).sort()).toEqual(
      design.machines.map((m) => m.id).sort(),
    );
    expect(stored.every((m) => String(m.plantId) === String(plantA._id))).toBe(true);
    const audit = await AuditLog.findOne({ action: 'line.update', entityId: line.id }).lean();
    expect(audit.summary).toMatch(/\+5 machine\(s\)/);
    expect(audit.after.machines).toHaveLength(5);
  });

  test('a stale save returns 409 with the current line and changes nothing', async () => {
    const line = await savedLine();
    // Another editor saves first (v2 -> v3)
    const theirs = { version: 2, ...line, name: line.name };
    delete theirs.id;
    const fresh = await as('managerA2').put(`/api/v1/lines/${line.id}`, {
      version: 2,
      name: line.name,
      description: 'changed by A2',
      layout: line.layout,
      buffers: line.buffers,
      machines: line.machines.map(
        ({ lineId: _l, plantId: _p, createdAt: _c, updatedAt: _u, ...m }) => m,
      ),
    });
    expect(fresh.status).toBe(200);
    expect(fresh.body.line.version).toBe(3);

    // The first editor still thinks it is version 2
    const stale = await as('managerA').put(`/api/v1/lines/${line.id}`, {
      version: 2,
      ...chain(['filler'], { name: line.name }),
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('CONFLICT');
    expect(stale.body.error.message).toMatch(/managerA2 person/);
    const current = lineSchema.parse(stale.body.error.details.current);
    expect(current.version).toBe(3);
    expect(current.description).toBe('changed by A2');
    expect(current.machines).toHaveLength(3);
    expect(await Machine.countDocuments({ lineId: line.id })).toBe(3);
  });

  test('two saves racing from the same version: exactly one wins', async () => {
    const line = await savedLine();
    const body = (desc) => ({
      version: 2,
      ...chain(['rinser'], { name: line.name }),
      description: desc,
    });
    const results = await Promise.all([
      as('managerA').put(`/api/v1/lines/${line.id}`, body('one')),
      as('managerA2').put(`/api/v1/lines/${line.id}`, body('two')),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await Line.findById(line.id).lean()).version).toBe(3);
  });

  test('PUT without a version is a 400', async () => {
    const line = await newLine();
    const res = await as('managerA').put(
      `/api/v1/lines/${line.id}`,
      chain([], { name: line.name }),
    );
    expect(res.status).toBe(400);
    expect(res.body.error.details.some((d) => d.path.includes('version'))).toBe(true);
  });

  test('an invalid design is rejected with the problem paths', async () => {
    const line = await newLine();
    const design = chain(['rinser', 'filler', 'packer'], { name: line.name });
    const [a, , c] = design.machines;
    design.layout.edges.push({ id: oid(), from: a.id, to: c.id }); // M01 feeds two steps
    const res = await as('managerA').put(`/api/v1/lines/${line.id}`, { version: 1, ...design });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.message)).toContain(
      'A node can feed only one next step',
    );
    expect((await Line.findById(line.id).lean()).version).toBe(1);
  });

  test('swapping two codes, editing and removing machines all sync', async () => {
    const line = await savedLine(['rinser', 'filler', 'packer']);
    const [m1, m2, m3] = line.machines;
    const strip = ({ lineId: _l, plantId: _p, createdAt: _c, updatedAt: _u, ...m }) => m;
    const res = await as('managerA').put(`/api/v1/lines/${line.id}`, {
      version: line.version,
      name: line.name,
      description: '',
      layout: {
        nodes: line.layout.nodes.filter((n) => n.id !== m3.id),
        edges: line.layout.edges.filter((e) => e.to !== m3.id),
      },
      buffers: [],
      machines: [
        { ...strip(m1), code: 'M02', speed: 99 },
        { ...strip(m2), code: 'M01' },
      ],
    });
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.line.machines.map((m) => [m.id, m]));
    expect(byId[m1.id]).toMatchObject({ code: 'M02', speed: 99 });
    expect(byId[m2.id].code).toBe('M01');
    expect(await Machine.exists({ _id: m3.id })).toBeNull();
  });

  test('a machine id from another line cannot be claimed', async () => {
    const other = await savedLine(['rinser']);
    const line = await newLine();
    const design = chain(['rinser'], { name: line.name });
    const stolenId = other.machines[0].id;
    design.machines[0].id = stolenId;
    design.layout.nodes[0].id = stolenId;
    const res = await as('managerA').put(`/api/v1/lines/${line.id}`, { version: 1, ...design });
    expect(res.status).toBe(400);
    expect((await Machine.findById(stolenId).lean()).lineId.toString()).toBe(other.id);
  });

  test('buffers are saved as nodes with capacity', async () => {
    const line = await newLine();
    const design = chain(['rinser', 'filler'], { name: line.name });
    const buffer = { id: oid(), name: 'Table', capacity: 40 };
    design.buffers = [buffer];
    design.layout.nodes.push({ id: buffer.id, kind: 'buffer', x: 600, y: 120 });
    design.layout.edges.push({ id: oid(), from: design.machines[1].id, to: buffer.id });
    const res = await as('managerA').put(`/api/v1/lines/${line.id}`, { version: 1, ...design });
    expect(res.status).toBe(200);
    expect(res.body.line.buffers).toEqual([buffer]);
  });

  test('list shows machines in flow order, counts and the last editor', async () => {
    const line = await savedLine(['packer', 'rinser']);
    const res = await as('managerA').get(`/api/v1/lines?q=${encodeURIComponent(line.name)}`);
    expect(res.status).toBe(200);
    const page = listResponseSchema(lineSummarySchema).parse(res.body);
    const item = page.data.find((l) => l.id === line.id);
    expect(item.machines.map((m) => `${m.code} ${m.type}`)).toEqual(['M01 packer', 'M02 rinser']);
    expect(item.machineCount).toBe(2);
    expect(item.updatedBy.name).toBe('managerA person');
  });

  test('list paginates with a cursor', async () => {
    const a = await as('managerA').get('/api/v1/lines?limit=2&sort=createdAt');
    expect(a.body.data).toHaveLength(2);
    expect(a.body.nextCursor).toEqual(expect.any(String));
    const b = await as('managerA').get(
      `/api/v1/lines?limit=2&sort=createdAt&cursor=${a.body.nextCursor}`,
    );
    expect(b.status).toBe(200);
    const ids = new Set(a.body.data.map((l) => l.id));
    expect(b.body.data.some((l) => ids.has(l.id))).toBe(false);
  });

  test('delete removes the line and its machines, with an audit entry', async () => {
    const line = await savedLine(['rinser', 'filler']);
    expect((await as('managerA').delete(`/api/v1/lines/${line.id}`)).status).toBe(204);
    expect(await Line.exists({ _id: line.id })).toBeNull();
    expect(await Machine.countDocuments({ lineId: line.id })).toBe(0);
    const audit = await AuditLog.findOne({ action: 'line.delete', entityId: line.id }).lean();
    expect(audit.before.machines).toHaveLength(2);
  });
});

describe('machines routes', () => {
  test('POST adds a machine with the next code, placed and versioned', async () => {
    const line = await savedLine(['rinser', 'filler']);
    const res = await as('managerA').post('/api/v1/machines', {
      lineId: line.id,
      ...defaultMachine('packer'),
      code: undefined,
    });
    expect(res.status).toBe(201);
    expect(res.body.machine.code).toBe('M03');
    expect(res.body.line.version).toBe(line.version + 1);
    const full = (await as('managerA').get(`/api/v1/lines/${line.id}`)).body.line;
    const node = full.layout.nodes.find((n) => n.id === res.body.machine.id);
    expect(node.x).toBeGreaterThan(Math.max(...line.layout.nodes.map((n) => n.x)));
    expect(
      await AuditLog.countDocuments({ action: 'machine.create', entityId: res.body.machine.id }),
    ).toBe(1);
  });

  test('PATCH edits parameters and bumps the line version', async () => {
    const line = await savedLine(['rinser']);
    const [m] = line.machines;
    const res = await as('managerA').patch(`/api/v1/machines/${m.id}`, {
      mtbfMin: 1234,
      cycleTime: { kind: 'fixed', value: 2 },
    });
    expect(res.status).toBe(200);
    expect(res.body.machine).toMatchObject({
      mtbfMin: 1234,
      cycleTime: { kind: 'fixed', value: 2 },
    });
    expect(res.body.line.version).toBe(line.version + 1);
    const bad = await as('managerA').patch(`/api/v1/machines/${m.id}`, { rejectRate: 2 });
    expect(bad.status).toBe(400);
  });

  test('PATCH to a code already on the line is a 400', async () => {
    const line = await savedLine(['rinser', 'filler']);
    const res = await as('managerA').patch(`/api/v1/machines/${line.machines[1].id}`, {
      code: 'M01',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toBe('Duplicate code M01');
  });

  test('DELETE reconnects the neighbours', async () => {
    const line = await savedLine(['rinser', 'filler', 'packer']);
    const [m1, m2, m3] = line.machines;
    const res = await as('managerA').delete(`/api/v1/machines/${m2.id}`);
    expect(res.status).toBe(200);
    const full = (await as('managerA').get(`/api/v1/lines/${line.id}`)).body.line;
    expect(full.machines.map((m) => m.id)).toEqual([m1.id, m3.id]);
    expect(full.layout.edges.map((e) => [e.from, e.to])).toEqual([[m1.id, m3.id]]);
  });

  test('list filters by line and type', async () => {
    const line = await savedLine(['rinser', 'filler', 'filler']);
    const res = await as('managerA').get(`/api/v1/machines?lineId=${line.id}&type=filler`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((m) => m.code)).toEqual(['M02', 'M03']);
  });
});

describe('roles', () => {
  test('an operator can read lines and machines but not change them', async () => {
    const line = await savedLine(['rinser']);
    const op = as('operatorA');
    expect((await op.get('/api/v1/lines')).status).toBe(200);
    expect((await op.get(`/api/v1/lines/${line.id}`)).status).toBe(200);
    expect((await op.get(`/api/v1/machines/${line.machines[0].id}`)).status).toBe(200);
    expect((await op.post('/api/v1/lines', { name: 'Nope' })).status).toBe(403);
    expect((await op.put(`/api/v1/lines/${line.id}`, { version: 2, ...chain([]) })).status).toBe(
      403,
    );
    expect((await op.delete(`/api/v1/lines/${line.id}`)).status).toBe(403);
    expect((await op.patch(`/api/v1/machines/${line.machines[0].id}`, { speed: 1 })).status).toBe(
      403,
    );
    expect((await op.delete(`/api/v1/machines/${line.machines[0].id}`)).status).toBe(403);
  });
});

describe('plant scoping', () => {
  test('plant B cannot see or touch any of plant A’s lines or machines', async () => {
    const line = await savedLine(['rinser', 'filler']);
    const [m] = line.machines;
    const b = as('managerB');

    const list = await b.get('/api/v1/lines?limit=100');
    expect(list.status).toBe(200);
    expect(list.body.data.every((l) => l.plantId === String(plantB._id))).toBe(true);
    expect((await b.get(`/api/v1/lines?plantId=${plantA._id}`)).status).toBe(403);

    expect((await b.get(`/api/v1/lines/${line.id}`)).status).toBe(404);
    expect(
      (
        await b.put(`/api/v1/lines/${line.id}`, {
          version: line.version,
          ...chain([], { name: 'x' }),
        })
      ).status,
    ).toBe(404);
    expect((await b.delete(`/api/v1/lines/${line.id}`)).status).toBe(404);
    const imp = await request(app)
      .post(`/api/v1/lines/${line.id}/import`)
      .set(bearer(tokens.managerB))
      .set('Content-Type', 'text/csv')
      .send('code,type\nM09,filler\n');
    expect(imp.status).toBe(404);

    const machines = await b.get(`/api/v1/machines?lineId=${line.id}`);
    expect(machines.status).toBe(200);
    expect(machines.body.data).toEqual([]);
    expect((await b.get(`/api/v1/machines/${m.id}`)).status).toBe(404);
    expect((await b.patch(`/api/v1/machines/${m.id}`, { speed: 1 })).status).toBe(404);
    expect((await b.delete(`/api/v1/machines/${m.id}`)).status).toBe(404);
    expect(
      (await b.post('/api/v1/machines', { lineId: line.id, ...defaultMachine('rinser') })).status,
    ).toBe(404);

    // nothing changed
    expect((await Line.findById(line.id).lean()).version).toBe(line.version);
  });

  test('admins see every plant and can narrow to one', async () => {
    await newLine('managerB');
    const all = await as('admin').get('/api/v1/lines?limit=100');
    const plants = new Set(all.body.data.map((l) => l.plantId));
    expect(plants).toEqual(new Set([String(plantA._id), String(plantB._id)]));
    const onlyB = await as('admin').get(`/api/v1/lines?limit=100&plantId=${plantB._id}`);
    expect(onlyB.body.data.every((l) => l.plantId === String(plantB._id))).toBe(true);
  });

  test('admins can create a line in another plant; managers cannot', async () => {
    const res = await as('admin').post('/api/v1/lines', {
      name: 'Admin made',
      plantId: String(plantB._id),
    });
    expect(res.status).toBe(201);
    expect(res.body.line.plantId).toBe(String(plantB._id));
    const denied = await as('managerA').post('/api/v1/lines', {
      name: 'X',
      plantId: String(plantB._id),
    });
    expect(denied.status).toBe(403);
  });

  test('a plant with lines cannot be deleted', async () => {
    const plant = await createPlant();
    await Line.create({ plantId: plant._id, name: 'Keep me' });
    const res = await as('admin').delete(`/api/v1/plants/${plant._id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details.lines).toBe(1);
  });
});

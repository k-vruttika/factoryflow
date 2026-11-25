import mongoose from 'mongoose';
import request from 'supertest';
import { defaultMachine, listResponseSchema, scenarioSchema } from '@factoryflow/shared';
import { AuditLog, Scenario, SimulationRun, jobKeyOf } from '../src/models/index.js';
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
const tokens = {};

beforeAll(async () => {
  await connectTestDb();
  plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['admin', 'admin', plantA],
    ['managerA', 'plantManager', plantA],
    ['operatorA', 'operator', plantA],
    ['qcA', 'qcInspector', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    tokens[key] = (
      await login(app, await createUser({ role, plant, name: `${key} person` }))
    ).token;
  }
});
afterAll(disconnectTestDb);

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    delete: (url) => request(app).delete(url).set(t),
  };
};

/** A line Rinser -> Filler -> buffer(40) -> Labeller -> QC -> Packer, saved through the API. */
let lineSeq = 0;
async function lineA(who = 'managerA', { connected = true } = {}) {
  lineSeq += 1;
  const created = await as(who).post('/api/v1/lines', { name: `Line ${lineSeq}` });
  expect(created.status).toBe(201);
  const types = ['rinser', 'filler', 'labeller', 'qcInspection', 'packer'];
  const machines = types.map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const bufferId = oid();
  const ids = [machines[0].id, machines[1].id, bufferId, ...machines.slice(2).map((m) => m.id)];
  const nodes = ids.map((id, i) => ({
    id,
    kind: id === bufferId ? 'buffer' : 'machine',
    x: 40 + i * 200,
    y: 120,
  }));
  let edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  if (!connected) edges = edges.slice(0, 2);
  const res = await as(who).put(`/api/v1/lines/${created.body.line.id}`, {
    version: 1,
    name: created.body.line.name,
    description: '',
    layout: { nodes, edges },
    buffers: [{ id: bufferId, name: 'Accumulation', capacity: 40 }],
    machines,
  });
  expect(res.status).toBe(200);
  return res.body.line;
}

async function newScenario(who = 'managerA', name = 'Baseline', line) {
  const l = line ?? (await lineA());
  const res = await as(who).post('/api/v1/scenarios', { lineId: l.id, name });
  expect(res.status).toBe(201);
  return { scenario: scenarioSchema.parse(res.body.scenario), line: l };
}

describe('scenarios', () => {
  test('create snapshots the line in flow order with buffers and rework', async () => {
    const { scenario, line } = await newScenario();
    expect(scenario).toMatchObject({
      version: 1,
      parentId: null,
      lineId: line.id,
      name: 'Baseline',
    });
    expect(scenario.config.line).toEqual({ id: line.id, name: line.name, version: line.version });
    expect(scenario.config.stations.map((s) => [s.code, s.bufferCapacity])).toEqual([
      ['M01', 2],
      ['M02', 2],
      ['M03', 40],
      ['M04', 2],
      ['M05', 2],
    ]);
    const qc = scenario.config.stations[3];
    expect(scenario.config.rework).toEqual([
      { fromId: qc.id, toId: scenario.config.stations[2].id, maxAttempts: 1 },
    ]);
    expect(scenario.history).toEqual([
      expect.objectContaining({
        version: 1,
        action: 'create',
        by: expect.objectContaining({ name: 'managerA person' }),
      }),
    ]);
    expect(
      await AuditLog.countDocuments({ action: 'scenario.create', entityId: scenario.id }),
    ).toBe(1);
    // Names are unique per line
    const dupe = await as('managerA').post('/api/v1/scenarios', {
      lineId: line.id,
      name: 'baseline',
    });
    expect(dupe.status).toBe(409);
  });

  test('a line that is not one connected flow cannot become a scenario', async () => {
    const line = await lineA('managerA', { connected: false });
    const res = await as('managerA').post('/api/v1/scenarios', { lineId: line.id, name: 'X' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/one flow/);
  });

  test('PUT saves with the version, records what changed, and a stale save is a 409', async () => {
    const { scenario } = await newScenario('managerA', 'Faster filler');
    const config = structuredClone(scenario.config);
    config.stations[1].speed = 65;
    const res = await as('operatorA').put(`/api/v1/scenarios/${scenario.id}`, {
      version: 1,
      name: scenario.name,
      description: 'Filler at 65',
      config,
    });
    expect(res.status).toBe(200);
    const saved = scenarioSchema.parse(res.body.scenario);
    expect(saved.version).toBe(2);
    expect(saved.config.stations[1].speed).toBe(65);
    expect(saved.history.at(-1)).toMatchObject({
      version: 2,
      action: 'update',
      changes: ['Description changed', 'M02 Filler · speed: 50/min → 65/min'],
    });
    const audit = await AuditLog.findOne({
      action: 'scenario.update',
      entityId: scenario.id,
    }).lean();
    expect(audit.after.config.stations[1].speed).toBe(65);

    const stale = await as('managerA').put(`/api/v1/scenarios/${scenario.id}`, {
      version: 1,
      name: 'Other',
      description: '',
      config,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.current.version).toBe(2);
    expect((await Scenario.findById(scenario.id).lean()).name).toBe('Faster filler');

    // An invalid config (rework going forward) is a 400 and saves nothing
    const bad = structuredClone(config);
    bad.rework = [{ fromId: bad.stations[0].id, toId: bad.stations[4].id, maxAttempts: 1 }];
    const invalid = await as('managerA').put(`/api/v1/scenarios/${scenario.id}`, {
      version: 2,
      name: scenario.name,
      description: '',
      config: bad,
    });
    expect(invalid.status).toBe(400);
  });

  test('clone makes a child version with a free name', async () => {
    const { scenario } = await newScenario('managerA', 'Base');
    const first = await as('managerA').post(`/api/v1/scenarios/${scenario.id}/clone`, {});
    expect(first.status).toBe(201);
    expect(first.body.scenario).toMatchObject({
      name: 'Base (copy)',
      parentId: scenario.id,
      version: 1,
      config: scenario.config,
    });
    expect(first.body.scenario.history[0].changes).toEqual(['Cloned from Base v1']);
    const second = await as('managerA').post(`/api/v1/scenarios/${scenario.id}/clone`, {});
    expect(second.body.scenario.name).toBe('Base (copy 2)');
    const named = await as('managerA').post(`/api/v1/scenarios/${scenario.id}/clone`, {
      name: 'Bigger buffer',
    });
    expect(named.body.scenario.name).toBe('Bigger buffer');
    expect(await AuditLog.countDocuments({ action: 'scenario.clone' })).toBeGreaterThanOrEqual(3);

    const list = await as('managerA').get(`/api/v1/scenarios?lineId=${scenario.lineId}&sort=name`);
    expect(
      listResponseSchema(scenarioSchema)
        .parse(list.body)
        .data.map((s) => s.name),
    ).toEqual(['Base', 'Base (copy 2)', 'Base (copy)', 'Bigger buffer']);
  });

  test('delete refuses while a run is active, then removes runs and re-parents clones', async () => {
    const { scenario } = await newScenario('managerA', 'Doomed');
    const child = (await as('managerA').post(`/api/v1/scenarios/${scenario.id}/clone`, {})).body
      .scenario;
    const runId = new mongoose.Types.ObjectId();
    const run = await SimulationRun.create({
      _id: runId,
      plantId: plantA._id,
      lineId: scenario.lineId,
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      scenarioVersion: 1,
      config: scenario.config,
      seed: 1,
      replications: 1,
      shiftMinutes: 60,
      status: 'running',
      jobKey: jobKeyOf(runId, 1),
    });
    expect((await as('managerA').delete(`/api/v1/scenarios/${scenario.id}`)).status).toBe(409);
    await SimulationRun.updateOne({ _id: run._id }, { $set: { status: 'succeeded' } });
    expect((await as('managerA').delete(`/api/v1/scenarios/${scenario.id}`)).status).toBe(204);
    expect(await SimulationRun.exists({ _id: run._id })).toBeNull();
    expect((await Scenario.findById(child.id).lean()).parentId).toBeNull();
    expect(
      await AuditLog.countDocuments({ action: 'scenario.delete', entityId: scenario.id }),
    ).toBe(1);
  });

  test('a line with scenarios cannot be deleted', async () => {
    const { line } = await newScenario('managerA', 'Keeps line');
    const res = await as('managerA').delete(`/api/v1/lines/${line.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/scenario/);
  });

  test('roles: viewers read, runSimulations roles change', async () => {
    const { scenario, line } = await newScenario('operatorA', 'By operator');
    expect((await as('qcA').get(`/api/v1/scenarios/${scenario.id}`)).status).toBe(200);
    expect((await as('qcA').get('/api/v1/scenarios')).status).toBe(200);
    expect(
      (await as('qcA').post('/api/v1/scenarios', { lineId: line.id, name: 'No' })).status,
    ).toBe(403);
    expect((await as('qcA').post(`/api/v1/scenarios/${scenario.id}/clone`, {})).status).toBe(403);
    expect((await as('qcA').delete(`/api/v1/scenarios/${scenario.id}`)).status).toBe(403);
  });

  test('plant scoping: plant B cannot see or use plant A scenarios', async () => {
    const { scenario, line } = await newScenario('managerA', 'Private');
    expect((await as('managerB').get(`/api/v1/scenarios/${scenario.id}`)).status).toBe(404);
    expect((await as('managerB').post(`/api/v1/scenarios/${scenario.id}/clone`, {})).status).toBe(
      404,
    );
    expect(
      (await as('managerB').post('/api/v1/scenarios', { lineId: line.id, name: 'Steal' })).status,
    ).toBe(404);
    const list = await as('managerB').get('/api/v1/scenarios');
    expect(list.body.data.map((s) => s.id)).not.toContain(scenario.id);
    expect((await as('managerB').get(`/api/v1/scenarios?plantId=${plantA._id}`)).status).toBe(403);
    const adminList = await as('admin').get(`/api/v1/scenarios?plantId=${plantA._id}&limit=100`);
    expect(adminList.body.data.map((s) => s.id)).toContain(scenario.id);
  });
});

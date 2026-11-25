import mongoose from 'mongoose';
import request from 'supertest';
import {
  defaultMachine,
  listResponseSchema,
  simulationRunSchema,
  simulationRunSummarySchema,
} from '@factoryflow/shared';
import { RunEvent, SimulationRun, jobKeyOf } from '../src/models/index.js';
import { JOB_COLLECTION } from '../src/jobs/queue.js';
import { recoverRuns } from '../src/services/simulations.js';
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

let plantA;
const tokens = {};
let scenario;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    delete: (url) => request(app).delete(url).set(t),
  };
};

/** A small three-machine line and its scenario, through the API. */
async function makeScenario(who = 'managerA', name = 'Small line') {
  const created = await as(who).post('/api/v1/lines', { name: `${name} line` });
  const machines = ['filler', 'qcInspection', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  const saved = await as(who).put(`/api/v1/lines/${created.body.line.id}`, {
    version: 1,
    name: created.body.line.name,
    description: '',
    layout: { nodes, edges },
    buffers: [],
    machines,
  });
  expect(saved.status).toBe(200);
  const res = await as(who).post('/api/v1/scenarios', { lineId: saved.body.line.id, name });
  expect(res.status).toBe(201);
  return res.body.scenario;
}

const getRun = async (id, who = 'managerA') =>
  (await as(who).get(`/api/v1/simulations/${id}`)).body.simulation;
const settled = (id, status = 'succeeded') =>
  waitFor(
    async () => {
      const run = await getRun(id);
      return run.status === status ? run : null;
    },
    { label: `run ${id} ${status}`, timeout: 60_000 },
  );

async function queue(body, who = 'managerA') {
  const res = await as(who).post('/api/v1/simulations', { scenarioId: scenario.id, ...body });
  expect([200, 201]).toContain(res.status);
  return res.body.simulation;
}

beforeAll(async () => {
  await connectTestDb();
  await jobs.start(mongoose.connection.db);
  plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['managerA', 'plantManager', plantA],
    ['operatorA', 'operator', plantA],
    ['qcA', 'qcInspector', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    tokens[key] = (await login(app, await createUser({ role, plant }))).token;
  }
  scenario = await makeScenario();
});
afterAll(async () => {
  await jobs.stop();
  await disconnectTestDb();
});

describe('simulation runs', () => {
  test('a queued run finishes in a worker with KPIs, confidence intervals and events', async () => {
    const queued = await queue({ seed: 42, replications: 5, shiftMinutes: 60 }, 'operatorA');
    expect(simulationRunSchema.parse(queued)).toMatchObject({
      status: 'queued',
      seed: 42,
      replications: 5,
      shiftMinutes: 60,
      attempt: 1,
      progress: { completed: 0, total: 5 },
      scenarioVersion: 1,
    });
    const run = simulationRunSchema.parse(await settled(queued.id));
    expect(run.progress).toEqual({ completed: 5, total: 5 });
    expect(run.kpis.throughputPerHour).toBeGreaterThan(1000);
    for (const key of [
      'throughputPerHour',
      'output',
      'utilisation',
      'wip',
      'avgQueue',
      'rejects',
    ]) {
      const ci = run.ci[key];
      expect(ci.n).toBe(5);
      expect(ci.mean).toBeCloseTo(run.kpis[key], 9);
      expect(ci.lo).toBeLessThanOrEqual(ci.mean);
      expect(ci.hi).toBeGreaterThanOrEqual(ci.mean);
    }
    expect(run.machines.map((m) => m.code)).toEqual(['M01', 'M02', 'M03']);
    expect(run.perReplication).toHaveLength(5);
    expect(run.perReplication[0].seed).toBe(42);
    expect(run.startedAt).not.toBeNull();
    expect(run.durationMs).toBeGreaterThanOrEqual(0);

    // Replication 0 is stored in the runEvents time-series: one sample per machine per minute.
    expect(await RunEvent.countDocuments({ 'meta.runId': run.id, 'meta.type': 'sample' })).toBe(
      180,
    );
    const events = await as('qcA').get(
      `/api/v1/simulations/${run.id}/events?type=sample&machineId=${run.machines[0].id}&toSec=600`,
    );
    expect(events.status).toBe(200);
    expect(events.body.data).toHaveLength(11);
    expect(events.body.data[0]).toMatchObject({
      t: 0,
      type: 'sample',
      machineId: run.machines[0].id,
    });
    expect(Object.keys(events.body.data[0].data)).toEqual(
      expect.arrayContaining(['process', 'blocked', 'starved', 'queueAvg', 'output']),
    );
  });

  test('the same scenario and seed give identical KPIs', async () => {
    const a = await queue({ seed: 7, replications: 3, shiftMinutes: 120 });
    const b = await queue({ seed: 7, replications: 3, shiftMinutes: 120 });
    const [ra, rb] = await Promise.all([settled(a.id), settled(b.id)]);
    expect(rb.kpis).toEqual(ra.kpis);
    expect(rb.ci).toEqual(ra.ci);
    expect(rb.machines).toEqual(ra.machines);
    const c = await settled((await queue({ seed: 8, replications: 3, shiftMinutes: 120 })).id);
    expect(c.kpis).not.toEqual(ra.kpis);
  });

  test('an idempotency key returns the first run instead of queuing another', async () => {
    const key = 'click-0001-abcdef';
    const first = await as('managerA').post('/api/v1/simulations', {
      scenarioId: scenario.id,
      replications: 1,
      shiftMinutes: 15,
      idempotencyKey: key,
    });
    expect(first.status).toBe(201);
    const again = await as('managerA').post('/api/v1/simulations', {
      scenarioId: scenario.id,
      replications: 1,
      shiftMinutes: 15,
      idempotencyKey: key,
    });
    expect(again.status).toBe(200);
    expect(again.body.simulation.id).toBe(first.body.simulation.id);
    expect(await SimulationRun.countDocuments({ idempotencyKey: key })).toBe(1);
    // Without a seed the server picks one and stores it.
    expect(Number.isInteger(first.body.simulation.seed)).toBe(true);
    await settled(first.body.simulation.id);
  });

  test('a running simulation can be cancelled, and retried with the same results', async () => {
    const run = await queue({ seed: 3, replications: 100, shiftMinutes: 1440 });
    await waitFor(async () => (await getRun(run.id)).status === 'running', { label: 'running' });
    const res = await as('managerA').delete(`/api/v1/simulations/${run.id}`);
    expect(res.status).toBe(200);
    expect(res.body.simulation.status).toBe('cancelled');
    await new Promise((resolve) => setTimeout(resolve, 500));
    const after = await getRun(run.id);
    expect(after.status).toBe('cancelled');
    expect(after.kpis).toBeNull();
    expect(await RunEvent.countDocuments({ 'meta.runId': run.id })).toBe(0);
    expect((await as('managerA').delete(`/api/v1/simulations/${run.id}`)).status).toBe(409);

    // The worker was freed: a small run still finishes.
    const small = await settled((await queue({ seed: 3, replications: 2, shiftMinutes: 30 })).id);
    expect(small.status).toBe('succeeded');

    // Retry runs the same config and seed as attempt 2; shrink it first so the test stays quick.
    await SimulationRun.updateOne({ _id: run.id }, { $set: { replications: 2, shiftMinutes: 30 } });
    const retried = await as('operatorA').post(`/api/v1/simulations/${run.id}/retry`);
    expect(retried.status).toBe(202);
    expect(retried.body.simulation).toMatchObject({ status: 'queued', attempt: 2 });
    const done = await settled(run.id);
    expect(done.kpis).toEqual(small.kpis);
    expect((await as('managerA').post(`/api/v1/simulations/${run.id}/retry`)).status).toBe(409);
  });

  test('finished runs cannot be cancelled', async () => {
    const run = await settled((await queue({ seed: 1, replications: 1, shiftMinutes: 15 })).id);
    const res = await as('managerA').delete(`/api/v1/simulations/${run.id}`);
    expect(res.status).toBe(409);
  });

  test('an input the engine rejects fails the run without retrying', async () => {
    const _id = new mongoose.Types.ObjectId();
    const config = structuredClone(scenario.config);
    config.stations[0].speed = 0;
    await SimulationRun.create({
      _id,
      plantId: plantA._id,
      lineId: scenario.lineId,
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      scenarioVersion: 1,
      config,
      seed: 1,
      replications: 1,
      shiftMinutes: 15,
      jobKey: jobKeyOf(_id, 1),
    });
    await jobs.enqueue({ _id, attempt: 1, jobKey: jobKeyOf(_id, 1) });
    const run = await settled(String(_id), 'failed');
    expect(run.error).toMatch(/speed must be more than 0/);
    expect(run.attempt).toBe(1);
  });

  test('job keys are idempotent, and start-up recovery queues orphaned runs', async () => {
    const _id = new mongoose.Types.ObjectId();
    await SimulationRun.create({
      _id,
      plantId: plantA._id,
      lineId: scenario.lineId,
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      scenarioVersion: 1,
      config: scenario.config,
      seed: 5,
      replications: 1,
      shiftMinutes: 15,
      jobKey: jobKeyOf(_id, 1),
    });
    // The run was saved but never queued (as if the API stopped in between).
    const jobDocs = mongoose.connection.db.collection(JOB_COLLECTION);
    expect(await jobDocs.countDocuments({ 'data.runId': String(_id) })).toBe(0);
    await Promise.all([
      recoverRuns(jobs),
      recoverRuns(jobs),
      jobs.enqueue({ _id, attempt: 1, jobKey: jobKeyOf(_id, 1) }),
    ]);
    expect(await jobDocs.countDocuments({ 'data.jobKey': jobKeyOf(_id, 1) })).toBeLessThanOrEqual(
      1,
    );
    await settled(String(_id));
  });

  test('list: newest first with filters, summaries only', async () => {
    const res = await as('qcA').get(
      `/api/v1/simulations?scenarioId=${scenario.id}&status=succeeded&limit=2`,
    );
    expect(res.status).toBe(200);
    const page = listResponseSchema(simulationRunSummarySchema).parse(res.body);
    expect(page.data).toHaveLength(2);
    expect(page.data.every((r) => r.status === 'succeeded')).toBe(true);
    expect(page.data[0].config).toBeUndefined();
    expect(new Date(page.data[0].createdAt) >= new Date(page.data[1].createdAt)).toBe(true);
    const next = await as('qcA').get(
      `/api/v1/simulations?scenarioId=${scenario.id}&status=succeeded&limit=2&cursor=${page.nextCursor}`,
    );
    expect(next.body.data.map((r) => r.id)).not.toContain(page.data[0].id);
  });

  test('roles and plant scoping', async () => {
    const res = await as('qcA').post('/api/v1/simulations', { scenarioId: scenario.id });
    expect(res.status).toBe(403);
    const run = await queue({ seed: 2, replications: 1, shiftMinutes: 15 });
    expect((await as('managerB').get(`/api/v1/simulations/${run.id}`)).status).toBe(404);
    expect((await as('managerB').delete(`/api/v1/simulations/${run.id}`)).status).toBe(404);
    expect(
      (await as('managerB').post('/api/v1/simulations', { scenarioId: scenario.id })).status,
    ).toBe(404);
    const list = await as('managerB').get('/api/v1/simulations');
    expect(list.body.data).toEqual([]);
    await settled(run.id);
  });

  test('validation: limits on replications, shift and seed', async () => {
    for (const bad of [{ replications: 101 }, { shiftMinutes: 5 }, { seed: -1 }]) {
      const res = await as('managerA').post('/api/v1/simulations', {
        scenarioId: scenario.id,
        ...bad,
      });
      expect(res.status).toBe(400);
    }
  });

  test('health reports the job queue', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.body.jobs).toBe('running');
  });
});

describe('without a running queue', () => {
  test('queuing is a 503 and the run is marked failed', async () => {
    const other = buildTestContext();
    const token = (
      await login(other.app, await createUser({ role: 'plantManager', plant: plantA }))
    ).token;
    const res = await request(other.app)
      .post('/api/v1/simulations')
      .set(bearer(token))
      .send({ scenarioId: scenario.id, replications: 1, shiftMinutes: 15 });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    const run = await SimulationRun.findOne({}).sort({ createdAt: -1 }).lean();
    expect(run.status).toBe('failed');
  });

  test('an API-only instance queues; cancelling a queued run removes its job', async () => {
    const apiOnly = buildTestContext({ JOB_PROCESSING: 'false' });
    await apiOnly.jobs.start(mongoose.connection.db);
    try {
      expect(apiOnly.jobs.state).toBe('api-only');
      // Pause the processing queue so the run stays queued long enough to cancel.
      await jobs.stop();
      const token = (
        await login(apiOnly.app, await createUser({ role: 'plantManager', plant: plantA }))
      ).token;
      const created = await request(apiOnly.app)
        .post('/api/v1/simulations')
        .set(bearer(token))
        .send({ scenarioId: scenario.id, replications: 1, shiftMinutes: 15 });
      expect(created.status).toBe(201);
      const id = created.body.simulation.id;
      const jobDocs = mongoose.connection.db.collection(JOB_COLLECTION);
      expect(await jobDocs.countDocuments({ 'data.runId': id })).toBe(1);
      const res = await request(apiOnly.app).delete(`/api/v1/simulations/${id}`).set(bearer(token));
      expect(res.status).toBe(200);
      expect(res.body.simulation.status).toBe('cancelled');
      expect(await jobDocs.countDocuments({ 'data.runId': id })).toBe(0);
    } finally {
      await apiOnly.jobs.stop();
      await jobs.start(mongoose.connection.db);
    }
  });
});

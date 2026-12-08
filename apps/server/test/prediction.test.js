import mongoose from 'mongoose';
import request from 'supertest';
import { defaultMachine } from '@factoryflow/shared';
import { Prediction, PredictionModel, SimulationRun } from '../src/models/index.js';
import { alertSummary, alertsFrom, runSamples } from '../src/services/prediction/features.js';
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
const tokens = {};
let line;
let scenario;
let lastRun;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
  };
};

async function makeLine(name) {
  const created = await as('managerA').post('/api/v1/lines', { name });
  const machines = ['filler', 'labeller', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
    mtbfMin: 60,
    mttrMin: 8,
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  const saved = await as('managerA').put(`/api/v1/lines/${created.body.line.id}`, {
    version: 1,
    name,
    description: '',
    layout: { nodes, edges },
    buffers: [],
    machines,
  });
  const sc = await as('managerA').post('/api/v1/scenarios', {
    lineId: saved.body.line.id,
    name: `${name} base`,
  });
  return { line: saved.body.line, scenario: sc.body.scenario };
}

async function runOnce(seed) {
  const q = await as('managerA').post('/api/v1/simulations', {
    scenarioId: scenario.id,
    seed,
    replications: 1,
    shiftMinutes: 120,
  });
  return waitFor(
    async () => {
      const r = (await as('managerA').get(`/api/v1/simulations/${q.body.simulation.id}`)).body
        .simulation;
      return r.status === 'succeeded' ? r : null;
    },
    { timeout: 60_000, label: `run ${seed}` },
  );
}

beforeAll(async () => {
  await connectTestDb();
  await jobs.start(mongoose.connection.db);
  const plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['managerA', 'plantManager', plantA],
    ['qcA', 'qcInspector', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    tokens[key] = (await login(app, await createUser({ role, plant }))).token;
  }
  ({ line, scenario } = await makeLine('Predict line'));
  for (const seed of [1, 2, 3, 4]) lastRun = await runOnce(seed);
}, 180_000);
afterAll(async () => {
  await jobs.stop();
  await disconnectTestDb();
});

describe('features', () => {
  const run = {
    frames: [
      {
        id: 'a',
        states: Array(30).fill('process'),
        queues: Array(30).fill(1),
        output: Array(30).fill(50),
      },
      {
        id: 'b',
        states: Array(30).fill('starved'),
        queues: Array(30).fill(0),
        output: Array(30).fill(0),
      },
    ],
    speeds: [50, 50],
    buffers: [2, 2],
    bucketSec: 60,
    intervals: [
      { machineId: 'a', start: 0, end: 1200, cause: 'process' },
      { machineId: 'b', start: 1200, end: 1800, cause: 'breakdown' },
    ],
  };

  test('windows of every machine, labelled with the bottleneck HORIZON minutes ahead', () => {
    const s = runSamples(run, ['a', 'b'], { horizonMin: 10, windowMin: 10 });
    expect(s).toHaveLength(21); // minutes 9..29
    // Windows of 2 machines × 8 features, then the current bottleneck (one-hot) and its hold.
    expect(s[0].x).toHaveLength(10 * 2 * 8 + 2 + 1);
    expect(s[0].x.slice(-3)).toEqual([1, 0, 10 / 60]);
    expect(s[0]).toMatchObject({ t: 9, current: { machine: 0 }, label: { machine: 0 } });
    // At minute 10 the label is minute 20: machine b, breakdown (cause index 3).
    expect(s[1]).toMatchObject({ t: 10, label: { machine: 1, cause: 3 } });
    expect(s.at(-1).label).toBeNull(); // past the end of the shift
  });

  test('alerts: once per machine per cooldown, checked against the shifts that happened', () => {
    const preds = [8, 9, 10, 15].map((t) => ({
      t,
      machine: 1,
      probability: t === 8 ? 0.4 : 0.9,
      cause: 3,
      current: { machine: 0 },
    }));
    const out = alertsFrom(preds, { intervals: run.intervals, ids: ['a', 'b'], bucketSec: 60 });
    expect(out.alerts.map((a) => [a.t, a.happened, a.leadMin])).toEqual([[9, true, 11]]);
    expect(out.shifts).toEqual([{ t: 20, machine: 1, warned: true }]);
    // A new bottleneck episode allows a new warning for the same machine.
    const again = alertsFrom(
      [
        { t: 1, machine: 1, probability: 0.9, cause: 0, current: { machine: 0 } },
        { t: 30, machine: 1, probability: 0.9, cause: 0, current: { machine: 0 } },
        { t: 31, machine: 1, probability: 0.3, cause: 0, current: null },
        { t: 45, machine: 1, probability: 0.9, cause: 0, current: { machine: 0 } },
      ],
      {},
    );
    expect(again.alerts.map((a) => a.t)).toEqual([1, 45]);
    expect(alertSummary(out)).toMatchObject({
      alerts: 1,
      hits: 1,
      precision: 1,
      warnedShare: 1,
      meanLeadMin: 11,
    });
  });
});

describe('prediction API', () => {
  test('trains on the line runs, stores the network, and scores it against the baseline', async () => {
    const before = await as('managerA').get(`/api/v1/predictions/models?lineId=${line.id}`);
    expect(before.body).toMatchObject({ model: null, runs: 4, needed: 3, horizonMin: 10 });
    expect((await as('qcA').post('/api/v1/predictions/models', { lineId: line.id })).status).toBe(
      403,
    );
    expect((await as('managerB').get(`/api/v1/predictions/models?lineId=${line.id}`)).status).toBe(
      404,
    );

    const res = await as('managerA').post('/api/v1/predictions/models', { lineId: line.id });
    expect(res.status).toBe(201);
    const m = res.body.model;
    expect(m).toMatchObject({
      version: 1,
      horizonMin: 10,
      windowMin: 10,
      runs: { train: 3, test: 1 },
    });
    expect(m.stations.map((s) => s.code)).toEqual(['M01', 'M02', 'M03']);
    for (const k of ['machineAccuracy', 'baselineMachineAccuracy', 'causeAccuracy']) {
      expect(m.metrics[k]).toBeGreaterThanOrEqual(0);
      expect(m.metrics[k]).toBeLessThanOrEqual(1);
    }
    const files = await mongoose.connection.db.collection('models.files').countDocuments();
    expect(files).toBe(1);
    expect(
      (await as('qcA').get(`/api/v1/predictions/models?lineId=${line.id}`)).body.model.id,
    ).toBe(m.id);
  });

  test('a run gets per-minute predictions and checked alerts; a new run is predicted when it finishes', async () => {
    const res = await as('qcA').get(`/api/v1/predictions/runs/${lastRun.id}`);
    expect(res.status).toBe(200);
    const p = res.body.prediction;
    expect(p.timeline.t).toHaveLength(120 - 10 + 1);
    expect(p.timeline.machine.every((i) => i >= 0 && i < 3)).toBe(true);
    for (const a of p.alerts) {
      expect(a.machine.code).toMatch(/^M0[1-3]$/);
      expect(typeof a.happened).toBe('boolean');
    }
    expect(p.summary).toHaveProperty('warnedShare');
    expect((await as('managerB').get(`/api/v1/predictions/runs/${lastRun.id}`)).status).toBe(404);

    const fresh = await runOnce(99);
    const stored = await waitFor(() => Prediction.findOne({ runId: fresh.id }).lean(), {
      label: 'automatic prediction',
    });
    expect(stored.timeline.t.length).toBe(111);
  });

  test('too few runs, or a run without a model, are refused', async () => {
    const other = await makeLine('Empty line');
    const r = await as('managerA').post('/api/v1/predictions/models', { lineId: other.line.id });
    expect(r.status).toBe(409);
    expect(r.body.error.details).toEqual({ runs: 0, needed: 3 });
    expect(await PredictionModel.countDocuments({ lineId: other.line.id })).toBe(0);
  });

  test('a run of other machines than the model says which, as a 409', async () => {
    const run = await SimulationRun.findById(lastRun.id).lean();
    const { _id: _ignored, ...copy } = run;
    const older = await SimulationRun.create({
      ...copy,
      jobKey: `${run.jobKey}-older`,
      idempotencyKey: `${run.idempotencyKey ?? 'run'}-older`,
      config: { ...run.config, stations: run.config.stations.slice(0, 2) },
    });
    const res = await as('qcA').get(`/api/v1/predictions/runs/${older._id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual({
      runMachines: ['M01', 'M02'],
      modelMachines: ['M01', 'M02', 'M03'],
    });
    await SimulationRun.deleteOne({ _id: older._id });
  });
});

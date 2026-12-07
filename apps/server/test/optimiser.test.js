import mongoose from 'mongoose';
import request from 'supertest';
import { SOCKET_EVENTS, defaultMachine } from '@factoryflow/shared';
import { AuditLog, OptimiserJob, Scenario } from '../src/models/index.js';
import { bus } from '../src/realtime/bus.js';
import { recoverOptimiserJobs, stopOptimiserWorkers } from '../src/services/optimiser.js';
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

const { app } = buildTestContext();
const oid = () => new mongoose.Types.ObjectId().toString();
const tokens = {};
const messages = [];
const record = (m) => messages.push(m);
let scenario;
let machines;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
  };
};
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
};
const jobOf = (id) => as('managerA').get(`/api/v1/optimiser/jobs/${id}`);
const finished = (id, statuses = ['succeeded', 'failed', 'cancelled']) =>
  waitFor(
    async () => {
      const job = (await jobOf(id)).body.job;
      return statuses.includes(job.status) ? job : null;
    },
    { timeout: 90_000, label: `optimisation ${id}` },
  );
// Small searches keep the suite fast: 1-hour shifts, few candidates.
const SMALL = { population: 6, generations: 3, replications: 1, shiftMinutes: 60, seed: 11 };
const PRICE = { unitPricePaise: 4500 };

beforeAll(async () => {
  await connectTestDb();
  const plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['managerA', 'plantManager', plantA],
    ['operatorA', 'operator', plantA],
    ['qcA', 'qcInspector', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    tokens[key] = (await login(app, await createUser({ role, plant }))).token;
  }
  // Filler and QC at 60/min, the packer at 40/min: the packer limits the line.
  const line = ok(await as('managerA').post('/api/v1/lines', { name: 'Opt line' }), 201).line;
  machines = ['filler', 'qcInspection', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
    speed: i === 2 ? 40 : 60,
    rejectRate: 0.01,
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  ok(
    await request(app).put(`/api/v1/lines/${line.id}`).set(bearer(tokens.managerA)).send({
      version: 1,
      name: 'Opt line',
      description: '',
      layout: { nodes, edges },
      buffers: [],
      machines,
    }),
  );
  scenario = ok(
    await as('managerA').post('/api/v1/scenarios', { lineId: line.id, name: 'Base' }),
    201,
  ).scenario;
  bus.on('message', record);
});
afterAll(async () => {
  bus.off('message', record);
  await stopOptimiserWorkers();
  await disconnectTestDb();
});

describe('starting an optimisation', () => {
  test('a scenario without a priced product needs the unit price; machines must be its own', async () => {
    const noPrice = await as('operatorA').post('/api/v1/optimiser/jobs', {
      scenarioId: scenario.id,
      ...SMALL,
    });
    expect(noPrice.status).toBe(400);
    expect(noPrice.body.error.details[0].path).toEqual(['unitPricePaise']);
    const stranger = await as('operatorA').post('/api/v1/optimiser/jobs', {
      scenarioId: scenario.id,
      ...SMALL,
      ...PRICE,
      machineIds: [oid()],
    });
    expect(stranger.status).toBe(400);
    expect(stranger.body.error.message).toBe('Unknown machine');
    const nothing = await as('operatorA').post('/api/v1/optimiser/jobs', {
      scenarioId: scenario.id,
      ...SMALL,
      ...PRICE,
      maxSpeedUpPct: 0,
      maxBuffer: 1,
    });
    expect(nothing.status).toBe(400);
    expect(
      (await as('qcA').post('/api/v1/optimiser/jobs', { scenarioId: scenario.id, ...PRICE }))
        .status,
    ).toBe(403);
    expect(
      (await as('managerB').post('/api/v1/optimiser/jobs', { scenarioId: scenario.id, ...PRICE }))
        .status,
    ).toBe(404);
  });

  test('it runs in the background, streams each generation and speeds up the bottleneck', async () => {
    messages.length = 0;
    const { job } = ok(
      await as('operatorA').post('/api/v1/optimiser/jobs', {
        scenarioId: scenario.id,
        ...SMALL,
        ...PRICE,
      }),
      201,
    );
    expect(job).toMatchObject({
      scenarioName: 'Base',
      costs: {
        unitPricePaise: 4500,
        scrapCostPaise: 4500,
        speedCostPaise: 50_000,
        bufferCostPaise: 100,
      },
      progress: { total: 3 },
    });
    expect(job.machines.map((m) => [m.code, m.optimised])).toEqual([
      ['M01', true],
      ['M02', true],
      ['M03', true],
    ]);
    const done = await finished(job.id);
    expect(done.status).toBe('succeeded');
    expect(done.history.map((h) => h.generation)).toEqual([1, 2, 3]);
    expect(done.progress.generation).toBe(3);
    const { baseline, best, verification } = done.result;
    expect(best.profit).toBeGreaterThan(baseline.profit);
    expect(verification.replications).toBe(10);
    expect(verification.proven).toBe(true);
    const packer = done.changes.find((c) => c.machineCode === 'M03' && c.field === 'speed');
    expect(packer.from).toBe(40);
    expect(packer.to).toBeGreaterThan(40);
    // Live progress went to the plant: one event per generation plus start and end.
    const progress = () => messages.filter((m) => m.event === SOCKET_EVENTS.OPTIMISER_PROGRESS);
    // The last event follows the stored result by a moment.
    await waitFor(() => (progress().at(-1)?.payload.job.status === 'succeeded' ? true : null), {
      label: 'final progress event',
    });
    expect(progress().length).toBeGreaterThanOrEqual(4);
    // Listed for the plant, newest first; not for another plant.
    const list = ok(await as('managerA').get('/api/v1/optimiser/jobs'));
    expect(list.data[0].id).toBe(job.id);
    expect(ok(await as('managerB').get('/api/v1/optimiser/jobs')).data).toEqual([]);
    expect((await as('managerB').get(`/api/v1/optimiser/jobs/${job.id}`)).status).toBe(404);
  });
});

describe('applying and cancelling', () => {
  test('a proven result becomes a new scenario (approveChanges), audited, once', async () => {
    const { job } = ok(
      await as('managerA').post('/api/v1/optimiser/jobs', {
        scenarioId: scenario.id,
        ...SMALL,
        ...PRICE,
      }),
      201,
    );
    const done = await finished(job.id);
    expect((await as('operatorA').post(`/api/v1/optimiser/jobs/${job.id}/apply`)).status).toBe(403);
    const applied = ok(await as('managerA').post(`/api/v1/optimiser/jobs/${job.id}/apply`), 201);
    expect(applied.job.appliedScenarioId).toBe(applied.scenario.id);
    expect(applied.scenario.name).toBe('Base optimised');
    const stored = await Scenario.findById(applied.scenario.id).lean();
    expect(String(stored.parentId)).toBe(scenario.id);
    for (const c of done.changes) {
      const s = stored.config.stations.find((x) => x.id === c.machineId);
      expect(c.field === 'speed' ? s.speed : s.bufferCapacity).toBe(c.to);
    }
    const audit = await AuditLog.find({
      entityId: { $in: [applied.scenario.id, job.id] },
    }).lean();
    expect(audit.map((a) => a.action).sort()).toEqual(['optimiser.apply', 'scenario.create']);
    const again = await as('managerA').post(`/api/v1/optimiser/jobs/${job.id}/apply`);
    expect(again.status).toBe(409);
  });

  test('no proven gain: nothing to apply', async () => {
    // Only M01 may change (its buffer is fixed on a saturated line) and speed costs a fortune.
    const { job } = ok(
      await as('managerA').post('/api/v1/optimiser/jobs', {
        scenarioId: scenario.id,
        ...SMALL,
        ...PRICE,
        machineIds: [machines[0].id],
        speedCostPaise: 100_000_000,
      }),
      201,
    );
    const done = await finished(job.id);
    expect(done.changes).toEqual([]);
    expect(done.result.verification.proven).toBe(false);
    const res = await as('managerA').post(`/api/v1/optimiser/jobs/${job.id}/apply`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/did not prove/);
  });

  test('a long optimisation can be cancelled; the next one still runs', async () => {
    const big = ok(
      await as('managerA').post('/api/v1/optimiser/jobs', {
        scenarioId: scenario.id,
        ...PRICE,
        population: 40,
        generations: 40,
        replications: 5,
        shiftMinutes: 1440,
      }),
      201,
    ).job;
    const queuedBehind = ok(
      await as('managerA').post('/api/v1/optimiser/jobs', {
        scenarioId: scenario.id,
        ...SMALL,
        ...PRICE,
      }),
      201,
    ).job;
    await waitFor(async () => ((await jobOf(big.id)).body.job.status === 'running' ? true : null), {
      timeout: 20_000,
      label: 'big job running',
    });
    const cancelled = ok(await as('managerA').post(`/api/v1/optimiser/jobs/${big.id}/cancel`));
    expect(cancelled.job.status).toBe('cancelled');
    expect((await as('managerA').post(`/api/v1/optimiser/jobs/${big.id}/cancel`)).status).toBe(409);
    expect((await finished(queuedBehind.id)).status).toBe('succeeded');
    expect((await jobOf(big.id)).body.job.status).toBe('cancelled');
  });

  test('a job cut off by a restart is marked failed', async () => {
    const stale = await OptimiserJob.create({
      plantId: (await Scenario.findById(scenario.id).lean()).plantId,
      lineId: scenario.lineId,
      scenarioId: scenario.id,
      scenarioName: 'Base',
      status: 'running',
      config: { stations: [] },
      bounds: [],
    });
    await recoverOptimiserJobs();
    const after = await OptimiserJob.findById(stale._id).lean();
    expect(after.status).toBe('failed');
    expect(after.error).toMatch(/restarted/);
  });
});

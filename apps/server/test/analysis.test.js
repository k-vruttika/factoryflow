import mongoose from 'mongoose';
import request from 'supertest';
import {
  SOCKET_EVENTS,
  defaultMachine,
  listResponseSchema,
  mergeFlowChunk,
  runBottleneckSchema,
  bottleneckShiftSchema as shiftSchema,
} from '@factoryflow/shared';
import { BottleneckShift, RunFlow, SimulationRun } from '../src/models/index.js';
import { bus } from '../src/realtime/bus.js';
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
let scenario;
let run;
let plantA;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    delete: (url) => request(app).delete(url).set(t),
  };
};

/** Three machines; the filler breaks down often and for long, the packer is the slowest. */
async function makeScenario() {
  const created = await as('managerA').post('/api/v1/lines', { name: 'Shift line' });
  const machines = ['rinser', 'filler', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  const saved = await as('managerA').put(`/api/v1/lines/${created.body.line.id}`, {
    version: 1,
    name: 'Shift line',
    description: '',
    layout: { nodes, edges },
    buffers: [],
    machines,
  });
  expect(saved.status).toBe(200);
  const res = await as('managerA').post('/api/v1/scenarios', {
    lineId: saved.body.line.id,
    name: 'Breakdowns',
  });
  const sc = res.body.scenario;
  const speeds = [120, 100, 60];
  const config = {
    ...sc.config,
    breakdowns: true,
    stations: sc.config.stations.map((s, i) => ({
      ...s,
      speed: speeds[i],
      mtbfMin: i === 1 ? 45 : 100_000,
      mttrMin: i === 1 ? 15 : 1,
      rejectRate: 0,
    })),
  };
  const put = await as('managerA').put(`/api/v1/scenarios/${sc.id}`, {
    version: sc.version,
    name: sc.name,
    description: '',
    config,
  });
  expect(put.status).toBe(200);
  return put.body.scenario;
}

const settled = (id) =>
  waitFor(
    async () => {
      const r = (await as('managerA').get(`/api/v1/simulations/${id}`)).body.simulation;
      return r.status === 'succeeded' ? r : null;
    },
    { label: `run ${id}`, timeout: 60_000 },
  );

const messages = [];
const record = (m) => messages.push(m);

beforeAll(async () => {
  await connectTestDb();
  await jobs.start(mongoose.connection.db);
  plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['managerA', 'plantManager', plantA],
    ['qcA', 'qcInspector', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    tokens[key] = (await login(app, await createUser({ role, plant }))).token;
  }
  scenario = await makeScenario();
  bus.on('message', record);
  const res = await as('managerA').post('/api/v1/simulations', {
    scenarioId: scenario.id,
    seed: 7,
    replications: 4,
    shiftMinutes: 480,
  });
  expect(res.status).toBe(201);
  run = await settled(res.body.simulation.id);
});
afterAll(async () => {
  bus.off('message', record);
  await jobs.stop();
  await disconnectTestDb();
});

describe('bottleneck detection on a run', () => {
  test('the run carries a bottleneck summary and shift records', async () => {
    const bn = runBottleneckSchema.parse(run.bottleneck);
    const [m1, m2, m3] = scenario.config.stations;
    expect(run.bottleneckId).toBe(bn.primaryId);
    expect(bn.primaryId).toBe(m3.id); // the packer is the slowest
    expect(bn.replications).toBe(4);
    expect(bn.machines.map((m) => m.code)).toEqual(['M01', 'M02', 'M03']);
    expect(bn.machines.reduce((a, m) => a + m.primaryIn, 0)).toBe(4);
    expect(bn.machines[2].shareCi.n).toBe(4);
    // Intervals tile the shift.
    expect(bn.intervals[0].start).toBe(0);
    expect(bn.intervals.at(-1).end).toBe(28800);
    bn.intervals.slice(1).forEach((iv, i) => expect(iv.start).toBe(bn.intervals[i].end));
    // The filler's long breakdowns take the bottleneck from the packer.
    const toFiller = bn.intervals.filter((iv) => iv.machineId === m2.id);
    expect(toFiller.length).toBeGreaterThan(0);
    expect(toFiller.some((iv) => iv.cause === 'breakdown')).toBe(true);
    expect(bn.intervals.some((iv) => iv.machineId === m1.id)).toBe(false);

    const shifts = await BottleneckShift.find({ runId: run.id }).sort({ sec: 1 }).lean();
    expect(shifts).toHaveLength(bn.shiftCount);
    expect(shifts.map((s) => s.seq)).toEqual(shifts.map((_, i) => i + 1));
  });

  test('GET /analysis/runs/:id returns the timeline and shifts with populated sources', async () => {
    const res = await as('qcA').get(`/api/v1/analysis/runs/${run.id}`);
    expect(res.status).toBe(200);
    const { shifts, stations, bottleneck } = res.body;
    expect(stations.map((s) => s.code)).toEqual(['M01', 'M02', 'M03']);
    expect(bottleneck.shiftCount).toBe(shifts.length);
    expect(shifts.length).toBeGreaterThan(0);
    shifts.forEach((s) => shiftSchema.parse(s));
    expect(shifts.map((s) => s.t)).toEqual([...shifts.map((s) => s.t)].sort((a, b) => a - b));

    const breakdown = shifts.find((s) => s.cause === 'breakdown');
    expect(breakdown.to.code).toBe('M02');
    expect(breakdown.from.code).toBe('M03');
    expect(breakdown.evidence.type).toBe('breakdown');
    expect(breakdown.summary).toMatch(
      /^Bottleneck shifted M03 → M02 at \d\d:\d\d:\d\d\. Cause: breakdown \(\d+% of M02 active time\)\. Source: Breakdown at/,
    );
    expect(breakdown.source).toMatchObject({
      model: 'Machine',
      id: scenario.config.stations[1].id,
      exists: true, // the line's machines keep their ids in the machines collection
      record: { code: 'M02' },
    });
    expect(breakdown.overlapSec).toBeGreaterThanOrEqual(0);
    const back = shifts.find((s) => s.from.code === 'M02');
    expect(back.to.code).toBe('M03');
  });

  test('a source pointing at a stored machine is populated from its collection', async () => {
    const { Machine } = await import('../src/models/index.js');
    const shift = await BottleneckShift.findOne({ runId: run.id, cause: 'breakdown' }).lean();
    const lineId = shift.lineId;
    const machine = await Machine.findOne({ lineId }).lean();
    await BottleneckShift.updateOne({ _id: shift._id }, { 'source.id': machine._id });
    const res = await as('managerA').get(`/api/v1/analysis/shifts/${shift._id}`);
    expect(res.status).toBe(200);
    expect(res.body.shift.source).toMatchObject({
      model: 'Machine',
      id: String(machine._id),
      exists: true,
      record: { code: machine.code, name: machine.name },
    });
    await BottleneckShift.updateOne({ _id: shift._id }, { 'source.id': shift.source.id });
  });

  test('GET /analysis/shifts pages, filters and searches', async () => {
    const all = await as('managerA').get(
      `/api/v1/analysis/shifts?runId=${run.id}&sort=sec&limit=2`,
    );
    expect(all.status).toBe(200);
    listResponseSchema(shiftSchema).parse(all.body);
    expect(all.body.data).toHaveLength(2);
    expect(all.body.nextCursor).toBeTruthy();
    const next = await as('managerA').get(
      `/api/v1/analysis/shifts?runId=${run.id}&sort=sec&limit=2&cursor=${all.body.nextCursor}`,
    );
    expect(next.body.data[0].t).toBeGreaterThanOrEqual(all.body.data[1].t);
    expect(next.body.data[0].id).not.toBe(all.body.data[1].id);

    const breakdowns = await as('managerA').get(
      `/api/v1/analysis/shifts?cause=breakdown&machineId=${scenario.config.stations[1].id}&limit=100`,
    );
    expect(breakdowns.body.data.length).toBeGreaterThan(0);
    expect(breakdowns.body.data.every((s) => s.cause === 'breakdown' && s.to.code === 'M02')).toBe(
      true,
    );
    const search = await as('managerA').get('/api/v1/analysis/shifts?q=M02%20%E2%86%92%20M03');
    expect(search.body.data.every((s) => s.from.code === 'M02')).toBe(true);
    expect((await as('managerA').get('/api/v1/analysis/shifts?cause=nope')).status).toBe(400);
  });

  test('GET /analysis/runs/:id/playback returns per-minute frames and incidents', async () => {
    const res = await as('qcA').get(`/api/v1/analysis/runs/${run.id}/playback`);
    expect(res.status).toBe(200);
    const { machines, events, bucketSec, shiftSec } = res.body;
    expect(bucketSec).toBe(60);
    expect(shiftSec).toBe(28800);
    expect(machines.map((m) => m.id)).toEqual(scenario.config.stations.map((s) => s.id));
    for (const m of machines) {
      expect(m.states).toHaveLength(480);
      expect(m.queues).toHaveLength(480);
      expect(m.output).toHaveLength(480);
    }
    expect(machines[1].states).toContain('breakdown');
    // Units passed at the last machine add up to the stored replication's output.
    expect(machines[2].output.reduce((a, v) => a + v, 0)).toBe(run.perReplication[0].kpis.output);
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e, i) => i === 0 || e.t >= events[i - 1].t)).toBe(true);
    expect(events.some((e) => e.type === 'breakdown' && e.machineId === machines[1].id)).toBe(true);
    // Same shape as the live sim:tick event.
    const tick = messages.find(
      (m) => m.event === SOCKET_EVENTS.SIM_TICK && m.payload.runId === run.id,
    );
    expect(tick.payload.machines).toEqual(machines);
    expect((await as('managerB').get(`/api/v1/analysis/runs/${run.id}/playback`)).status).toBe(404);
  });

  test('GET /analysis/runs/:id/flow: counters, packing and journeys of the stored replication', async () => {
    const res = await as('qcA').get(`/api/v1/analysis/runs/${run.id}/flow`);
    expect(res.status).toBe(200);
    const { flow, shiftSec, lineId } = res.body;
    expect(shiftSec).toBe(28800);
    expect(lineId).toBe(scenario.lineId);
    expect(flow.machines.map((m) => m.id)).toEqual(scenario.config.stations.map((s) => s.id));
    expect(flow.machines[0].samples).toHaveLength(480);
    // Every unit accounted for; the good units are the stored replication's output.
    const t = flow.totals;
    expect(t.entered).toBe(t.good + t.scrapped + t.inSystem);
    expect(t.good).toBe(run.perReplication[0].kpis.output);
    // One product, no pack size set: 12 per case.
    expect(flow.products).toHaveLength(1);
    expect(flow.products[0].packSize).toBe(12);
    expect(t.cases).toBe(Math.floor(t.good / 12));
    expect(flow.units.events.length).toBeGreaterThan(0);

    // The same flow was streamed live in sim:flow chunks while the run computed.
    const chunks = messages
      .filter((m) => m.event === SOCKET_EVENTS.SIM_FLOW && m.payload.runId === run.id)
      .map((m) => m.payload);
    expect(chunks).toHaveLength(8); // one per simulated hour
    let live = null;
    for (const c of chunks) live = mergeFlowChunk(live, c);
    expect(live.complete).toBe(true);
    expect(live.totals).toEqual(flow.totals);
    expect(live.cases).toEqual(flow.cases);
    expect(live.units.events).toEqual(flow.units.events);

    // A run stored without its flow gets it simulated again: the same flow, then kept.
    await RunFlow.deleteOne({ runId: run.id });
    const again = await as('managerA').get(`/api/v1/analysis/runs/${run.id}/flow`);
    expect(again.status).toBe(200);
    expect(again.body.flow).toEqual(flow);
    expect(await RunFlow.countDocuments({ runId: run.id })).toBe(1);

    // Another plant, an unknown run, and a run that has not finished: 404.
    expect((await as('managerB').get(`/api/v1/analysis/runs/${run.id}/flow`)).status).toBe(404);
    expect((await as('managerA').get(`/api/v1/analysis/runs/${oid()}/flow`)).status).toBe(404);
    await SimulationRun.updateOne({ _id: run.id }, { status: 'failed' });
    try {
      expect((await as('managerA').get(`/api/v1/analysis/runs/${run.id}/flow`)).status).toBe(404);
    } finally {
      await SimulationRun.updateOne({ _id: run.id }, { status: 'succeeded' });
    }
  });

  test('GET /analysis/latest returns the latest finished run of the plant', async () => {
    const res = await as('managerA').get(`/api/v1/analysis/latest?lineId=${scenario.lineId}`);
    expect(res.status).toBe(200);
    expect(res.body.run.id).toBe(run.id);
    expect((await as('managerA').get(`/api/v1/analysis/latest?lineId=${oid()}`)).status).toBe(404);
  });

  test('another plant sees none of it', async () => {
    expect((await as('managerB').get(`/api/v1/analysis/runs/${run.id}`)).status).toBe(404);
    expect((await as('managerB').get('/api/v1/analysis/shifts')).body.data).toEqual([]);
    expect((await as('managerB').get('/api/v1/analysis/latest')).status).toBe(404);
    const shift = await BottleneckShift.findOne({ runId: run.id }).lean();
    expect((await as('managerB').get(`/api/v1/analysis/shifts/${shift._id}`)).status).toBe(404);
    expect((await request(app).get('/api/v1/analysis/shifts')).status).toBe(401);
  });

  test('the run published status, progress, ticks and shifts as it went', () => {
    const forRun = messages.filter((m) => m.payload?.runId === run.id);
    const statuses = forRun.filter((m) => m.event === SOCKET_EVENTS.SIM_STATUS);
    expect(statuses.map((m) => m.payload.status)).toEqual(['queued', 'running', 'succeeded']);
    expect(statuses[0].rooms).toEqual([`plant:${plantA._id}`, 'plants:all']);
    expect(statuses[2].payload.kpis.throughputPerHour).toBeGreaterThan(0);

    const progress = forRun.filter((m) => m.event === SOCKET_EVENTS.SIM_PROGRESS);
    expect(progress.at(-1).payload).toMatchObject({ completed: 4, total: 4 });

    const ticks = forRun.find((m) => m.event === SOCKET_EVENTS.SIM_TICK);
    expect(ticks.rooms).toEqual([`line:${scenario.lineId}`]);
    expect(ticks.payload.bucketSec).toBe(60);
    expect(ticks.payload.machines).toHaveLength(3);
    expect(ticks.payload.machines[0].states).toHaveLength(480);

    const shifts = forRun.filter((m) => m.event === SOCKET_EVENTS.BOTTLENECK_SHIFT);
    expect(shifts.length).toBe(Math.min(50, run.bottleneck.shiftCount));
    const detected = forRun.find((m) => m.event === SOCKET_EVENTS.BOTTLENECK_DETECTED);
    expect(detected.payload).toMatchObject({
      primaryId: run.bottleneck.primaryId,
      shiftCount: run.bottleneck.shiftCount,
    });
    // Detected comes after the shifts, after the succeeded status.
    expect(forRun.indexOf(detected)).toBeGreaterThan(forRun.indexOf(statuses[2]));
  });

  test('retrying a cancelled run clears its shifts; deleting the scenario removes them', async () => {
    const res = await as('managerA').post('/api/v1/simulations', {
      scenarioId: scenario.id,
      seed: 7,
      replications: 100,
      shiftMinutes: 1440,
    });
    const id = res.body.simulation.id;
    await as('managerA').delete(`/api/v1/simulations/${id}`);
    // Pretend shifts were written before the cancel, then retry: they are cleared.
    await BottleneckShift.create({
      ...(await BottleneckShift.findOne({ runId: run.id }).lean()),
      _id: undefined,
      runId: id,
    });
    expect(await BottleneckShift.countDocuments({ runId: id })).toBe(1);
    expect((await as('managerA').post(`/api/v1/simulations/${id}/retry`)).status).toBe(202);
    expect(await BottleneckShift.countDocuments({ runId: id })).toBe(0);
    await as('managerA').delete(`/api/v1/simulations/${id}`);
    await waitFor(
      async () =>
        (await as('managerA').get(`/api/v1/simulations/${id}`)).body.simulation.status ===
        'cancelled',
      { label: 'cancelled' },
    );

    expect((await as('managerA').delete(`/api/v1/scenarios/${scenario.id}`)).status).toBe(204);
    expect(await BottleneckShift.countDocuments({ scenarioId: scenario.id })).toBe(0);
  });
});

import http from 'node:http';
import request from 'supertest';
import { io as connect } from 'socket.io-client';
import { SOCKET_EVENTS as E } from '@factoryflow/shared';
import { attachRealtime } from '../src/realtime/socket.js';
import { publishToLine, publishToPlant } from '../src/realtime/bus.js';
import {
  bearer,
  buildTestContext,
  connectTestDb,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
  testConfig,
  waitFor,
} from './helpers.js';

const { app } = buildTestContext();
const server = http.createServer(app);
let realtime;
let url;
let plantA;
let plantB;
const tokens = {};
const users = {};
let lineA;
let lineB;
const sockets = [];

function open(who, token = tokens[who]) {
  const socket = connect(url, {
    auth: { token },
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
  });
  socket.received = [];
  socket.onAny((event, payload) => socket.received.push({ event, payload }));
  sockets.push(socket);
  return socket;
}
const connected = (socket) =>
  new Promise((resolve, reject) => {
    if (socket.connected) return resolve(socket);
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
const send = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));
const got = (socket, event, match = () => true) =>
  waitFor(() => socket.received.find((m) => m.event === event && match(m.payload)), {
    label: event,
    timeout: 5000,
  });

async function createLine(who, name) {
  const res = await request(app).post('/api/v1/lines').set(bearer(tokens[who])).send({ name });
  expect(res.status).toBe(201);
  return res.body.line;
}

beforeAll(async () => {
  await connectTestDb();
  realtime = attachRealtime({ httpServer: server, config: testConfig() });
  await new Promise((resolve) => server.listen(0, resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  plantA = await createPlant({ name: 'Alpha Works', code: 'ALPHA' });
  plantB = await createPlant({ name: 'Beta Works', code: 'BETA' });
  for (const [key, role, plant] of [
    ['asha', 'plantManager', plantA],
    ['ravi', 'plantManager', plantA],
    ['op', 'operator', plantA],
    ['bea', 'plantManager', plantB],
    ['admin', 'admin', plantA],
  ]) {
    users[key] = await createUser({ role, plant, name: key });
    tokens[key] = (await login(app, users[key])).token;
  }
  lineA = await createLine('asha', 'Line A');
  lineB = await createLine('bea', 'Line B');
});
afterEach(() => {
  for (const s of sockets.splice(0)) s.disconnect();
});
afterAll(async () => {
  await realtime.close();
  await disconnectTestDb();
});

describe('Socket.IO', () => {
  test('refuses a connection without a valid access token', async () => {
    await expect(connected(open('asha', 'not-a-token'))).rejects.toThrow('Unauthenticated');
    await expect(connected(open('asha', ''))).rejects.toThrow('Unauthenticated');
  });

  test('plant events reach that plant and admins only', async () => {
    const [asha, bea, admin] = await Promise.all(
      ['asha', 'bea', 'admin'].map((w) => connected(open(w))),
    );
    publishToPlant(plantA._id, E.SIM_PROGRESS, { runId: 'r1', completed: 1, total: 2 });
    await got(asha, E.SIM_PROGRESS);
    await got(admin, E.SIM_PROGRESS);
    publishToPlant(plantB._id, E.SIM_STATUS, { runId: 'r2', status: 'queued' });
    await got(bea, E.SIM_STATUS);
    await got(admin, E.SIM_STATUS);
    expect(asha.received.some((m) => m.event === E.SIM_STATUS)).toBe(false);
    expect(bea.received.some((m) => m.event === E.SIM_PROGRESS)).toBe(false);
  });

  test('watching a line checks the plant scope and joins its room', async () => {
    const asha = await connected(open('asha'));
    expect(await send(asha, E.LINE_WATCH, { lineId: lineB.id })).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });
    expect(await send(asha, E.LINE_WATCH, { lineId: 'x' })).toEqual({
      ok: false,
      error: 'VALIDATION_ERROR',
    });
    expect(await send(asha, E.LINE_WATCH, { lineId: lineA.id })).toEqual({
      ok: true,
      users: [],
      lock: null,
    });
    publishToLine(lineA.id, E.SIM_TICK, { runId: 'r1', machines: [] });
    await got(asha, E.SIM_TICK);
    await send(asha, E.LINE_UNWATCH, { lineId: lineA.id });
    publishToLine(lineA.id, E.SIM_TICK, { runId: 'r2', machines: [] });
    await new Promise((r) => setTimeout(r, 100));
    expect(asha.received.filter((m) => m.event === E.SIM_TICK)).toHaveLength(1);
  });

  test('editors see each other join and leave; two tabs count once', async () => {
    const asha = await connected(open('asha'));
    const ravi = await connected(open('ravi'));
    await send(asha, E.LINE_WATCH, { lineId: lineA.id, presence: true });
    const joined = await send(ravi, E.LINE_WATCH, { lineId: lineA.id, presence: true });
    expect(joined.users.map((u) => u.name).sort()).toEqual(['asha', 'ravi']);
    const join = await got(asha, E.PRESENCE_JOIN);
    expect(join.payload).toEqual({
      lineId: lineA.id,
      user: { id: String(users.ravi._id), name: 'ravi', role: 'plantManager' },
    });

    const ashaTab2 = await connected(open('asha'));
    await send(ashaTab2, E.LINE_WATCH, { lineId: lineA.id, presence: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(ravi.received.filter((m) => m.event === E.PRESENCE_JOIN)).toHaveLength(0);

    ashaTab2.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect(ravi.received.some((m) => m.event === E.PRESENCE_LEAVE)).toBe(false);
    asha.disconnect();
    const left = await got(ravi, E.PRESENCE_LEAVE);
    expect(left.payload.user.name).toBe('asha');
  });

  test('the first editor holds the layout lock; others see it until it is released', async () => {
    const asha = await connected(open('asha'));
    const ravi = await connected(open('ravi'));
    const op = await connected(open('op'));
    for (const s of [asha, ravi, op]) {
      await send(s, E.LINE_WATCH, { lineId: lineA.id, presence: true });
    }
    expect((await send(op, E.LAYOUT_EDITING, { lineId: lineA.id })).error).toBe('FORBIDDEN');

    const mine = await send(asha, E.LAYOUT_EDITING, { lineId: lineA.id });
    expect(mine.ok).toBe(true);
    const locked = await got(ravi, E.LAYOUT_LOCKED);
    expect(locked.payload.by.name).toBe('asha');
    expect(Date.parse(locked.payload.until)).toBeGreaterThan(Date.now());

    // Renewing does not announce the lock again; another editor is refused.
    await send(asha, E.LAYOUT_EDITING, { lineId: lineA.id });
    const refused = await send(ravi, E.LAYOUT_EDITING, { lineId: lineA.id });
    expect(refused).toMatchObject({ ok: false, error: 'LOCKED', lock: { by: { name: 'asha' } } });
    expect(ravi.received.filter((m) => m.event === E.LAYOUT_LOCKED)).toHaveLength(1);

    // A late viewer learns about the lock when watching.
    const late = await connected(open('ravi'));
    expect((await send(late, E.LINE_WATCH, { lineId: lineA.id })).lock.by.name).toBe('asha');

    // Only the holder can release it.
    await send(ravi, E.LAYOUT_RELEASE, { lineId: lineA.id });
    expect((await send(ravi, E.LAYOUT_EDITING, { lineId: lineA.id })).error).toBe('LOCKED');
    await send(asha, E.LAYOUT_RELEASE, { lineId: lineA.id });
    await got(ravi, E.LAYOUT_UNLOCKED);
    expect((await send(ravi, E.LAYOUT_EDITING, { lineId: lineA.id })).ok).toBe(true);

    // Leaving releases the lock.
    ravi.disconnect();
    await got(asha, E.LAYOUT_UNLOCKED, (p) => p.by.name === 'ravi');
  });

  test('editing needs presence on the line', async () => {
    const asha = await connected(open('asha'));
    expect((await send(asha, E.LAYOUT_EDITING, { lineId: lineA.id })).error).toBe('NOT_WATCHING');
  });

  test('saving a line tells its watchers the new version', async () => {
    const ravi = await connected(open('ravi'));
    await send(ravi, E.LINE_WATCH, { lineId: lineA.id });
    const current = (await request(app).get(`/api/v1/lines/${lineA.id}`).set(bearer(tokens.asha)))
      .body.line;
    const res = await request(app).put(`/api/v1/lines/${lineA.id}`).set(bearer(tokens.asha)).send({
      version: current.version,
      name: current.name,
      description: 'Renamed',
      layout: current.layout,
      buffers: current.buffers,
      machines: current.machines,
    });
    expect(res.status).toBe(200);
    const saved = await got(ravi, E.LAYOUT_SAVED);
    expect(saved.payload).toEqual({
      lineId: lineA.id,
      version: current.version + 1,
      by: { id: String(users.asha._id), name: 'asha' },
    });
  });

  test('the lock expires after its time to live', async () => {
    const short = http.createServer(app);
    let clock = Date.now();
    const rt = attachRealtime({ httpServer: short, config: testConfig(), now: () => clock });
    await new Promise((resolve) => short.listen(0, resolve));
    const base = `http://127.0.0.1:${short.address().port}`;
    const mk = (who) => {
      const s = connect(base, {
        auth: { token: tokens[who] },
        transports: ['websocket'],
        forceNew: true,
      });
      sockets.push(s);
      return connected(s);
    };
    const [asha, ravi] = await Promise.all([mk('asha'), mk('ravi')]);
    await send(asha, E.LINE_WATCH, { lineId: lineA.id, presence: true });
    await send(ravi, E.LINE_WATCH, { lineId: lineA.id, presence: true });
    expect((await send(asha, E.LAYOUT_EDITING, { lineId: lineA.id })).ok).toBe(true);
    clock += 31_000; // past LAYOUT_LOCK_TTL_MS
    expect((await send(ravi, E.LAYOUT_EDITING, { lineId: lineA.id })).ok).toBe(true);
    asha.disconnect();
    ravi.disconnect();
    await rt.close();
  });
});

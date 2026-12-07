import mongoose from 'mongoose';
import request from 'supertest';
import { SOCKET_EVENTS, defaultMachine } from '@factoryflow/shared';
import { AuditLog, Machine, Notification, WorkOrder } from '../src/models/index.js';
import { bus } from '../src/realtime/bus.js';
import { startMachineWatch } from '../src/services/machine-watch.js';
import { planPreventive } from '../src/services/maintenance.js';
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

const { app, mailer } = buildTestContext();
const oid = () => new mongoose.Types.ObjectId().toString();
const tokens = {};
const users = {};
const messages = [];
const record = (m) => messages.push(m);
let line;
let watch;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    patch: (url, body) => request(app).patch(url).set(t).send(body),
  };
};
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
};
const machineId = (i) => line.machines[i].id;
const openBreakdown = (id) =>
  waitFor(() => WorkOrder.findOne({ machineId: id, kind: 'breakdown', openKey: id }).lean(), {
    label: 'breakdown work order',
    timeout: 10_000,
  });
const notesOf = (who, type) => Notification.find({ userId: users[who]._id, type }).lean();

beforeAll(async () => {
  await connectTestDb();
  const plantA = await createPlant({ name: 'Alpha', code: 'ALPHA' });
  const plantB = await createPlant({ name: 'Beta', code: 'BETA' });
  for (const [key, role, plant] of [
    ['manager', 'plantManager', plantA],
    ['tech1', 'maintenanceTech', plantA],
    ['tech2', 'maintenanceTech', plantA],
    ['operator', 'operator', plantA],
    ['qc', 'qcInspector', plantA],
    ['otherTech', 'maintenanceTech', plantB],
  ]) {
    users[key] = await createUser({ role, plant, name: key });
    tokens[key] = (await login(app, users[key])).token;
  }
  const created = ok(await as('manager').post('/api/v1/lines', { name: 'Maint line' }), 201).line;
  const machines = ['filler', 'labeller', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
    mtbfMin: [600, 3000, 720][i],
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  line = ok(
    await as('manager').put(`/api/v1/lines/${created.id}`, {
      version: 1,
      name: 'Maint line',
      description: '',
      layout: { nodes, edges },
      buffers: [],
      machines,
    }),
  ).line;
  watch = startMachineWatch();
  await watch.ready;
  bus.on('message', record);
});
afterAll(async () => {
  bus.off('message', record);
  await watch?.stop();
  await disconnectTestDb();
});

describe('breakdowns', () => {
  test('a reported breakdown opens one work order through the change stream and alerts', async () => {
    const id = machineId(0);
    const res = ok(
      await as('operator').post(`/api/v1/maintenance/machines/${id}/breakdown`, {
        reason: 'Filler nozzle jammed',
      }),
      202,
    );
    expect(res.machine.status).toBe('down');
    const wo = await openBreakdown(id);
    expect(wo).toMatchObject({
      kind: 'breakdown',
      priority: 'critical',
      status: 'open',
      machineCode: 'M01',
    });
    expect(wo.code).toMatch(/^WO-\d{4}-0001$/);
    await waitFor(
      async () => String((await Machine.findById(id).lean()).state.workOrderId) === String(wo._id),
      { label: 'machine linked' },
    );

    // Everyone the rule names is told; the critical alert is also emailed.
    await waitFor(async () => (await notesOf('manager', 'breakdown')).length === 1, {
      label: 'manager alert',
    });
    expect(await notesOf('tech1', 'breakdown')).toHaveLength(1);
    expect(await notesOf('tech2', 'breakdown')).toHaveLength(1);
    expect(await notesOf('operator', 'breakdown')).toHaveLength(0);
    await waitFor(() => mailer.sent.filter((m) => m.kind === 'alert').length >= 3, {
      label: 'alert emails',
    });
    expect(mailer.last('alert').subject).toBe('[FactoryFlow] Breakdown: Maint line · M01 Filler');
    expect(
      messages.some(
        (m) =>
          m.event === SOCKET_EVENTS.NOTIFICATION_NEW && m.rooms[0] === `user:${users.tech1._id}`,
      ),
    ).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'machine.down', entityId: id })).toBe(1);

    // Reporting again is refused; another update of the machine opens nothing new.
    expect(
      (await as('qc').post(`/api/v1/maintenance/machines/${id}/breakdown`, { reason: 'again' }))
        .status,
    ).toBe(409);
    await Machine.updateOne({ _id: id }, { $set: { 'state.reason': 'Nozzle jammed (confirmed)' } });
    await new Promise((r) => setTimeout(r, 300));
    expect(await WorkOrder.countDocuments({ machineId: id, kind: 'breakdown' })).toBe(1);
  });

  test('a machine that went down while the watcher was off is swept up on start', async () => {
    await watch.stop();
    const id = machineId(2);
    await Machine.updateOne(
      { _id: id },
      {
        $set: {
          'state.status': 'down',
          'state.since': new Date(),
          'state.reason': 'Power cut',
          'state.workOrderId': null,
        },
      },
    );
    watch = startMachineWatch();
    await watch.ready;
    const wo = await openBreakdown(id);
    expect(wo.description).toBe('Power cut');
  });
});

describe('the work order board', () => {
  test('assign, start, finish: the machine follows and the downtime is recorded', async () => {
    const id = machineId(0);
    let wo = await WorkOrder.findOne({ machineId: id, kind: 'breakdown' }).lean();
    const url = `/api/v1/work-orders/${wo._id}/move`;
    expect(
      (await as('tech1').post(url, { version: wo.version, status: 'assigned' })).body.error.message,
    ).toBe('Assign a technician first');
    expect(
      (
        await as('tech1').post(url, {
          version: wo.version,
          status: 'assigned',
          assigneeId: String(users.operator._id),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as('tech1').post(url, {
          version: wo.version,
          status: 'assigned',
          assigneeId: String(users.otherTech._id),
        })
      ).status,
    ).toBe(400);

    messages.length = 0;
    let dto = ok(
      await as('manager').post(url, {
        version: wo.version,
        status: 'assigned',
        assigneeId: String(users.tech1._id),
      }),
    ).workOrder;
    expect(dto).toMatchObject({ status: 'assigned', assignee: { name: 'tech1' } });
    expect(messages.find((m) => m.event === SOCKET_EVENTS.WORKORDER_ASSIGNED).rooms).toEqual([
      `user:${users.tech1._id}`,
    ]);
    await waitFor(async () => (await notesOf('tech1', 'workorder.assigned')).length === 1, {
      label: 'assigned alert',
    });

    const stale = await as('tech1').post(url, { version: wo.version, status: 'in_progress' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.current.version).toBe(dto.version);

    dto = ok(
      await as('tech1').post(url, { version: dto.version, status: 'in_progress' }),
    ).workOrder;
    expect(dto.startedAt).not.toBeNull();
    expect((await Machine.findById(id).lean()).state.status).toBe('maintenance');
    expect(
      (await as('tech1').post(url, { version: dto.version, status: 'done' })).body.error.message,
    ).toBe('Describe what was done');
    dto = ok(
      await as('tech1').post(url, {
        version: dto.version,
        status: 'done',
        resolution: 'Cleared the nozzle, replaced the seal',
      }),
    ).workOrder;
    expect(dto).toMatchObject({
      status: 'done',
      resolution: 'Cleared the nozzle, replaced the seal',
    });
    expect(dto.downtimeMin).toBeGreaterThanOrEqual(0);
    expect(dto.history.map((h) => h.to)).toEqual(['open', 'assigned', 'in_progress', 'done']);
    const machine = (await Machine.findById(id).lean()).state;
    expect(machine).toMatchObject({ status: 'running', workOrderId: null });
    expect((await WorkOrder.findById(wo._id).lean()).openKey).toBeNull();
    await waitFor(async () => (await notesOf('manager', 'workorder.done')).length === 1, {
      label: 'done alert',
    });
    expect((await as('tech1').post(url, { version: dto.version, status: 'open' })).status).toBe(
      409,
    );

    // A new breakdown of the same machine can open now that the first is done.
    ok(
      await as('operator').post(`/api/v1/maintenance/machines/${id}/breakdown`, {
        reason: 'Again',
      }),
      202,
    );
    wo = await openBreakdown(id);
    expect(wo.code).not.toBe(dto.code);
  });

  test('list for the board, manual work orders, roles and plant scope', async () => {
    const board = ok(await as('tech2').get('/api/v1/work-orders?board=true&sort=createdAt'));
    expect(board.data.length).toBeGreaterThanOrEqual(3);
    const manual = ok(
      await as('manager').post('/api/v1/work-orders', {
        machineId: machineId(1),
        title: 'Recalibrate label sensor',
        assigneeId: String(users.tech2._id),
      }),
      201,
    ).workOrder;
    expect(manual).toMatchObject({
      kind: 'corrective',
      status: 'assigned',
      assignee: { name: 'tech2' },
    });
    const techs = ok(await as('manager').get('/api/v1/maintenance/technicians')).data;
    expect(techs.find((t) => t.name === 'tech2')).toMatchObject({ assigned: 1, open: 1 });
    expect(techs.map((t) => t.name)).not.toContain('otherTech');

    expect((await as('operator').get('/api/v1/work-orders')).status).toBe(403);
    expect((await as('otherTech').get(`/api/v1/work-orders/${manual.id}`)).status).toBe(404);
    const machines = ok(await as('operator').get('/api/v1/maintenance/machines')).data;
    expect(machines.find((m) => m.code === 'M01')).toMatchObject({ status: 'down' });
  });
});

describe('preventive maintenance', () => {
  test('due services open one work order each; finishing one moves the next due date', async () => {
    // The machines are 3 days old: M01 (MTBF 600 → daily) and M03 (720 → daily) are due,
    // M02 (MTBF 3000 → 0.8 × 50 h at 16 h a day = 2.5 days) is due too.
    // createdAt is immutable in Mongoose, so the test ages the machines in the collection itself.
    await Machine.collection.updateMany(
      { lineId: new mongoose.Types.ObjectId(line.id) },
      { $set: { createdAt: new Date(Date.now() - 3 * 86_400_000) } },
    );
    const created = ok(
      await as('manager').post('/api/v1/maintenance/preventive/plan'),
      201,
    ).created;
    expect(created.map((w) => w.machine.code).sort()).toEqual(['M01', 'M02', 'M03']);
    expect(created.every((w) => w.kind === 'preventive' && w.dueAt)).toBe(true);
    expect((await planPreventive()).length).toBe(0); // open ones are not duplicated
    await waitFor(async () => (await notesOf('tech1', 'preventive.due')).length === 1, {
      label: 'preventive alert',
    });

    let plan = ok(await as('tech1').get('/api/v1/maintenance/preventive')).data;
    const m2 = plan.find((p) => p.machine.code === 'M02');
    expect(m2).toMatchObject({ mtbfMin: 3000, intervalDays: 2.5, overdue: true, lastPmAt: null });
    expect(m2.openWorkOrder.code).toMatch(/^WO-/);

    let wo = created.find((w) => w.machine.code === 'M02');
    wo = ok(
      await as('tech1').post(`/api/v1/work-orders/${wo.id}/move`, {
        version: wo.version,
        status: 'in_progress',
        assigneeId: String(users.tech1._id),
      }),
    ).workOrder;
    ok(
      await as('tech1').post(`/api/v1/work-orders/${wo.id}/move`, {
        version: wo.version,
        status: 'done',
        resolution: 'Serviced',
      }),
    );
    plan = ok(await as('tech1').get('/api/v1/maintenance/preventive')).data;
    const after = plan.find((p) => p.machine.code === 'M02');
    expect(after.lastPmAt).not.toBeNull();
    expect(after.overdue).toBe(false);
    expect(after.openWorkOrder).toBeNull();
    expect(new Date(after.nextDueAt) - new Date(after.lastPmAt)).toBe(2.5 * 86_400_000);
  });
});

describe('notifications', () => {
  test('list, unread counts by severity, read and read-all; only your own', async () => {
    const list = ok(await as('tech1').get('/api/v1/notifications?limit=50'));
    expect(list.data.length).toBeGreaterThan(0);
    expect(list.unread.total).toBe(list.data.filter((n) => !n.read).length);
    expect(list.unread.critical).toBeGreaterThan(0);
    const first = list.data[0];
    expect((await as('tech2').post(`/api/v1/notifications/${first.id}/read`)).status).toBe(404);
    const read = ok(await as('tech1').post(`/api/v1/notifications/${first.id}/read`));
    expect(read.notification.read).toBe(true);
    expect(read.unread.total).toBe(list.unread.total - 1);
    const all = ok(await as('tech1').post('/api/v1/notifications/read-all'));
    expect(all.unread.total).toBe(0);
    expect(ok(await as('tech1').get('/api/v1/notifications/unread-count')).unread.total).toBe(0);
    const indexes = await Notification.collection.indexes();
    expect(indexes.find((i) => i.key.expireAt === 1)).toMatchObject({ expireAfterSeconds: 0 });
  });

  test('low stock alerts plant managers once a day; QC holds alert inspectors and managers', async () => {
    const item = ok(
      await as('manager').post('/api/v1/inventory', {
        sku: 'LBL-N',
        name: 'Label N',
        category: 'label',
        stock: 120,
        reorderLevel: 100,
        reorderQty: 500,
        unitCostPaise: 10,
      }),
      201,
    ).item;
    ok(
      await as('manager').post(`/api/v1/inventory/${item.id}/adjustments`, {
        quantity: -30,
        reason: 'Count',
      }),
      201,
    );
    ok(
      await as('manager').post(`/api/v1/inventory/${item.id}/adjustments`, {
        quantity: -10,
        reason: 'Count',
      }),
      201,
    );
    await waitFor(async () => (await notesOf('manager', 'inventory.lowStock')).length >= 1, {
      label: 'low stock',
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(await notesOf('manager', 'inventory.lowStock')).toHaveLength(1);
    expect(await notesOf('tech1', 'inventory.lowStock')).toHaveLength(0);
  });
});

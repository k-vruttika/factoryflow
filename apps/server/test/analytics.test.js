import mongoose from 'mongoose';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { SOCKET_EVENTS, defaultMachine, idealRateOf, shiftOee } from '@factoryflow/shared';
import { AuditLog, ProductionLog, QcInspection, Report, WorkOrder } from '../src/models/index.js';
import { bus } from '../src/realtime/bus.js';
import { lastWeek, sendWeeklyReports } from '../src/services/reports.js';
import { configureReports } from '../src/services/reports.js';
import {
  bearer,
  buildTestContext,
  connectTestDb,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
} from './helpers.js';

const { app, mailer, config } = buildTestContext();
const oid = () => new mongoose.Types.ObjectId().toString();
const SHIFTS = [
  { name: 'A', start: '06:00', end: '14:00' },
  { name: 'B', start: '14:00', end: '22:00' },
  { name: 'C', start: '22:00', end: '06:00' },
];
const tokens = {};
const users = {};
const messages = [];
const record = (m) => messages.push(m);
let plantA;
let plantB;
let line;
let ideal;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    patch: (url, body) => request(app).patch(url).set(t).send(body),
    binary: (url) =>
      request(app)
        .get(url)
        .set(t)
        .buffer(true)
        .parse((res, cb) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }),
  };
};
const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
};

/** A stored log with known figures (bypassing the API, for the aggregation tests). */
const putLog = (
  day,
  shift,
  {
    downtime = [],
    totalCount,
    goodCount,
    rejects = [],
    plant = plantA,
    lineId = line.id,
    lineName = 'OEE line',
  },
) =>
  ProductionLog.create({
    plantId: plant._id,
    lineId,
    lineName,
    day,
    date: new Date(`${day}T00:00:00Z`),
    shift,
    start: new Date(`${day}T00:30:00Z`),
    end: new Date(`${day}T08:30:00Z`),
    plannedMin: 480,
    idealRatePerMin: ideal,
    downtime,
    totalCount,
    goodCount,
    rejects,
  });

beforeAll(async () => {
  await connectTestDb();
  plantA = await createPlant({
    name: 'Alpha',
    code: 'ALPHA',
    timezone: 'Asia/Kolkata',
    shifts: SHIFTS,
  });
  plantB = await createPlant({
    name: 'Beta',
    code: 'BETA',
    timezone: 'Asia/Kolkata',
    shifts: SHIFTS,
  });
  for (const [key, role, plant] of [
    ['admin', 'admin', plantA],
    ['manager', 'plantManager', plantA],
    ['operator', 'operator', plantA],
    ['qc', 'qcInspector', plantA],
    ['otherManager', 'plantManager', plantB],
  ]) {
    users[key] = await createUser({ role, plant, name: key, status: 'active' });
    tokens[key] = (await login(app, users[key])).token;
  }
  const created = ok(await as('manager').post('/api/v1/lines', { name: 'OEE line' }), 201).line;
  const machines = ['filler', 'labeller', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  line = ok(
    await as('manager').put(`/api/v1/lines/${created.id}`, {
      version: 1,
      name: 'OEE line',
      description: '',
      layout: { nodes, edges },
      buffers: [],
      machines,
    }),
  ).line;
  ideal = idealRateOf(line.machines);
  bus.on('message', record);
});
afterAll(async () => {
  bus.off('message', record);
  await disconnectTestDb();
});

describe('production logs', () => {
  const day = '2026-10-05';
  // A on 5 Oct in India: 00:30 to 08:30 UTC.
  const at = (hhmm) => new Date(`${day}T${hhmm}:00Z`);

  test('the draft takes breakdown downtime from work orders and rejects from QC', async () => {
    const filler = line.machines[0];
    await WorkOrder.create({
      plantId: plantA._id,
      code: 'WO-2026-0001',
      kind: 'breakdown',
      machineId: filler.id,
      machineCode: 'M01',
      machineName: filler.name,
      lineId: line.id,
      title: 'Filler down',
      status: 'done',
      source: { kind: 'machine-down', at: at('07:30') }, // 30 min of it in shift A
      doneAt: at('09:00'),
      downtimeMin: 90,
    });
    const qc = (i, result, failed) =>
      QcInspection.create({
        plantId: plantA._id,
        clientId: oid(),
        batchId: oid(),
        batchCode: 'B-1',
        orderId: oid(),
        lineId: line.id,
        productId: oid(),
        productType: 'liquid',
        unitId: `U-${i}`,
        attempt: 1,
        checks: {},
        failed,
        result,
        inspectedAt: at('03:00'),
        inspectorId: users.qc._id,
      });
    await qc(1, 'rework', ['labelOffsetMm']);
    await qc(2, 'scrap', ['labelOffsetMm', 'seal']);
    await qc(3, 'pass', []);

    const { draft } = ok(
      await as('operator').get(
        `/api/v1/production-logs/draft?lineId=${line.id}&day=${day}&shift=A`,
      ),
    );
    expect(draft).toMatchObject({ plannedMin: 480, idealRatePerMin: ideal, existing: null });
    expect(draft.start).toBe('2026-10-05T00:30:00.000Z');
    expect(draft.downtime).toEqual([
      expect.objectContaining({ reason: 'breakdown', minutes: 60, note: 'WO-2026-0001 M01' }),
    ]);
    expect(draft.rejects).toEqual(
      expect.arrayContaining([
        { reason: 'labelOffsetMm', count: 2 },
        { reason: 'seal', count: 1 },
      ]),
    );
    expect(draft.qc).toEqual({ inspected: 3, rework: 1, scrap: 1 });
  });

  test('logging a shift computes its OEE, audits it and tells the plant', async () => {
    const body = {
      lineId: line.id,
      day,
      shift: 'A',
      totalCount: 15_000,
      goodCount: 14_700,
      downtime: [
        { reason: 'breakdown', minutes: 60 },
        { reason: 'minorStop', minutes: 12 },
      ],
      rejects: [{ reason: 'labelOffsetMm', count: 300 }],
    };
    const { log } = ok(await as('operator').post('/api/v1/production-logs', body), 201);
    const want = shiftOee({
      plannedMin: 480,
      downtimeMin: 72,
      idealRatePerMin: ideal,
      totalCount: 15_000,
      goodCount: 14_700,
    });
    expect(log).toMatchObject({ downtimeMin: 72, runMin: 408, version: 1, source: 'manual' });
    expect(log.oee).toBeCloseTo(want.oee, 10);
    expect(log.availability).toBeCloseTo(408 / 480, 10);
    const audit = await AuditLog.findOne({ action: 'production.log', entityId: log.id }).lean();
    expect(audit.summary).toMatch(
      /Logged OEE line shift A of 2026-10-05: 15000 made, OEE \d+\.\d%/,
    );
    expect(messages.some((m) => m.event === SOCKET_EVENTS.PRODUCTION_LOGGED)).toBe(true);

    // The same shift again is a 409 with the stored log.
    const dup = await as('manager').post('/api/v1/production-logs', body);
    expect(dup.status).toBe(409);
    expect(dup.body.error.details.current.id).toBe(log.id);
    // The draft now points at it.
    const { draft } = ok(
      await as('operator').get(
        `/api/v1/production-logs/draft?lineId=${line.id}&day=${day}&shift=A`,
      ),
    );
    expect(draft.existing.id).toBe(log.id);

    // Correcting it needs the current version; the audit entry keeps the diff.
    const fix = {
      ...body,
      version: 1,
      goodCount: 14_800,
      rejects: [{ reason: 'labelOffsetMm', count: 200 }],
    };
    delete fix.lineId;
    delete fix.day;
    delete fix.shift;
    const updated = ok(await as('manager').patch(`/api/v1/production-logs/${log.id}`, fix)).log;
    expect(updated.version).toBe(2);
    expect(updated.quality).toBeCloseTo(14_800 / 15_000, 10);
    const stale = await as('operator').patch(`/api/v1/production-logs/${log.id}`, fix);
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.current.version).toBe(2);
    const change = await AuditLog.findOne({ action: 'production.update', entityId: log.id }).lean();
    expect(change.before).toEqual({ goodCount: 14_700, rejects: ['labelOffsetMm 300'] });
    expect(change.after).toEqual({ goodCount: 14_800, rejects: ['labelOffsetMm 200'] });
  });

  test('bad logs are refused: good above made, too much downtime, future shifts, wrong role', async () => {
    const base = { lineId: line.id, day: '2026-10-06', shift: 'B', totalCount: 100, goodCount: 90 };
    const over = await as('operator').post('/api/v1/production-logs', { ...base, goodCount: 101 });
    expect(over.status).toBe(400);
    expect(over.body.error.details[0].path).toEqual(['goodCount']);
    const long = await as('operator').post('/api/v1/production-logs', {
      ...base,
      downtime: [{ reason: 'breakdown', minutes: 500 }],
    });
    expect(long.status).toBe(400);
    expect(long.body.error.message).toBe('Downtime is longer than the shift');
    const future = await as('operator').post('/api/v1/production-logs', {
      ...base,
      day: '2099-01-01',
    });
    expect(future.status).toBe(400);
    const unknown = await as('operator').post('/api/v1/production-logs', { ...base, shift: 'Z' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details[0].message).toBe("The plant's shifts are A, B, C");
    expect((await as('qc').post('/api/v1/production-logs', base)).status).toBe(403);
    // Other plants' lines do not exist for you.
    expect((await as('otherManager').post('/api/v1/production-logs', base)).status).toBe(404);
    // Everyone may read them.
    const list = ok(await as('qc').get('/api/v1/production-logs?from=2026-10-01&to=2026-10-31'));
    expect(list.data.map((l) => l.day)).toEqual(['2026-10-05']);
    expect(ok(await as('otherManager').get('/api/v1/production-logs')).data).toEqual([]);
  });
});

describe('OEE analytics', () => {
  beforeAll(async () => {
    await ProductionLog.deleteMany({});
    // 1-7 Nov: shift A every day; B on 7 Nov with a long breakdown. 25-31 Oct lie before the
    // period but feed the rolling window.
    for (let d = 25; d <= 31; d++) {
      await putLog(`2026-10-${d}`, 'A', { totalCount: 15_000, goodCount: 14_200 });
    }
    for (let d = 1; d <= 7; d++) {
      await putLog(`2026-11-0${d}`, 'A', {
        downtime: [{ reason: 'minorStop', minutes: 20 }],
        totalCount: 17_000,
        goodCount: 16_660,
        rejects: [
          { reason: 'labelOffsetMm', count: 200 },
          { reason: 'fillMl', count: 100 },
          { reason: 'seal', count: 40 },
        ],
      });
    }
    await putLog('2026-11-07', 'B', {
      downtime: [
        { reason: 'breakdown', minutes: 120 },
        { reason: 'changeover', minutes: 30 },
      ],
      totalCount: 11_000,
      goodCount: 10_000,
      rejects: [{ reason: 'fillMl', count: 1000 }],
    });
    // Another plant's shift must never show up.
    await putLog('2026-11-03', 'A', { plant: plantB, lineId: oid(), totalCount: 1, goodCount: 0 });
  });

  const oee = (who, qs) => as(who).get(`/api/v1/analytics/oee?${qs}`);

  test('totals come from summed figures; views by shift, line and day', async () => {
    const r = ok(await oee('manager', 'from=2026-11-01&to=2026-11-07'));
    const run = 7 * 460 + 330;
    const made = 7 * 17_000 + 11_000;
    const good = 7 * 16_660 + 10_000;
    expect(r.totals).toMatchObject({
      shifts: 8,
      plannedMin: 8 * 480,
      runMin: run,
      totalCount: made,
      goodCount: good,
    });
    expect(r.totals.availability).toBeCloseTo(run / (8 * 480), 10);
    expect(r.totals.performance).toBeCloseTo(made / (ideal * run), 10);
    expect(r.totals.quality).toBeCloseTo(good / made, 10);
    expect(r.target).toBe(0.85);
    expect(r.byShift.map((s) => [s.shift, s.shifts])).toEqual([
      ['A', 7],
      ['B', 1],
    ]);
    expect(r.byLine).toEqual([
      expect.objectContaining({ lineId: line.id, name: 'OEE line', shifts: 8 }),
    ]);
    expect(r.byDay).toHaveLength(7);
    expect(r.byDay[0].day).toBe('2026-11-01');
    // Previous period (25-31 Oct): its own totals.
    expect(r.previous).toMatchObject({ shifts: 7, totalCount: 7 * 15_000 });
  });

  test('the rolling 7-day OEE includes the days before the period', async () => {
    const r = ok(await oee('manager', 'from=2026-11-01&to=2026-11-07'));
    // 1 Nov's window is 26 Oct to 1 Nov: six October days and itself.
    const oct = shiftOee({
      plannedMin: 480,
      idealRatePerMin: ideal,
      totalCount: 15_000,
      goodCount: 14_200,
    });
    const nov = shiftOee({
      plannedMin: 480,
      downtimeMin: 20,
      idealRatePerMin: ideal,
      totalCount: 17_000,
      goodCount: 16_660,
    });
    const run = 6 * oct.runMin + nov.runMin;
    const made = 6 * 15_000 + 17_000;
    const want =
      (run / (7 * 480)) *
      (made / (6 * oct.idealCount + nov.idealCount)) *
      ((6 * 14_200 + 16_660) / made);
    expect(r.byDay[0].rollingOee).toBeCloseTo(want, 10);
    expect(r.byDay[0].oee).toBeCloseTo(nov.oee, 10);
  });

  test('downtime by reason, reject Pareto with running share, OEE distribution, worst shifts', async () => {
    const r = ok(await oee('manager', 'from=2026-11-01&to=2026-11-07'));
    expect(r.downtime).toEqual([
      { reason: 'minorStop', minutes: 140, events: 7 },
      { reason: 'breakdown', minutes: 120, events: 1 },
      { reason: 'changeover', minutes: 30, events: 1 },
    ]);
    const all = 7 * 340 + 1000;
    expect(r.rejects.map((x) => [x.reason, x.count])).toEqual([
      ['fillMl', 1700],
      ['labelOffsetMm', 1400],
      ['seal', 280],
    ]);
    expect(r.rejects[0].share).toBeCloseTo(1700 / all, 10);
    expect(r.rejects[1].cumulativeShare).toBeCloseTo(3100 / all, 10);
    expect(r.rejects[2].cumulativeShare).toBeCloseTo(1, 10);
    expect(r.distribution.reduce((a, b) => a + b.shifts, 0)).toBe(8);
    expect(r.distribution.at(-1)).toMatchObject({ min: 0.9, max: 1 });
    expect(r.worst[0]).toMatchObject({ day: '2026-11-07', shift: 'B', downtimeMin: 150 });
  });

  test('filters by line; scoped to the plant; the period is checked', async () => {
    const other = ok(await oee('manager', `from=2026-11-01&to=2026-11-07&lineId=${oid()}`));
    expect(other.totals.shifts).toBe(0);
    expect(other.totals.oee).toBe(0);
    const beta = ok(await oee('otherManager', 'from=2026-11-01&to=2026-11-07'));
    expect(beta.totals.shifts).toBe(1);
    expect((await oee('manager', 'from=2026-11-07&to=2026-11-01')).status).toBe(400);
    expect(
      (await oee('otherManager', `from=2026-11-01&to=2026-11-07&plantId=${plantA._id}`)).status,
    ).toBe(403);
  });
});

describe('reports', () => {
  test('an OEE report as PDF and Excel, stored and downloadable', async () => {
    const body = { type: 'oee', from: '2026-11-01', to: '2026-11-07', lineId: line.id };
    const pdf = ok(
      await as('operator').post('/api/v1/reports', { ...body, format: 'pdf' }),
      201,
    ).report;
    expect(pdf).toMatchObject({
      type: 'oee',
      format: 'pdf',
      title: 'OEE and quality, OEE line, 2026-11-01 to 2026-11-07',
      fileName: 'oee-oee-line-2026-11-01-to-2026-11-07.pdf',
      source: 'manual',
      createdBy: { id: String(users.operator._id), name: 'operator' },
    });
    const file = await as('operator').binary(`/api/v1/reports/${pdf.id}/download`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toBe(`attachment; filename="${pdf.fileName}"`);
    expect(file.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(file.body.length).toBe(pdf.size);

    const xlsx = ok(
      await as('manager').post('/api/v1/reports', { ...body, format: 'xlsx' }),
      201,
    ).report;
    const sheet = await as('manager').binary(`/api/v1/reports/${xlsx.id}/download`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(sheet.body);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'About',
      'Daily',
      'By shift',
      'By line',
      'Downtime',
      'Rejects',
      'Shift logs',
    ]);
    expect(wb.getWorksheet('Daily').rowCount).toBe(8); // header + 7 days
    expect(wb.getWorksheet('Shift logs').getRow(2).getCell(1).value).toBe('2026-11-01');

    const list = ok(await as('qc').get('/api/v1/reports'));
    expect(list.data.map((r) => r.id)).toEqual([xlsx.id, pdf.id]);
    expect((await as('otherManager').get(`/api/v1/reports/${pdf.id}/download`)).status).toBe(404);
  });

  test('a maintenance report lists the work orders of the period', async () => {
    const res = ok(
      await as('manager')
        .post('/api/v1/reports', {
          type: 'maintenance',
          format: 'xlsx',
          from: '2020-01-01',
          to: '2030-12-31',
        })
        .then((r) => r),
      400,
    );
    expect(res.error.details[0].message).toBe('At most 366 days');
    const now = new Date().toISOString().slice(0, 10);
    const r = ok(
      await as('manager').post('/api/v1/reports', {
        type: 'maintenance',
        format: 'xlsx',
        from: '2026-01-01',
        to: now > '2026-12-31' ? '2026-12-31' : now,
      }),
      201,
    ).report;
    const file = await as('manager').binary(`/api/v1/reports/${r.id}/download`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.body);
    const rows = wb
      .getWorksheet('Work orders')
      .getSheetValues()
      .slice(2)
      .map((row) => row[1]);
    expect(rows).toEqual(['WO-2026-0001']);
    const pdf = ok(
      await as('manager').post('/api/v1/reports', {
        type: 'maintenance',
        format: 'pdf',
        from: '2026-01-01',
        to: '2026-12-31',
      }),
      201,
    ).report;
    expect(pdf.size).toBeGreaterThan(1000);
  });

  test('the weekly report emails PDF and Excel to the plant managers', async () => {
    configureReports({ mailer, config });
    const now = new Date('2026-11-09T03:00:00Z'); // Monday 08:30 in India
    expect(lastWeek('Asia/Kolkata', now)).toEqual({ from: '2026-11-02', to: '2026-11-08' });
    mailer.sent.length = 0;
    const sent = await sendWeeklyReports({ now });
    // Alpha has production that week; Beta only on 3 Nov, which is in it too.
    expect(sent.map((s) => s.plantId).sort()).toEqual(
      [String(plantA._id), String(plantB._id)].sort(),
    );
    const toManager = mailer.sent.find((m) => m.to === users.manager.email);
    expect(toManager.kind).toBe('report');
    expect(toManager.subject).toBe(
      '[FactoryFlow] Weekly OEE report: Alpha, 2026-11-02 to 2026-11-08',
    );
    expect(toManager.attachments.map((a) => a.filename)).toEqual([
      'oee-alpha-2026-11-02-to-2026-11-08.pdf',
      'oee-alpha-2026-11-02-to-2026-11-08.xlsx',
    ]);
    expect(toManager.attachments[0].content.subarray(0, 5).toString()).toBe('%PDF-');
    const stored = await Report.find({ plantId: plantA._id, source: 'schedule' }).lean();
    expect(stored).toHaveLength(2);
    expect(stored[0].emailedTo).toEqual([users.manager.email]);
    // Nothing logged in that week: no email.
    mailer.sent.length = 0;
    expect(await sendWeeklyReports({ now: new Date('2027-06-07T03:00:00Z') })).toEqual([]);
    expect(mailer.sent).toEqual([]);
  });

  test('sending the weekly report now: managers and admins only, own plant', async () => {
    mailer.sent.length = 0;
    expect((await as('operator').post('/api/v1/reports/weekly/send', {})).status).toBe(403);
    const r = ok(await as('manager').post('/api/v1/reports/weekly/send', {}));
    expect(Array.isArray(r.sent)).toBe(true);
    const cross = await as('manager').post('/api/v1/reports/weekly/send', {
      plantId: String(plantB._id),
    });
    expect(cross.status).toBe(403);
  });
});

describe('audit log', () => {
  beforeAll(async () => {
    const entry = (plant, action, summary, at) =>
      AuditLog.create({
        plantId: plant?._id ?? null,
        userId: users.admin._id,
        action,
        entityType: action.split('.')[0],
        summary,
        before: { name: 'Old' },
        after: { name: 'New' },
        createdAt: at,
      });
    await entry(
      plantA,
      'product.update',
      'Renamed product Bottling to Juice',
      new Date('2026-11-20T10:00:00Z'),
    );
    await entry(
      plantA,
      'product.create',
      'Created product Mango Juice',
      new Date('2026-11-21T10:00:00Z'),
    );
    await entry(
      plantB,
      'product.update',
      'Renamed product in Beta',
      new Date('2026-11-22T10:00:00Z'),
    );
    await entry(null, 'plant.create', 'Created plant Gamma', new Date('2026-11-23T10:00:00Z'));
  });

  const list = (who, qs = '') => as(who).get(`/api/v1/audit?${qs}`);

  test('newest first, with the actor; plant managers see their plant, admins every plant', async () => {
    const mine = ok(await list('manager'));
    expect(mine.data.every((e) => e.plant?.name === 'Alpha')).toBe(true);
    expect(mine.data.map((e) => e.at)).toEqual([...mine.data.map((e) => e.at)].sort().reverse());
    const rename = mine.data.find((e) => e.action === 'product.update');
    expect(rename).toMatchObject({
      entityType: 'product',
      summary: 'Renamed product Bottling to Juice',
      before: { name: 'Old' },
      after: { name: 'New' },
      user: { id: String(users.admin._id), name: 'admin', role: 'admin' },
    });
    const all = ok(await list('admin', 'limit=100'));
    const summaries = all.data.map((e) => e.summary);
    expect(summaries).toEqual(
      expect.arrayContaining(['Renamed product in Beta', 'Created plant Gamma']),
    );
    expect((await list('operator')).status).toBe(403);
    expect((await list('qc')).status).toBe(403);
  });

  test('cursor pages, filters and text search', async () => {
    const first = ok(await list('admin', 'limit=2'));
    expect(first.data).toHaveLength(2);
    const second = ok(await list('admin', `limit=2&cursor=${first.nextCursor}`));
    expect(second.data[0].id).not.toBe(first.data[1].id);
    expect(second.data[0].at <= first.data[1].at).toBe(true);

    const renames = ok(await list('admin', 'action=product.update'));
    expect(renames.data.map((e) => e.summary)).toEqual([
      'Renamed product in Beta',
      'Renamed product Bottling to Juice',
    ]);
    const products = ok(await list('manager', 'entityType=product'));
    expect(products.data.map((e) => e.action)).toEqual(['product.create', 'product.update']);
    const dated = ok(await list('admin', 'from=2026-11-21&to=2026-11-22'));
    expect(dated.data.map((e) => e.summary)).toEqual([
      'Renamed product in Beta',
      'Created product Mango Juice',
    ]);
    const found = ok(await list('admin', 'q=renamed'));
    expect(found.data.map((e) => e.summary).sort()).toEqual([
      'Renamed product Bottling to Juice',
      'Renamed product in Beta',
    ]);
    const paged = ok(await list('admin', 'q=renamed&limit=1'));
    const next = ok(await list('admin', `q=renamed&limit=1&cursor=${paged.nextCursor}`));
    expect(next.data).toHaveLength(1);
    expect(next.data[0].id).not.toBe(paged.data[0].id);
  });

  test('facets list the actions, entity types and people in your scope', async () => {
    const f = ok(await as('manager').get('/api/v1/audit/facets'));
    expect(f.actions).toEqual(
      expect.arrayContaining(['line.create', 'product.create', 'product.update']),
    );
    expect(f.actions).not.toContain('plant.create');
    expect(f.users.map((u) => u.name)).toEqual(expect.arrayContaining(['admin', 'manager']));
  });
});

import request from 'supertest';
import { importReportSchema, lineSchema } from '@factoryflow/shared';
import { parseCsv } from '../src/lib/csv.js';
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

describe('parseCsv', () => {
  test('handles quotes, escaped quotes, CRLF, a BOM and blank lines', () => {
    const csv = '﻿code,name\r\nM01,"Filler, big"\r\n\r\nM02,"Say ""hi"""\n';
    expect(parseCsv(csv)).toEqual([
      { line: 1, cells: ['code', 'name'] },
      { line: 2, cells: ['M01', 'Filler, big'] },
      { line: 4, cells: ['M02', 'Say "hi"'] },
    ]);
  });

  test('reports the starting line of a record with a quoted line break', () => {
    const records = parseCsv('a,b\n"x\ny",1\nlast,2');
    expect(records.map((r) => r.line)).toEqual([1, 2, 4]);
    expect(records[1].cells[0]).toBe('x\ny');
  });

  test('keeps empty cells and rejects an unclosed quote', () => {
    expect(parseCsv('a,,c')).toEqual([{ line: 1, cells: ['a', '', 'c'] }]);
    expect(() => parseCsv('a\n"open,1')).toThrow(/line 2/);
  });
});

let plant;
let manager;
let token;

beforeAll(async () => {
  await connectTestDb();
  plant = await createPlant();
  manager = await createUser({ role: 'plantManager', plant });
  token = (await login(app, manager)).token;
});
afterAll(disconnectTestDb);

const HEADER =
  'code,name,type,speed,cycle_time,mtbf_min,mttr_min,changeover_same_min,changeover_cross_min,reject_rate_pct';

async function lineWithOneMachine() {
  const created = await request(app)
    .post('/api/v1/lines')
    .set(bearer(token))
    .send({ name: `Import ${Date.now()}-${Math.random()}` });
  const line = created.body.line;
  const id =
    '0123456789abcdef0123' +
    Math.floor(Math.random() * 0xffff)
      .toString(16)
      .padStart(4, '0');
  const res = await request(app)
    .put(`/api/v1/lines/${line.id}`)
    .set(bearer(token))
    .send({
      version: 1,
      name: line.name,
      description: '',
      layout: { nodes: [{ id, kind: 'machine', x: 40, y: 120 }], edges: [] },
      buffers: [],
      machines: [
        {
          id,
          code: 'M01',
          name: 'Rinser',
          type: 'rinser',
          speed: 60,
          cycleTime: { kind: 'fixed', value: 1 },
          mtbfMin: 900,
          mttrMin: 15,
          changeover: { sameTypeMin: 5, crossTypeMin: 20 },
          rejectRate: 0,
        },
      ],
    });
  expect(res.status).toBe(200);
  return res.body.line;
}

const upload = (lineId, csv, query = '') =>
  request(app)
    .post(`/api/v1/lines/${lineId}/import${query}`)
    .set(bearer(token))
    .set('Content-Type', 'text/csv')
    .send(csv);

describe('POST /lines/:id/import', () => {
  test('validate returns a per-row report and writes nothing', async () => {
    const line = await lineWithOneMachine();
    const csv = [
      HEADER,
      'M01,Rinser 2,rinser,70,"normal(1, 0.1)",900,15,10,30,0.5', // update existing
      'M02,,Filler,50,1.2,600,20,10,30,1', // create; name from the type; label as type
      'M03,Labeller,QC Inspection,abc,,,,,,', // bad speed
      'M04,Packer,packer,40,"weird(1)",,,,,', // bad cycle time
      'M02,Again,filler,,,,,,,', // duplicate code
      'X9,Bad code,warpdrive,,,,,,,150', // bad code, type and reject rate
    ].join('\n');
    const res = await upload(line.id, csv);
    expect(res.status).toBe(200);
    const report = importReportSchema.parse(res.body.report);
    expect(report.valid).toBe(false);
    expect(report.summary).toEqual({ rows: 6, create: 1, update: 1, errors: 4 });
    const byRow = Object.fromEntries(report.rows.map((r) => [r.row, r]));
    expect(byRow[2].action).toBe('update');
    expect(byRow[3]).toMatchObject({ code: 'M02', action: 'create', errors: [] });
    expect(byRow[4].errors).toEqual([{ field: 'speed', message: 'Enter a number' }]);
    expect(byRow[5].errors[0].field).toBe('cycle_time');
    expect(byRow[6].errors).toEqual([{ field: 'code', message: 'Duplicate of line 3' }]);
    expect(byRow[7].errors.map((e) => e.field).sort()).toEqual(['code', 'reject_rate_pct', 'type']);
    expect(res.body.line.version).toBe(2);

    expect(await Machine.countDocuments({ lineId: line.id })).toBe(1);
    expect((await Line.findById(line.id).lean()).version).toBe(2);
  });

  test('commit saves valid rows: updates in place, chains new machines after the flow', async () => {
    const line = await lineWithOneMachine();
    const csv = [
      'code,type,name,speed,reject_rate_pct',
      'M01,rinser,Rinser,75,',
      'M02,filler,Filler,50,1.5',
      'M03,packer,Packer,,',
    ].join('\r\n');
    const check = await upload(line.id, csv);
    expect(check.body.report.valid).toBe(true);

    const res = await upload(line.id, csv, `?mode=commit&version=${check.body.line.version}`);
    expect(res.status).toBe(200);
    const saved = lineSchema.parse(res.body.line);
    expect(saved.version).toBe(3);
    const byCode = Object.fromEntries(saved.machines.map((m) => [m.code, m]));
    expect(byCode.M01.speed).toBe(75);
    expect(byCode.M02.rejectRate).toBeCloseTo(0.015);
    expect(byCode.M03.speed).toBe(40); // packer default
    expect(saved.layout.edges.map((e) => [e.from, e.to])).toEqual([
      [byCode.M01.id, byCode.M02.id],
      [byCode.M02.id, byCode.M03.id],
    ]);
    expect(await AuditLog.countDocuments({ action: 'line.import', entityId: line.id })).toBe(1);
  });

  test('commit is refused when rows have errors, the version is stale or missing', async () => {
    const line = await lineWithOneMachine();
    const bad = await upload(line.id, 'code,type\nM02,warpdrive\n', '?mode=commit&version=2');
    expect(bad.status).toBe(400);
    expect(importReportSchema.parse(bad.body.error.details).summary.errors).toBe(1);

    const missing = await upload(line.id, 'code,type\nM02,filler\n', '?mode=commit');
    expect(missing.status).toBe(400);

    const stale = await upload(line.id, 'code,type\nM02,filler\n', '?mode=commit&version=1');
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.current.version).toBe(2);
    expect(await Machine.countDocuments({ lineId: line.id })).toBe(1);
  });

  test('header problems are a 400 listing missing and unknown columns', async () => {
    const line = await lineWithOneMachine();
    const res = await upload(line.id, 'name,typo_column\nFiller,1\n');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toMatchObject({
      missing: ['code', 'type'],
      unknown: ['typo_column'],
    });
    expect((await upload(line.id, '')).status).toBe(400);
    expect((await upload(line.id, 'code,type\n')).status).toBe(400);
  });

  test('non-CSV bodies are a 415', async () => {
    const line = await lineWithOneMachine();
    const res = await request(app)
      .post(`/api/v1/lines/${line.id}/import`)
      .set(bearer(token))
      .send({ csv: 'code,type' });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  test('operators cannot import', async () => {
    const line = await lineWithOneMachine();
    const operator = await createUser({ role: 'operator', plant });
    const { token: opToken } = await login(app, operator);
    const res = await request(app)
      .post(`/api/v1/lines/${line.id}/import`)
      .set(bearer(opToken))
      .set('Content-Type', 'text/csv')
      .send('code,type\nM02,filler\n');
    expect(res.status).toBe(403);
  });
});

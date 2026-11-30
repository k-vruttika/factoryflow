import mongoose from 'mongoose';
import request from 'supertest';
import {
  aiConversationSchema,
  aiSuggestionSchema,
  defaultMachine,
  fieldsForCause,
} from '@factoryflow/shared';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/logger.js';
import { loadConfig } from '../src/config.js';
import { AuditLog } from '../src/models/index.js';
import { createGeminiAdapter, createMockAdapter } from '../src/services/ai/adapters.js';
import { pairedGain, isProven } from '../src/services/ai/suggestions.js';
import {
  TEST_ENV,
  bearer,
  connectTestDb,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
  testConfig,
  waitFor,
} from './helpers.js';

// The offline adapter, with fix proposals that a test can replace.
const mock = createMockAdapter();
let fixes = null;
const ai = {
  provider: 'mock',
  model: 'test',
  chat: (args) => mock.chat(args),
  proposeFixes: (args) => (fixes ? fixes(args) : mock.proposeFixes(args)),
};
const config = testConfig();
const app = createApp({ config, logger: createLogger(config), ai });
const jobs = app.locals.jobs;
const oid = () => new mongoose.Types.ObjectId().toString();
const tokens = {};
let run;
let scenario;

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    delete: (url) => request(app).delete(url).set(t),
  };
};

/** POST /ai/chat and parse the server-sent events. */
async function ask(who, body) {
  const res = await request(app)
    .post('/api/v1/ai/chat')
    .set(bearer(tokens[who]))
    .send(body)
    .buffer(true)
    .parse((r, cb) => {
      let data = '';
      r.on('data', (c) => (data += c));
      r.on('end', () => cb(null, data));
    });
  const events =
    typeof res.body === 'string'
      ? res.body
          .split('\n\n')
          .filter(Boolean)
          .map((block) => {
            const [e, d] = block.split('\n');
            return { event: e.slice(7), data: JSON.parse(d.slice(6)) };
          })
      : [];
  return { res, events };
}

const getRun = async (id) =>
  (await as('managerA').get(`/api/v1/simulations/${id}`)).body.simulation;
const settled = (id) =>
  waitFor(
    async () => {
      const r = await getRun(id);
      return r.status === 'succeeded' ? r : null;
    },
    { timeout: 60_000, label: `run ${id}` },
  );
const suggestionStatus = (id, statuses) =>
  waitFor(
    async () => {
      const s = (await as('managerA').get(`/api/v1/ai/suggestions/${id}`)).body.suggestion;
      return statuses.includes(s.status) ? s : null;
    },
    { timeout: 60_000, label: `suggestion ${id}` },
  );

beforeAll(async () => {
  await connectTestDb();
  await jobs.start(mongoose.connection.db);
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
  // Filler → QC → packer; the packer (40/min) is the slowest.
  const line = await as('managerA').post('/api/v1/lines', { name: 'AI line' });
  const machines = ['filler', 'qcInspection', 'packer'].map((type, i) => ({
    id: oid(),
    ...defaultMachine(type, { code: `M0${i + 1}` }),
  }));
  const nodes = machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 }));
  const edges = nodes.slice(1).map((n, i) => ({ id: oid(), from: nodes[i].id, to: n.id }));
  const saved = await request(app)
    .put(`/api/v1/lines/${line.body.line.id}`)
    .set(bearer(tokens.managerA))
    .send({
      version: 1,
      name: 'AI line',
      description: '',
      layout: { nodes, edges },
      buffers: [],
      machines,
    });
  expect(saved.status).toBe(200);
  scenario = (
    await as('managerA').post('/api/v1/scenarios', { lineId: saved.body.line.id, name: 'Base' })
  ).body.scenario;
  const queued = await as('managerA').post('/api/v1/simulations', {
    scenarioId: scenario.id,
    seed: 7,
    replications: 5,
    shiftMinutes: 120,
  });
  run = await settled(queued.body.simulation.id);
});
afterAll(async () => {
  await jobs.stop();
  await disconnectTestDb();
});
afterEach(() => {
  fixes = null;
});

describe('AI chat', () => {
  test('streams an answer grounded in the run and keeps the conversation', async () => {
    const empty = await as('qcA').get(`/api/v1/ai/chat?runId=${run.id}`);
    expect(empty.status).toBe(200);
    expect(aiConversationSchema.parse(empty.body)).toMatchObject({
      messages: [],
      ai: { provider: 'mock' },
    });

    const { res, events } = await ask('qcA', { runId: run.id, message: 'What limits throughput?' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(events[0]).toMatchObject({ event: 'meta', data: { runId: run.id } });
    const deltas = events.filter((e) => e.event === 'delta');
    expect(deltas.length).toBeGreaterThan(3);
    const done = events.at(-1);
    expect(done.event).toBe('done');
    const answer = deltas
      .map((d) => d.data.text)
      .join('')
      .trim();
    expect(done.data.message.content).toBe(answer);
    // Grounded: the run's throughput and its primary bottleneck.
    expect(answer).toContain(`${Math.round(run.kpis.throughputPerHour)} units/h`);
    const primary = run.config.stations.find((s) => s.id === run.bottleneckId);
    expect(answer).toContain(primary.code);

    const conv = await as('qcA').get(`/api/v1/ai/chat?runId=${run.id}`);
    expect(conv.body.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    // Conversations are per user.
    expect((await as('managerA').get(`/api/v1/ai/chat?runId=${run.id}`)).body.messages).toEqual([]);

    expect((await as('qcA').delete(`/api/v1/ai/chat?runId=${run.id}`)).status).toBe(204);
    expect((await as('qcA').get(`/api/v1/ai/chat?runId=${run.id}`)).body.messages).toEqual([]);
  });

  test('validation, plant scope, unfinished runs and provider errors', async () => {
    expect((await as('qcA').post('/api/v1/ai/chat', { runId: run.id, message: ' ' })).status).toBe(
      400,
    );
    expect((await as('managerB').get(`/api/v1/ai/chat?runId=${run.id}`)).status).toBe(404);
    expect(
      (await as('managerB').post('/api/v1/ai/chat', { runId: run.id, message: 'hi' })).status,
    ).toBe(404);
    const queued = await as('managerA').post('/api/v1/simulations', {
      scenarioId: scenario.id,
      replications: 50,
      shiftMinutes: 1440,
    });
    const r = await as('managerA').post('/api/v1/ai/chat', {
      runId: queued.body.simulation.id,
      message: 'hi',
    });
    expect(r.status).toBe(409);
    await as('managerA').delete(`/api/v1/simulations/${queued.body.simulation.id}`);

    // A provider failure mid-stream arrives as an error event; nothing is saved.
    const chat = ai.chat;
    ai.chat = async function* failing() {
      yield 'Partial ';
      throw Object.assign(new Error('The AI service returned 503'), {
        status: 502,
        code: 'AI_UNAVAILABLE',
      });
    };
    try {
      const { events } = await ask('operatorA', { runId: run.id, message: 'why?' });
      expect(events.at(-1)).toEqual({
        event: 'error',
        data: { code: 'AI_UNAVAILABLE', message: 'The AI service returned 503' },
      });
    } finally {
      ai.chat = chat;
    }
    expect((await as('operatorA').get(`/api/v1/ai/chat?runId=${run.id}`)).body.messages).toEqual(
      [],
    );
  });
});

describe('AI suggestions', () => {
  test('proposed fixes address the cause, carry no gain, and need runSimulations', async () => {
    expect((await as('qcA').post('/api/v1/ai/suggestions', { runId: run.id })).status).toBe(403);
    const res = await as('operatorA').post('/api/v1/ai/suggestions', { runId: run.id });
    expect(res.status).toBe(201);
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const s of res.body.data) {
      aiSuggestionSchema.parse(s);
      expect(s).toMatchObject({
        status: 'proposed',
        gain: null,
        verifyRunId: null,
        provider: 'mock',
      });
      for (const c of s.changes) expect(fieldsForCause(s.cause)).toContain(c.field);
    }
    const list = await as('qcA').get(`/api/v1/ai/suggestions?runId=${run.id}`);
    expect(list.body.data).toHaveLength(res.body.data.length);
    expect((await as('managerB').get(`/api/v1/ai/suggestions?runId=${run.id}`)).body.data).toEqual(
      [],
    );
  });

  test('fixes that do not fit the cause, go the wrong way or go too far are dropped', async () => {
    fixes = ({ target }) => ({
      suggestions: [
        {
          title: 'Wrong field',
          rationale: 'Changes something that does not address the cause',
          changes: [
            {
              machineCode: target.machine.code,
              field: target.cause === 'process' ? 'mtbfMin' : 'speed',
              to: 999,
            },
          ],
        },
        {
          title: 'Smaller buffer',
          rationale: 'Goes the wrong way',
          changes: [{ machineCode: 'M01', field: 'bufferCapacity', to: 1 }],
        },
        {
          title: 'Huge buffer',
          rationale: 'Far beyond realistic',
          changes: [{ machineCode: 'M01', field: 'bufferCapacity', to: 99_999 }],
        },
        {
          title: 'Ghost',
          rationale: 'Unknown machine',
          changes: [{ machineCode: 'M99', field: 'bufferCapacity', to: 5 }],
        },
      ].slice(0, 3),
    });
    const res = await as('managerA').post('/api/v1/ai/suggestions', { runId: run.id });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual([]);
    expect(res.body.dropped.map((d) => d.title)).toEqual([
      'Wrong field',
      'Smaller buffer',
      'Huge buffer',
    ]);

    fixes = () => ({ nonsense: true });
    expect((await as('managerA').post('/api/v1/ai/suggestions', { runId: run.id })).status).toBe(
      502,
    );
  });

  test('verify: a real gain is verified with its interval; no gain is rejected and kept', async () => {
    fixes = ({ target, context }) => {
      const strong = {
        process: (m) => [{ machineCode: m.code, field: 'speed', to: m.speedPerMin * 1.5 }],
        breakdown: (m) => [
          { machineCode: m.code, field: 'mtbfMin', to: m.mtbfMin * 3 },
          { machineCode: m.code, field: 'mttrMin', to: m.mttrMin * 0.25 },
        ],
        rework: () =>
          context.stations
            .filter((s) => s.rejectRate > 0)
            .map((s) => ({ machineCode: s.code, field: 'rejectRate', to: 0 })),
        changeover: (m) => [{ machineCode: m.code, field: 'changeoverCrossMin', to: 0 }],
      };
      return {
        suggestions: [
          {
            title: 'Strong fix',
            rationale: 'Removes the cause',
            changes: strong[target.cause](target.machine),
          },
          // The first machine's input buffer never fills (saturated supply): no effect at all.
          {
            title: 'Buffer before M01',
            rationale: 'No effect expected',
            changes: [{ machineCode: 'M01', field: 'bufferCapacity', to: 6 }],
          },
        ],
      };
    };
    const res = await as('managerA').post('/api/v1/ai/suggestions', { runId: run.id });
    const [strong, none] = res.body.data;
    expect(strong.title).toBe('Strong fix');

    const v = await as('operatorA').post(`/api/v1/ai/suggestions/${strong.id}/verify`);
    expect(v.status).toBe(202);
    expect(v.body.suggestion).toMatchObject({ status: 'verifying', gain: null });
    // Verifying twice is a conflict.
    expect((await as('operatorA').post(`/api/v1/ai/suggestions/${strong.id}/verify`)).status).toBe(
      409,
    );
    await as('operatorA').post(`/api/v1/ai/suggestions/${none.id}/verify`);

    const verified = await suggestionStatus(strong.id, ['verified', 'rejected']);
    expect(verified.status).toBe('verified');
    expect(verified.gain).toMatchObject({ kpi: 'throughputPerHour', n: 5 });
    expect(verified.gain.lo).toBeGreaterThan(0);
    expect(verified.gain.delta).toBeGreaterThan(0);
    expect(verified.kpis.find((k) => k.key === 'throughputPerHour').before).toBeCloseTo(
      run.kpis.throughputPerHour,
    );
    // The re-simulation used the same seed, replications and shift with the fixed config.
    const vr = await getRun(verified.verifyRunId);
    expect(vr).toMatchObject({
      purpose: 'verification',
      suggestionId: strong.id,
      seed: 7,
      replications: 5,
    });

    const rejected = await suggestionStatus(none.id, ['verified', 'rejected']);
    expect(rejected).toMatchObject({ status: 'rejected' });
    expect(rejected.reason).toMatch(/no proven throughput gain/);
    expect(rejected.gain.delta).toBeCloseTo(0, 6);

    // Verification runs are not scenario runs: not in the default list nor the latest analysis.
    const runs = await as('managerA').get('/api/v1/simulations');
    expect(runs.body.data.map((r) => r.id)).not.toContain(verified.verifyRunId);
    const vruns = await as('managerA').get('/api/v1/simulations?purpose=verification');
    expect(vruns.body.data.map((r) => r.id)).toContain(verified.verifyRunId);
    const latest = await as('managerA').get('/api/v1/analysis/latest');
    expect(latest.body.run.id).toBe(run.id);

    // Apply needs approveChanges, a verified fix, and happens once.
    expect((await as('operatorA').post(`/api/v1/ai/suggestions/${strong.id}/apply`)).status).toBe(
      403,
    );
    expect((await as('managerA').post(`/api/v1/ai/suggestions/${none.id}/apply`)).status).toBe(409);
    const applied = await as('managerA').post(`/api/v1/ai/suggestions/${strong.id}/apply`);
    expect(applied.status).toBe(200);
    expect(applied.body.suggestion).toMatchObject({ status: 'applied' });
    const child = applied.body.scenario;
    expect(child).toMatchObject({
      parentId: scenario.id,
      name: `Base + ${strong.target.code} fix`,
    });
    for (const c of strong.changes) {
      const st = child.config.stations.find((s) => s.id === c.machineId);
      const value = c.field === 'changeoverCrossMin' ? st.changeover.crossTypeMin : st[c.field];
      expect(value).toBe(c.to);
    }
    expect(child.history[0].changes.length).toBe(strong.changes.length);
    expect((await as('managerA').post(`/api/v1/ai/suggestions/${strong.id}/apply`)).status).toBe(
      409,
    );
    const audit = await AuditLog.find({ entityId: strong.id }).lean();
    expect(audit.map((a) => a.action)).toEqual(['aiSuggestion.apply']);
    expect(await AuditLog.countDocuments({ action: 'scenario.create', entityId: child.id })).toBe(
      1,
    );
  });
});

describe('paired gain', () => {
  const runOf = (values) => ({
    kpis: { throughputPerHour: values.reduce((a, b) => a + b, 0) / values.length },
    perReplication: values.map((v) => ({ kpis: { throughputPerHour: v } })),
  });
  test('uses paired differences and proves only intervals above zero', () => {
    const g = pairedGain(runOf([100, 110, 90]), runOf([105, 115, 95]));
    expect(g).toMatchObject({ delta: 5, lo: 5, hi: 5, n: 3 });
    expect(g.relative).toBeCloseTo(0.05);
    expect(isProven(g)).toBe(true);
    expect(isProven(pairedGain(runOf([100, 110, 90]), runOf([101, 108, 92])))).toBe(false);
    expect(isProven(pairedGain(runOf([100]), runOf([101])))).toBe(true);
    // Significant but negligible (0.1%): not a verified win.
    expect(isProven(pairedGain(runOf([1000, 1010, 990]), runOf([1001, 1011, 991])))).toBe(false);
  });
});

describe('adapters and config', () => {
  const sse = (chunks) =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
          c.close();
        },
      }),
      { status: 200 },
    );

  test('Gemini: streamed chat, JSON fixes and errors', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      if (url.includes('streamGenerateContent')) {
        return sse([
          'data: {"candidates":[{"content":{"parts":[{"text":"M03 "}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"limits"}]}}]}\r\n\r\n',
        ]);
      }
      if (url.includes('fail'))
        return new Response('{"error":{"message":"quota"}}', { status: 429 });
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"suggestions":[]}' }] } }] }),
      );
    };
    const g = createGeminiAdapter({ apiKey: 'k', model: 'gemini-test', fetchImpl });
    const out = [];
    for await (const t of g.chat({
      system: 'SYS',
      messages: [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' },
      ],
    })) {
      out.push(t);
    }
    expect(out).toEqual(['M03 ', 'limits']);
    expect(calls[0].url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:streamGenerateContent?alt=sse',
    );
    expect(calls[0].init.headers['x-goog-api-key']).toBe('k');
    expect(calls[0].body.systemInstruction.parts[0].text).toBe('SYS');
    expect(calls[0].body.contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(await g.proposeFixes({ system: 's', prompt: 'p' })).toEqual({ suggestions: [] });
    expect(calls[1].body.generationConfig.responseMimeType).toBe('application/json');

    const bad = createGeminiAdapter({ apiKey: 'k', model: 'fail', fetchImpl });
    await expect(bad.proposeFixes({ system: 's', prompt: 'p' })).rejects.toMatchObject({
      status: 502,
      code: 'AI_UNAVAILABLE',
      message: 'The AI service returned 429: quota',
    });
  });

  test('provider defaults to Gemini with a key, mock without; health reports it', async () => {
    expect(loadConfig(TEST_ENV).AI_PROVIDER).toBe('mock');
    expect(loadConfig({ ...TEST_ENV, GEMINI_API_KEY: 'x' }).AI_PROVIDER).toBe('gemini');
    expect(() => loadConfig({ ...TEST_ENV, AI_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
    const health = await request(app).get('/api/v1/health');
    expect(health.body.ai).toEqual({ provider: 'mock', model: 'test' });
  });
});

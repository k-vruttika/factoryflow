import { describe, expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLANT_ID, makeUser, mockApi, renderApp } from '../test/utils.jsx';

const id = (n) => n.toString(16).padStart(24, '0');
const RUN = id(700);
const M1 = id(1);
const M3 = id(3);
const manager = makeUser('plantManager');
const operator = makeUser('operator');
const qc = makeUser('qcInspector');

const run = {
  id: RUN,
  plantId: PLANT_ID,
  lineId: id(500),
  scenarioId: id(600),
  scenarioName: 'Line A baseline',
  seed: 42,
  replications: 10,
  shiftMinutes: 480,
  status: 'succeeded',
  kpis: { throughputPerHour: 2400 },
  ci: { throughputPerHour: { mean: 2400, halfWidth: 35 } },
  createdAt: '2026-11-29T10:00:00.000Z',
};
const analysis = {
  run,
  stations: [
    { id: M1, code: 'M01', name: 'Filler' },
    { id: M3, code: 'M03', name: 'Packer' },
  ],
  bottleneck: { primaryId: M3, shiftCount: 4 },
  shifts: [
    {
      id: id(800),
      t: 3600,
      cause: 'breakdown',
      to: { id: M1, code: 'M01', name: 'Filler' },
      from: { id: M3, code: 'M03' },
    },
  ],
};
const change = { machineId: M1, machineCode: 'M01', machineName: 'Filler' };
const suggestion = (over = {}) => ({
  id: id(900),
  runId: RUN,
  cause: 'breakdown',
  target: { id: M1, code: 'M01', name: 'Filler' },
  title: 'Preventive maintenance on M01',
  rationale: 'Breakdowns at M01 moved the bottleneck.',
  changes: [{ ...change, field: 'mtbfMin', from: 600, to: 1200 }],
  provider: 'mock',
  status: 'proposed',
  verifyRunId: null,
  gain: null,
  reason: null,
  appliedScenarioId: null,
  ...over,
});
const verified = suggestion({
  id: id(901),
  title: 'Speed up M03',
  status: 'verified',
  verifyRunId: id(701),
  gain: {
    kpi: 'throughputPerHour',
    baseline: 2400,
    after: 2520,
    delta: 120,
    lo: 95,
    hi: 145,
    relative: 0.05,
    n: 10,
  },
});
const rejected = suggestion({
  id: id(902),
  title: 'Buffer before M01',
  status: 'rejected',
  changes: [{ ...change, field: 'bufferCapacity', from: 2, to: 6 }],
  reason: 'Re-simulation showed no proven throughput gain.',
  gain: {
    kpi: 'throughputPerHour',
    baseline: 2400,
    after: 2400,
    delta: 0,
    lo: 0,
    hi: 0,
    relative: 0,
    n: 10,
  },
});

const sse = (events) =>
  new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });

const base = (over = {}) => ({
  'GET /simulations': { data: [run], nextCursor: null },
  'GET /analysis/runs/:id': analysis,
  'GET /ai/chat': { runId: RUN, messages: [], ai: { provider: 'mock', model: 'offline' } },
  'GET /ai/suggestions': { data: [suggestion(), verified, rejected], nextCursor: null },
  ...over,
});

describe('AI analysis', () => {
  test('verified, waiting and rejected fixes; gains only after re-simulation', async () => {
    mockApi(base(), { user: manager });
    renderApp('/ai-analysis');
    const ver = await screen.findByRole('region', { name: 'Verified' }, { timeout: 10_000 });
    const card = within(ver).getByRole('article', { name: 'Speed up M03' });
    expect(within(card).getByText('+120 units/h (+5.0%)')).toBeInTheDocument();
    expect(
      within(card).getByText(/95% CI \+95 to \+145 · 10 paired replications/),
    ).toBeInTheDocument();
    const waiting = screen.getByRole('region', { name: 'Waiting for verification' });
    expect(
      within(waiting).getByText('Gain unknown until re-simulation proves it.'),
    ).toBeInTheDocument();
    expect(within(waiting).queryByText(/units\/h/)).not.toBeInTheDocument();
    expect(within(waiting).getByText('600 min')).toBeInTheDocument();
    const rej = screen.getByRole('region', { name: 'Rejected: no proven gain' });
    expect(within(rej).getByText(/no proven throughput gain/)).toBeInTheDocument();
    // The run summary.
    expect(screen.getByText('M03')).toBeInTheDocument();
    expect(screen.getByText('2,400')).toBeInTheDocument();
  }, 20_000);

  test('suggest, verify and apply call the API; roles decide the buttons', async () => {
    const api = mockApi(
      base({
        'POST /ai/suggestions': { data: [suggestion()], dropped: [] },
        'POST /ai/suggestions/:id/verify': { suggestion: suggestion({ status: 'verifying' }) },
        'POST /ai/suggestions/:id/apply': {
          suggestion: { ...verified, status: 'applied' },
          scenario: { id: id(601), name: 'Line A baseline + M03 fix' },
        },
      }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp(`/ai-analysis?run=${RUN}`);
    await screen.findByRole('region', { name: 'Verified' });
    await user.selectOptions(screen.getByLabelText('Fix for'), id(800));
    await user.click(screen.getByRole('button', { name: 'Suggest fixes' }));
    await waitFor(() => expect(api.calls('POST /ai/suggestions')).toHaveLength(1));
    expect(api.calls('POST /ai/suggestions')[0].body).toEqual({ runId: RUN, shiftId: id(800) });

    await user.click(screen.getByRole('button', { name: 'Verify by re-simulation' }));
    await waitFor(() => expect(api.calls('POST /ai/suggestions/:id/verify')).toHaveLength(1));
    expect(api.calls('POST /ai/suggestions/:id/verify')[0].path).toBe(
      `/ai/suggestions/${id(900)}/verify`,
    );

    await user.click(screen.getByRole('button', { name: 'Apply as new scenario' }));
    expect(
      await screen.findByText('Scenario Line A baseline + M03 fix created'),
    ).toBeInTheDocument();
  });

  test('operators verify but cannot apply; QC inspectors only read', async () => {
    mockApi(base(), { user: operator });
    const { unmount } = renderApp('/ai-analysis');
    await screen.findByRole('region', { name: 'Verified' }, { timeout: 10_000 });
    expect(screen.getByRole('button', { name: 'Verify by re-simulation' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply as new scenario' })).not.toBeInTheDocument();
    unmount();
    mockApi(base(), { user: qc });
    renderApp('/ai-analysis');
    await screen.findByRole('region', { name: 'Verified' });
    expect(screen.queryByRole('button', { name: 'Suggest fixes' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Verify by re-simulation' }),
    ).not.toBeInTheDocument();
  });

  test('the chat streams the answer into the conversation', async () => {
    const api = mockApi(
      base({
        'POST /ai/chat': ({ body }) =>
          sse([
            ['meta', { runId: RUN }],
            ['delta', { text: 'M03 Packer ' }],
            ['delta', { text: 'limits the line.' }],
            [
              'done',
              {
                user: { id: 'u1', role: 'user', content: body.message, at: run.createdAt },
                message: {
                  id: 'a1',
                  role: 'assistant',
                  content: 'M03 Packer limits the line.',
                  provider: 'mock',
                  at: run.createdAt,
                },
              },
            ],
          ]),
      }),
      { user: qc },
    );
    const user = userEvent.setup();
    renderApp('/ai-analysis');
    expect(
      await screen.findByText('Ask anything about this run', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your question'), 'What limits throughput?{Enter}');
    const log = screen.getByRole('log', { name: 'Conversation' });
    expect(await within(log).findByText('M03 Packer limits the line.')).toBeInTheDocument();
    expect(within(log).getByText('What limits throughput?')).toBeInTheDocument();
    expect(api.calls('POST /ai/chat')[0].body).toEqual({
      runId: RUN,
      message: 'What limits throughput?',
    });
    expect(screen.getByLabelText('Your question')).toHaveValue('');
  });

  test('a provider error keeps the question and says why', async () => {
    mockApi(
      base({
        'POST /ai/chat': () =>
          sse([
            ['meta', { runId: RUN }],
            ['error', { code: 'AI_UNAVAILABLE', message: 'The AI service returned 503' }],
          ]),
      }),
      { user: qc },
    );
    const user = userEvent.setup();
    renderApp('/ai-analysis');
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'Why did the bottleneck shift?' },
        { timeout: 10_000 },
      ),
    );
    expect(await screen.findByText('The AI service returned 503')).toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toHaveValue('Why did the bottleneck shift?');
  });

  test('no finished runs: a way to Simulation Runs', async () => {
    mockApi(base({ 'GET /simulations': { data: [], nextCursor: null } }), { user: manager });
    renderApp('/ai-analysis');
    expect(
      await screen.findByText('No finished runs yet', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Simulation Runs' })).toHaveAttribute(
      'href',
      '/simulation-runs',
    );
  });
});

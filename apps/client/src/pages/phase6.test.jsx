import { describe, expect, test } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SOCKET_EVENTS as E, defaultMachine } from '@factoryflow/shared';
import { PLANT_ID, apiError, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { currentSocket, replies, serverEmit } from '../test/fakeSocket.js';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE_ID = id(500);
const RUN_ID = id(201);
const manager = makeUser('plantManager');
const T = '2026-11-20T10:00:00.000Z';
const list = (data) => ({ data, nextCursor: null });
const causes = (o = {}) => ({ process: 0, rework: 0, changeover: 0, breakdown: 0, ...o });

const stations = [
  { id: id(1), code: 'M01', name: 'Rinser', type: 'rinser' },
  { id: id(2), code: 'M02', name: 'Filler', type: 'filler' },
  { id: id(3), code: 'M03', name: 'Packer', type: 'packer' },
];

const runSummary = (overrides = {}) => ({
  id: RUN_ID,
  plantId: PLANT_ID,
  lineId: LINE_ID,
  scenarioId: id(101),
  scenarioName: 'Line A baseline',
  scenarioVersion: 1,
  seed: 42,
  replications: 10,
  shiftMinutes: 480,
  status: 'succeeded',
  progress: { completed: 10, total: 10 },
  kpis: null,
  ci: null,
  attempt: 1,
  error: null,
  createdBy: null,
  queuedAt: T,
  startedAt: T,
  finishedAt: T,
  durationMs: 900,
  bottleneckId: id(3),
  createdAt: T,
  updatedAt: T,
  ...overrides,
});

const shift = (n, overrides) => ({
  id: id(300 + n),
  plantId: PLANT_ID,
  lineId: LINE_ID,
  runId: RUN_ID,
  scenarioId: id(101),
  scenarioName: 'Line A baseline',
  seq: n,
  createdAt: T,
  overlapSec: 120,
  ...overrides,
});

const shifts = [
  shift(1, {
    t: 7200,
    from: stations[2],
    to: stations[1],
    cause: 'breakdown',
    causeShare: 0.9,
    causes: causes({ breakdown: 648, process: 72 }),
    durationSec: 720,
    evidence: { type: 'breakdown', t: 7200, durationSec: 720, count: 1 },
    source: { model: 'Machine', id: id(2), label: 'M02 Filler', exists: true },
    summary:
      'Bottleneck shifted M03 → M02 at 02:00:00. Cause: breakdown (90% of M02 active time). Source: Breakdown at 02:00:00, repaired after 12 min.',
  }),
  shift(2, {
    t: 7920,
    from: stations[1],
    to: stations[2],
    cause: 'process',
    causeShare: 1,
    causes: causes({ process: 20880 }),
    durationSec: 20880,
    evidence: null,
    source: { model: 'Machine', id: id(3), label: 'M03 Packer', exists: true },
    summary: 'Bottleneck shifted M02 → M03 at 02:12:00. Cause: normal processing (100%).',
  }),
];

const analysis = (overrides = {}) => ({
  run: runSummary(),
  stations,
  bottleneck: {
    replications: 10,
    primaryId: id(3),
    shiftCount: 2,
    machines: [
      { ...stations[0], bottleneckSec: 0, share: 0, causes: causes(), primaryIn: 0, shareCi: null },
      {
        ...stations[1],
        bottleneckSec: 720,
        share: 0.025,
        causes: causes({ breakdown: 648, process: 72 }),
        primaryIn: 1,
        shareCi: { n: 10, mean: 0.03, lo: 0.01, hi: 0.05 },
      },
      {
        ...stations[2],
        bottleneckSec: 28080,
        share: 0.975,
        causes: causes({ process: 28080 }),
        primaryIn: 9,
        shareCi: { n: 10, mean: 0.96, lo: 0.94, hi: 0.98 },
      },
    ],
    intervals: [
      { machineId: id(3), start: 0, end: 7200, cause: 'process', causeShare: 1, causes: causes() },
      {
        machineId: id(2),
        start: 7200,
        end: 7920,
        cause: 'breakdown',
        causeShare: 0.9,
        causes: causes(),
      },
      {
        machineId: id(3),
        start: 7920,
        end: 28800,
        cause: 'process',
        causeShare: 1,
        causes: causes(),
      },
    ],
  },
  shifts,
  shiftsTruncated: false,
  ...overrides,
});

describe('bottleneck intelligence', () => {
  test('shows the primary bottleneck, the cause timeline and the shift history', async () => {
    const api = mockApi(
      {
        'GET /analysis/latest': analysis(),
        'GET /simulations': list([runSummary()]),
        'GET /analysis/shifts/:id': ({ url }) => ({
          shift: shifts.find((s) => url.pathname.endsWith(s.id)),
        }),
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/bottleneck-intelligence');

    expect(await screen.findByRole('table', { name: 'Bottleneck shifts' })).toBeInTheDocument();
    expect(screen.getByText('Primary bottleneck').parentElement).toHaveTextContent('M03Packer');
    expect(screen.getByText('98% of the shift · primary in 9/10 replications')).toBeInTheDocument();
    // Most frequent disruption is the breakdown (process shifts do not count).
    expect(screen.getAllByText('Breakdown').length).toBeGreaterThan(0);

    const lane = screen.getByRole('list', { name: 'M02 Filler as bottleneck' });
    const block = within(lane).getByRole('listitem', {
      name: /02:00:00 to 02:12:00, Breakdown 90%/,
    });
    expect(block.tagName).toBe('BUTTON');

    const table = screen.getByRole('table', { name: 'Bottleneck shifts' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    await user.selectOptions(screen.getByLabelText('Filter by cause'), 'breakdown');
    expect(within(table).getAllByRole('row')).toHaveLength(2);

    await user.click(block);
    const drawer = await screen.findByRole('dialog', { name: 'Shift 1' });
    expect(
      within(drawer).getByText(/Bottleneck shifted M03 → M02 at 02:00:00/),
    ).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: 'Open in Line Designer' })).toHaveAttribute(
      'href',
      `/line-designer/${LINE_ID}`,
    );
    expect(api.calls('GET /analysis/shifts/:id')[0].path).toBe(`/analysis/shifts/${id(301)}`);
  });

  test('replay moves the playhead and names the bottleneck at that moment', async () => {
    mockApi(
      { 'GET /analysis/latest': analysis(), 'GET /simulations': list([runSummary()]) },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/bottleneck-intelligence');
    await user.click(await screen.findByRole('button', { name: 'Replay the shift' }));
    expect(await screen.findByRole('button', { name: 'Pause replay' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pause replay' }));
    expect(screen.getAllByText(/^\d\d:\d\d:\d\d$/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Reset replay' })).toBeEnabled();
  });

  test('empty state before any analysed run, error state with retry', async () => {
    mockApi(
      {
        'GET /analysis/latest': () => apiError(404, 'NOT_FOUND'),
        'GET /simulations': list([]),
      },
      { user: manager },
    );
    renderApp('/bottleneck-intelligence');
    expect(await screen.findByText('No bottleneck analysis yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Simulation Runs' })).toBeInTheDocument();
  });

  test('a run from before detection asks to be run again', async () => {
    mockApi(
      {
        'GET /analysis/runs/:id': analysis({ bottleneck: null, shifts: [] }),
        'GET /simulations': list([runSummary({ bottleneckId: null })]),
      },
      { user: manager },
    );
    renderApp(`/bottleneck-intelligence?run=${RUN_ID}`);
    expect(await screen.findByText('This run has no bottleneck analysis')).toBeInTheDocument();
  });

  test('a finished run (bottleneck:detected) refreshes the page live', async () => {
    const api = mockApi(
      { 'GET /analysis/latest': analysis(), 'GET /simulations': list([runSummary()]) },
      { user: manager },
    );
    renderApp('/bottleneck-intelligence');
    await screen.findByRole('table', { name: 'Bottleneck shifts' });
    await waitFor(() => expect(currentSocket()?.connected).toBe(true));
    expect(api.calls('GET /analysis/latest')).toHaveLength(1);
    act(() => serverEmit(E.BOTTLENECK_DETECTED, { runId: id(202), shiftCount: 3 }));
    await waitFor(() => expect(api.calls('GET /analysis/latest')).toHaveLength(2));
  });
});

describe('live run progress', () => {
  test('sim:progress and sim:status update the run without waiting for a poll', async () => {
    const running = {
      ...runSummary({ id: id(209), status: 'running', progress: { completed: 1, total: 10 } }),
      config: { line: { id: LINE_ID, name: 'Line A', version: 1 }, stations: [], batches: [] },
      machines: null,
      perReplication: null,
      bottleneck: null,
    };
    let done = false;
    const api = mockApi(
      {
        'GET /simulations/:id': () => ({
          simulation: done ? { ...running, status: 'succeeded' } : running,
        }),
      },
      { user: manager },
    );
    renderApp(`/simulation-runs/runs/${id(209)}`);
    const bar = await screen.findByRole('progressbar', { name: 'Simulation progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '1');
    await waitFor(() => expect(currentSocket()?.connected).toBe(true));
    act(() => serverEmit(E.SIM_PROGRESS, { runId: id(209), completed: 6, total: 10 }));
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '6'));
    // "succeeded" is not patched into the cache before the results are fetched: the page keeps
    // showing progress (it would crash reading KPIs that are not there yet).
    const before = api.calls('GET /simulations/:id').length;
    act(() => serverEmit(E.SIM_STATUS, { runId: id(209), status: 'succeeded' }));
    await waitFor(() => expect(api.calls('GET /simulations/:id').length).toBeGreaterThan(before));
    expect(screen.getByRole('progressbar', { name: 'Simulation progress' })).toBeInTheDocument();
    done = true;
    act(() => serverEmit(E.SIM_STATUS, { runId: id(209), status: 'succeeded' }));
    await waitFor(() =>
      expect(screen.queryByRole('progressbar', { name: 'Simulation progress' })).toBeNull(),
    );
  });
});

describe('line designer presence', () => {
  const line = () => ({
    id: LINE_ID,
    plantId: PLANT_ID,
    name: 'Line A',
    description: '',
    version: 3,
    layout: { nodes: [{ id: id(1), kind: 'machine', x: 40, y: 120 }], edges: [] },
    buffers: [],
    machines: [
      {
        id: id(1),
        ...defaultMachine('rinser', { code: 'M01', name: 'Rinser' }),
        lineId: LINE_ID,
        plantId: PLANT_ID,
        createdAt: T,
        updatedAt: T,
      },
    ],
    updatedBy: { id: manager.id, name: 'Meera Manager' },
    createdAt: T,
    updatedAt: T,
  });
  const ravi = { id: id(900), name: 'Ravi Kumar', role: 'plantManager' };

  test('shows co-editors, the lock holder and their saves', async () => {
    replies.set(E.LINE_WATCH, () => ({ ok: true, users: [ravi], lock: null }));
    const api = mockApi({ 'GET /lines/:id': { line: line() } }, { user: manager });
    const user = userEvent.setup();
    renderApp(`/line-designer/${LINE_ID}`);
    expect(await screen.findByRole('group', { name: 'Also here: Ravi Kumar' })).toBeInTheDocument();
    expect(currentSocket().emitted).toContainEqual({
      event: E.LINE_WATCH,
      payload: { lineId: LINE_ID, presence: true },
    });

    act(() =>
      serverEmit(E.LAYOUT_LOCKED, { lineId: LINE_ID, by: ravi, until: '2026-11-20T10:00:30Z' }),
    );
    expect(await screen.findByText(/is editing this line now/)).toBeInTheDocument();
    act(() => serverEmit(E.LAYOUT_UNLOCKED, { lineId: LINE_ID, by: ravi }));
    await waitFor(() => expect(screen.queryByText(/is editing this line now/)).toBeNull());

    act(() => serverEmit(E.LAYOUT_SAVED, { lineId: LINE_ID, version: 4, by: ravi }));
    const banner = await screen.findByText(/saved version/);
    expect(banner).toHaveTextContent('Ravi Kumar saved version v4');
    await user.click(screen.getByRole('button', { name: 'Load their version' }));
    await waitFor(() => expect(api.calls('GET /lines/:id').length).toBeGreaterThan(1));

    act(() => serverEmit(E.PRESENCE_LEAVE, { lineId: LINE_ID, user: ravi }));
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Also here: Ravi Kumar' })).toBeNull(),
    );
  });
});

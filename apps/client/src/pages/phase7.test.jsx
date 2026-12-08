import { describe, expect, test } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SOCKET_EVENTS as E, defaultMachine } from '@factoryflow/shared';
import { PLANT_ID, apiError, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { currentSocket, serverEmit } from '../test/fakeSocket.js';
import { frameAt, recentEvents, sceneLayout } from '../features/twin/frames.js';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE_ID = id(500);
const RUN_ID = id(201);
const manager = makeUser('plantManager');
const T = '2026-11-20T10:00:00.000Z';
const list = (data) => ({ data, nextCursor: null });
const causes = (o = {}) => ({ process: 0, rework: 0, changeover: 0, breakdown: 0, ...o });
const ci = (mean, hw = mean * 0.02) => ({
  n: 10,
  mean,
  sd: hw,
  halfWidth: hw,
  lo: mean - hw,
  hi: mean + hw,
});

const codes = [
  ['M01', 'Rinser', 'rinser'],
  ['M02', 'Filler', 'filler'],
  ['M03', 'Packer', 'packer'],
];
const machines = codes.map(([code, name, type], i) => ({
  id: id(i + 1),
  ...defaultMachine(type, { code, name }),
  lineId: LINE_ID,
  plantId: PLANT_ID,
  createdAt: T,
  updatedAt: T,
}));
const stations = machines.map((m) => ({ id: m.id, code: m.code, name: m.name, type: m.type }));

const line = {
  id: LINE_ID,
  plantId: PLANT_ID,
  name: 'Line A',
  description: '',
  version: 3,
  layout: {
    nodes: machines.map((m, i) => ({ id: m.id, kind: 'machine', x: 40 + i * 200, y: 120 })),
    edges: [
      { id: id(100), from: id(1), to: id(2) },
      { id: id(101), from: id(2), to: id(3) },
    ],
  },
  buffers: [],
  machines,
  updatedBy: null,
  createdAt: T,
  updatedAt: T,
};
const lineSummary = {
  id: LINE_ID,
  plantId: PLANT_ID,
  name: 'Line A',
  description: '',
  version: 3,
  machineCount: 3,
  machines: stations,
  updatedBy: null,
  createdAt: T,
  updatedAt: T,
};

const machineResult = (i, share) => ({
  ...stations[i],
  utilisation: ci(0.7),
  output: ci(14000),
  rejects: ci(i === 1 ? 300 : 0),
  avgQueue: ci(1),
  breakdowns: ci(2),
  changeovers: ci(0),
  stateShare: share,
});
const run = {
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
  kpis: { throughputPerHour: 1800, output: 14400, scrapped: 160, rejects: 300 },
  ci: {
    throughputPerHour: ci(1800, 36),
    output: ci(14400),
    utilisation: ci(0.7),
    wip: ci(20),
    avgQueue: ci(1),
    rejects: ci(300),
    scrapped: ci(160),
    reworked: ci(140),
  },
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
  config: {
    line: { id: LINE_ID, name: 'Line A', version: 3 },
    stations: machines.map((m, i) => ({ ...m, speed: [60, 50, 40][i] })),
    batches: [],
    rework: [],
    warmupMin: 0,
  },
  machines: [
    machineResult(0, {
      process: 0.5,
      rework: 0,
      changeover: 0,
      breakdown: 0,
      blocked: 0.5,
      starved: 0,
    }),
    machineResult(1, {
      process: 0.6,
      rework: 0,
      changeover: 0,
      breakdown: 0.1,
      blocked: 0.3,
      starved: 0,
    }),
    machineResult(2, {
      process: 0.9,
      rework: 0,
      changeover: 0,
      breakdown: 0.05,
      blocked: 0,
      starved: 0.05,
    }),
  ],
  perReplication: [],
  bottleneck: null,
};

const frames = (pattern) => Array.from({ length: 480 }, (_, k) => pattern(k));
const playback = {
  runId: RUN_ID,
  lineId: LINE_ID,
  status: 'succeeded',
  shiftSec: 28800,
  bucketSec: 60,
  machines: [
    {
      id: id(1),
      states: frames(() => 'process'),
      queues: frames(() => 0),
      output: frames(() => 31),
    },
    {
      id: id(2),
      states: frames((k) => (k >= 120 && k < 132 ? 'breakdown' : 'process')),
      queues: frames(() => 2),
      output: frames((k) => (k >= 120 && k < 132 ? 0 : 30)),
    },
    {
      id: id(3),
      states: frames(() => 'process'),
      queues: frames(() => 6),
      output: frames(() => 30),
    },
  ],
  events: [
    { t: 7200, type: 'breakdown', machineId: id(2), data: { durationSec: 720 } },
    { t: 7920, type: 'repair', machineId: id(2), data: {} },
  ],
};

const shift = {
  id: id(301),
  plantId: PLANT_ID,
  lineId: LINE_ID,
  runId: RUN_ID,
  scenarioId: id(101),
  scenarioName: 'Line A baseline',
  seq: 1,
  t: 7260,
  from: stations[2],
  to: stations[1],
  cause: 'breakdown',
  causeShare: 0.95,
  causes: causes({ breakdown: 600 }),
  durationSec: 660,
  overlapSec: 60,
  evidence: { type: 'breakdown', t: 7200, durationSec: 720 },
  source: { model: 'Machine', id: id(2), label: 'M02 Filler', exists: true },
  summary: 'Bottleneck shifted M03 → M02 at 02:01:00.',
  createdAt: T,
};
const analysis = {
  run: { ...run, config: undefined, machines: undefined },
  stations,
  bottleneck: {
    replications: 10,
    primaryId: id(3),
    shiftCount: 2,
    machines: [
      { ...stations[0], bottleneckSec: 0, share: 0, causes: causes(), primaryIn: 0, shareCi: null },
      {
        ...stations[1],
        bottleneckSec: 660,
        share: 0.023,
        causes: causes({ breakdown: 600 }),
        primaryIn: 0,
        shareCi: null,
      },
      {
        ...stations[2],
        bottleneckSec: 28140,
        share: 0.977,
        causes: causes({ process: 28140 }),
        primaryIn: 10,
        shareCi: null,
      },
    ],
    intervals: [
      { machineId: id(3), start: 0, end: 7260, cause: 'process', causeShare: 1, causes: causes() },
      {
        machineId: id(2),
        start: 7260,
        end: 7920,
        cause: 'breakdown',
        causeShare: 0.95,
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
  shifts: [shift],
  shiftsTruncated: false,
};

const handlers = (overrides = {}) => ({
  'GET /lines': list([lineSummary]),
  'GET /lines/:id': { line },
  'GET /analysis/latest': analysis,
  'GET /analysis/runs/:id/playback': playback,
  'GET /simulations/:id': { simulation: run },
  'GET /simulations': list([]),
  ...overrides,
});

describe('twin helpers', () => {
  test('layout positions are centred and frames are read at a moment', () => {
    const layout = sceneLayout(line);
    expect(layout.machines.map((m) => m.position[0])).toEqual([-2, 0, 2]);
    expect(layout.machines.every((m) => m.position[2] === 0)).toBe(true);
    expect(layout.conveyors).toHaveLength(2);

    const before = frameAt(playback, 60);
    expect(before.machines.get(id(2))).toEqual({ state: 'process', queue: 2, output: 30 });
    const during = frameAt(playback, 7300);
    expect(during.index).toBe(121);
    expect(during.machines.get(id(2)).state).toBe('breakdown');
    expect(during.produced).toBe(30 * 122);
    expect(frameAt(null, 100).machines.size).toBe(0);
    expect(frameAt(playback, 10 ** 9).index).toBe(479);

    expect(recentEvents(playback.events, 8000).map((e) => e.type)).toEqual(['repair', 'breakdown']);
    expect(recentEvents(playback.events, 7000)).toEqual([]);
  });
});

describe('command center', () => {
  test('shows the line, KPIs, the twin with machine states, insight and timeline', async () => {
    mockApi(handlers(), { user: manager });
    const user = userEvent.setup();
    renderApp('/');
    // The first test also loads the page chunk: allow it more time under a loaded machine.
    await screen.findByRole('list', { name: 'Machines' }, { timeout: 10_000 });
    expect(screen.getByRole('heading', { level: 1, name: 'Command Center' })).toBeInTheDocument();
    const tile = (label) => screen.getByText(label).parentElement;
    await waitFor(() => expect(tile('Throughput')).toHaveTextContent('1,800'));
    // OEE at M03: A = 0.95, P = 14400 / (40 × 480 × 0.95), Q = 14400 / 14560
    const oee = 0.95 * (14400 / (40 * 480 * 0.95)) * (14400 / 14560);
    expect(tile('OEE (simulated)')).toHaveTextContent(`${(oee * 100).toFixed(1)}%`);
    expect(tile('Primary bottleneck')).toHaveTextContent('M03');
    expect(tile('Reject rate')).toHaveTextContent('%');

    // No WebGL in tests: the fallback plus the machine list.
    expect(screen.getByText(/3D view is not available/)).toBeInTheDocument();
    const strip = screen.getByRole('list', { name: 'Machines' });
    expect(
      within(strip).getByRole('button', {
        name: /M03 Packer: Processing, queue 6, current bottleneck/,
      }),
    ).toBeInTheDocument();

    expect(screen.getByText(/Breakdown at M02 Filler/)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'M02 Filler as bottleneck' })).toBeInTheDocument();

    // Seek into the breakdown: the bottleneck, the machine state and the feed follow.
    fireEvent.change(screen.getByRole('slider', { name: 'Simulated time' }), {
      target: { value: '7500' },
    });
    await waitFor(() => expect(tile('Current bottleneck')).toHaveTextContent('M02'));
    expect(
      within(strip).getByRole('button', { name: /M02 Filler: Breakdown/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/M02 broke down \(12 min\)/)).toBeInTheDocument();
    expect(screen.getByText(/Bottleneck M03 →/)).toBeInTheDocument();

    // The machine inspector.
    await user.click(within(strip).getByRole('button', { name: /M02 Filler/ }));
    const inspector = screen.getByRole('region', { name: 'Machine M02 Filler' });
    expect(within(inspector).getByText('Current bottleneck')).toBeInTheDocument();
    expect(within(inspector).getByText('Breakdown')).toBeInTheDocument();
    expect(within(inspector).getByText('300')).toBeInTheDocument();
    await user.click(within(inspector).getByRole('button', { name: 'Close machine details' }));
    expect(screen.queryByRole('region', { name: 'Machine M02 Filler' })).toBeNull();
  }, 20_000);

  test('a new run of the line plays live from its ticks', async () => {
    mockApi(
      handlers({
        'GET /analysis/runs/:id': {
          ...analysis,
          run: { ...analysis.run, id: id(202), status: 'running' },
          bottleneck: null,
          shifts: [],
        },
        'GET /simulations/:id': ({ url }) => ({
          simulation: url.pathname.endsWith(id(202))
            ? { ...run, id: id(202), status: 'running', kpis: null, ci: null, machines: null }
            : run,
        }),
      }),
      { user: manager },
    );
    renderApp('/');
    await screen.findByRole('list', { name: 'Machines' });
    await waitFor(() =>
      expect(currentSocket().emitted).toContainEqual({
        event: E.LINE_WATCH,
        payload: { lineId: LINE_ID, presence: false },
      }),
    );
    act(() =>
      serverEmit(E.SIM_PROGRESS, { runId: id(202), lineId: LINE_ID, completed: 2, total: 10 }),
    );
    expect(await screen.findByText('2/10')).toBeInTheDocument();
    act(() =>
      serverEmit(E.SIM_TICK, {
        runId: id(202),
        lineId: LINE_ID,
        bucketSec: 60,
        machines: playback.machines,
      }),
    );
    expect(await screen.findByText('Live')).toBeInTheDocument();
    expect(
      await screen.findByText('The timeline appears when the run finishes.'),
    ).toBeInTheDocument();
    // Ticks of another line are ignored.
    act(() =>
      serverEmit(E.SIM_TICK, { runId: id(203), lineId: id(999), bucketSec: 60, machines: [] }),
    );
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  test('empty states: no lines, and a line without runs', async () => {
    mockApi({ 'GET /lines': list([]) }, { user: manager });
    renderApp('/');
    expect(await screen.findByText('No lines yet')).toBeInTheDocument();
  });

  test('a line without a finished run is shown idle', async () => {
    mockApi(handlers({ 'GET /analysis/latest': () => apiError(404, 'NOT_FOUND') }), {
      user: manager,
    });
    renderApp('/');
    expect(await screen.findByText('No finished run for this line yet.')).toBeInTheDocument();
    const strip = screen.getByRole('list', { name: 'Machines' });
    expect(within(strip).getAllByRole('button', { name: /Idle/ })).toHaveLength(3);
  });
});

describe('3D factory', () => {
  test('the full-screen twin with its controls and inspector', async () => {
    mockApi(handlers(), { user: manager });
    const user = userEvent.setup();
    renderApp(`/factory-3d?line=${LINE_ID}`);
    await screen.findByRole('list', { name: 'Machines' });
    expect(screen.getByRole('heading', { level: 1, name: '3D Factory' })).toBeInTheDocument();
    expect(screen.getByLabelText('Line')).toHaveValue(LINE_ID);
    const strip = await screen.findByRole('list', { name: 'Machines' });
    await user.click(await screen.findByRole('button', { name: 'Play' }));
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    await user.click(within(strip).getByRole('button', { name: /M03 Packer/ }));
    expect(screen.getByRole('region', { name: 'Machine M03 Packer' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in Line Designer' })).toHaveAttribute(
      'href',
      `/line-designer/${LINE_ID}`,
    );
  });

  test('the factory floor loads every line, each with its latest run', async () => {
    const other = { ...lineSummary, id: id(501), name: 'Line B' };
    const api = mockApi(
      handlers({
        'GET /lines': list([lineSummary, other]),
        'GET /lines/:id': ({ url }) => ({
          line: url.pathname.endsWith(id(501)) ? { ...line, id: id(501), name: 'Line B' } : line,
        }),
      }),
      { user: manager },
    );
    renderApp(`/factory-3d?line=${LINE_ID}`);
    await screen.findByRole('list', { name: 'Machines' });
    // The other line's layout and latest analysed run are fetched too.
    await waitFor(() => expect(api.log.some((c) => c.path === `/lines/${id(501)}`)).toBe(true));
    await waitFor(() =>
      expect(
        api.log.some(
          (c) => c.path === '/analysis/latest' && c.url.searchParams.get('lineId') === id(501),
        ),
      ).toBe(true),
    );
    // What is happening on the selected line.
    expect(await screen.findByRole('region', { name: 'What is happening' })).toHaveTextContent(
      'What is happening on Line A',
    );
  });
});

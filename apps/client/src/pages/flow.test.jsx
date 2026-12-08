import { describe, expect, test } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FLOW_EVENT_CODES as EV, SOCKET_EVENTS as E, flowChunks } from '@factoryflow/shared';
import { PLANT_ID, apiError, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { currentSocket, serverEmit } from '../test/fakeSocket.js';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE_ID = id(500);
const RUN_ID = id(201);
const manager = makeUser('plantManager');
const T = '2026-11-20T10:00:00.000Z';

// Two machines over 150 one-minute buckets: unit 1 is reworked once, unit 11 scrapped.
const N = 150;
const samples = (perMin) =>
  Array.from({ length: N }, (_, k) => perMin.map((v, i) => (i === 5 ? v : v * (k + 1))));
const FLOW = {
  bucketSec: 60,
  totals: {
    entered: 1500,
    good: 1350,
    rejected: 150,
    reworked: 105,
    scrapped: 45,
    inSystem: 105,
    cases: 112,
    packed: 1344,
    openCaseUnits: 6,
  },
  products: [{ index: 0, name: 'Juice', packSize: 12, good: 1350, cases: 112, open: 6 }],
  machines: [
    { id: id(1), code: 'M01', name: 'Filler', totals: {}, samples: samples([10, 10, 0, 0, 0, 0]) },
    { id: id(2), code: 'M02', name: 'QC', totals: {}, samples: samples([10, 9, 1, 0.7, 0.3, 0]) },
  ],
  cases: Array.from({ length: N }, (_, k) => Math.floor(((k + 1) * 9) / 12)),
  units: {
    every: 10,
    truncated: false,
    events: [
      [0, 1, EV.enter, 0, 0],
      [0, 1, EV.start, 0, 0],
      [5, 1, EV.pass, 0, 0],
      [6, 1, EV.start, 1, 0],
      [10, 1, EV.reject, 1, 0],
      [10, 1, EV.rework, 1, 0],
      [20, 1, EV.start, 0, 0],
      [25, 1, EV.pass, 0, 0],
      [26, 1, EV.start, 1, 0],
      [30, 1, EV.pass, 1, 0],
      [3700, 11, EV.enter, 0, 0],
      [3701, 11, EV.start, 0, 0],
      [3706, 11, EV.pass, 0, 0],
      [3710, 11, EV.start, 1, 0],
      [3715, 11, EV.reject, 1, 0],
      [3715, 11, EV.scrap, 1, 0],
    ],
  },
};

const run = (overrides = {}) => ({
  id: RUN_ID,
  plantId: PLANT_ID,
  lineId: LINE_ID,
  scenarioId: id(101),
  scenarioName: 'Line A baseline',
  scenarioVersion: 1,
  seed: 42,
  replications: 4,
  shiftMinutes: 150,
  status: 'succeeded',
  progress: { completed: 4, total: 4 },
  kpis: null,
  ci: null,
  attempt: 1,
  error: null,
  createdBy: null,
  queuedAt: T,
  startedAt: T,
  finishedAt: T,
  durationMs: 1000,
  config: { line: { id: LINE_ID, name: 'Line A', version: 1 }, stations: [], batches: [] },
  machines: null,
  perReplication: null,
  bottleneck: null,
  ...overrides,
});

const lineCounter = (label) => {
  const dl = screen.getByLabelText('Line counters');
  const term = within(dl).getByText(label);
  return term.nextElementSibling.textContent;
};

describe('Flow view on a finished run', () => {
  test('counters, packing, the waterfall, scrub and speed', async () => {
    const api = mockApi(
      {
        'GET /simulations/:id': { simulation: run() },
        'GET /analysis/runs/:id/flow': {
          runId: RUN_ID,
          lineId: LINE_ID,
          shiftSec: 9000,
          flow: FLOW,
        },
      },
      { user: manager },
    );
    renderApp(`/simulation-runs/runs/${RUN_ID}?tab=flow`);
    expect(await screen.findByRole('tab', { name: 'Flow', selected: true })).toBeInTheDocument();
    await screen.findByLabelText('Line counters', {}, { timeout: 10_000 });
    expect(api.calls('GET /analysis/runs/:id/flow')).toHaveLength(1);
    // At the end of the shift (nothing played yet).
    expect(lineCounter('Units in')).toBe('1,500');
    expect(lineCounter('Cases packed')).toBe('112');
    const packing = screen.getByRole('table', { name: 'Packing per product' });
    expect(within(packing).getByText('Juice')).toBeInTheDocument();
    expect(within(packing).getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Packed in cases').nextElementSibling).toHaveTextContent('1,344');
    expect(screen.getByText('In open cases').nextElementSibling).toHaveTextContent('−6');

    // Scrub to minute 10: counters from that minute.
    fireEvent.change(screen.getByRole('slider', { name: 'Flow time' }), {
      target: { value: '600' },
    });
    expect(lineCounter('Units in')).toBe('100');
    const table = screen.getByRole('table', { name: 'Counters per machine' });
    const qc = within(table).getByText('M02').closest('tr');
    expect(within(qc).getByText('90')).toBeInTheDocument(); // out
    expect(within(qc).getByText('10')).toBeInTheDocument(); // rejected
    // Speeds 1×, 10×, 60× (60× first).
    const speed = screen.getByRole('group', { name: 'Flow speed' });
    expect(within(speed).getByRole('button', { name: '60×' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(speed).getByRole('button', { name: '10×' }));
    expect(within(speed).getByRole('button', { name: '10×' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }, 30_000); // the first test also loads the Flow view's code

  test('follow a unit through its rework loop', async () => {
    mockApi(
      {
        'GET /simulations/:id': { simulation: run() },
        'GET /analysis/runs/:id/flow': {
          runId: RUN_ID,
          lineId: LINE_ID,
          shiftSec: 9000,
          flow: FLOW,
        },
      },
      { user: manager },
    );
    renderApp(`/simulation-runs/runs/${RUN_ID}?tab=flow`);
    const slider = await screen.findByRole('slider', { name: 'Flow time' }, { timeout: 10_000 });
    fireEvent.change(slider, { target: { value: '15' } });
    // Unit 1 is in the line at 0:00:15 (sent back to the filler).
    expect(document.querySelector('[data-unit="1"]')).not.toBeNull();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), '1');
    expect(screen.getByText(/Waiting at M01 Filler \(rework\)/)).toBeInTheDocument();
    const journey = screen.getByRole('list', { name: 'Journey of unit 1' });
    expect(within(journey).getByText('Sent back to M01 Filler for rework')).toBeInTheDocument();
    expect(journey.querySelector('[aria-current="step"]')).toHaveTextContent(
      'Sent back to M01 Filler for rework',
    );
    fireEvent.change(slider, { target: { value: '200' } });
    expect(screen.getByText(/Packed \(out of the line\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Stop following' }));
    expect(screen.queryByRole('list', { name: 'Journey of unit 1' })).toBeNull();
  });

  test('a flow that cannot be loaded shows an error with retry', async () => {
    mockApi(
      {
        'GET /simulations/:id': { simulation: run() },
        'GET /analysis/runs/:id/flow': () => apiError(500, 'INTERNAL', 'Database is down'),
      },
      { user: manager },
    );
    renderApp(`/simulation-runs/runs/${RUN_ID}?tab=flow`);
    expect(
      await screen.findByText('Could not load the unit flow', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Flow view of a live run', () => {
  test('sim:flow chunks build the flow while the run computes', async () => {
    const api = mockApi(
      {
        'GET /simulations/:id': {
          simulation: run({ status: 'running', progress: { completed: 1, total: 4 } }),
        },
      },
      { user: manager },
    );
    renderApp(`/simulation-runs/runs/${RUN_ID}?tab=flow`);
    expect(
      await screen.findByText('No unit flow yet', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(currentSocket()?.connected).toBe(true));
    const chunks = flowChunks(FLOW, { runId: RUN_ID, lineId: LINE_ID });
    expect(chunks).toHaveLength(3);
    act(() => serverEmit(E.SIM_FLOW, chunks[0]));
    await screen.findByLabelText('Line counters', {}, { timeout: 10_000 });
    expect(screen.getByText('The breakdown appears when the shift ends.')).toBeInTheDocument();
    expect(screen.getByText(/known to/)).toHaveTextContent('known to 01:00:00');
    // Another line's chunks are ignored.
    act(() => serverEmit(E.SIM_FLOW, { ...chunks[1], lineId: id(999) }));
    expect(screen.getByText(/known to/)).toHaveTextContent('known to 01:00:00');
    act(() => serverEmit(E.SIM_FLOW, chunks[1]));
    act(() => serverEmit(E.SIM_FLOW, chunks[2]));
    expect(await screen.findByText('Packed in cases')).toBeInTheDocument();
    expect(api.calls('GET /analysis/runs/:id/flow')).toHaveLength(0); // not stored yet
  });

  test('a failed run has no flow to show', async () => {
    mockApi(
      { 'GET /simulations/:id': { simulation: run({ status: 'failed', error: 'Boom' }) } },
      { user: manager },
    );
    renderApp(`/simulation-runs/runs/${RUN_ID}?tab=flow`);
    expect(await screen.findByText('No run to show', {}, { timeout: 10_000 })).toBeInTheDocument();
  });
});

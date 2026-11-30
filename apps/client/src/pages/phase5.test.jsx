import { describe, expect, test } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultMachine } from '@factoryflow/shared';
import { PLANT_ID, apiError, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { treeOrder } from './simulations/Scenarios.jsx';
import {
  formatHalfWidth,
  formatInterval,
  formatKpi,
  formatShift,
} from '../features/simulations/format.js';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE_ID = id(500);
const manager = makeUser('plantManager');
const T = '2026-11-20T10:00:00.000Z';

function config(overrides = {}) {
  const stations = [
    ['M01', 'Filler', 'filler'],
    ['M02', 'Filler', 'filler'],
    ['M03', 'Packer', 'packer'],
  ].map(([code, name, type], i) => ({
    id: id(i + 1),
    ...defaultMachine(type, { code, name }),
    bufferCapacity: 2,
    bufferName: null,
  }));
  return {
    line: { id: LINE_ID, name: 'Line A', version: 3 },
    stations,
    arrival: { kind: 'saturated' },
    batches: [],
    rework: [],
    breakdowns: true,
    warmupMin: 0,
    ...overrides,
  };
}

function scenario(n = 1, overrides = {}) {
  return {
    id: id(100 + n),
    plantId: PLANT_ID,
    lineId: LINE_ID,
    name: n === 1 ? 'Line A baseline' : `Scenario ${n}`,
    description: '',
    version: 1,
    parentId: null,
    config: config(),
    history: [
      {
        version: 1,
        at: T,
        by: { id: manager.id, name: 'Meera Manager' },
        action: 'create',
        changes: ['Created from Line A v3'],
      },
    ],
    createdBy: { id: manager.id, name: 'Meera Manager' },
    updatedBy: { id: manager.id, name: 'Meera Manager' },
    createdAt: T,
    updatedAt: T,
    ...overrides,
  };
}

const ci = (mean, hw = mean * 0.02) => ({
  n: 10,
  mean,
  sd: hw,
  halfWidth: hw,
  lo: mean - hw,
  hi: mean + hw,
});

function run(n = 1, overrides = {}) {
  const base = {
    id: id(200 + n),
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
    kpis: {
      throughputPerHour: 1850,
      output: 14800,
      utilisation: 0.7,
      wip: 20,
      avgQueue: 1.5,
      rejects: 300,
    },
    ci: {
      throughputPerHour: ci(1850, 40),
      output: ci(14800, 320),
      utilisation: ci(0.7, 0.01),
      wip: ci(20, 1),
      avgQueue: ci(1.5, 0.1),
      rejects: ci(300, 12),
      scrapped: ci(150, 5),
      reworked: ci(150, 5),
    },
    machines: config().stations.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      utilisation: ci(0.7, 0.01),
      output: ci(14900),
      rejects: ci(70),
      avgQueue: ci(1.2),
      breakdowns: ci(1.5),
      changeovers: ci(0),
      stateShare: {
        process: 0.7,
        rework: 0,
        changeover: 0,
        breakdown: 0.05,
        blocked: 0.15,
        starved: 0.1,
      },
    })),
    perReplication: Array.from({ length: 10 }, (_, i) => ({
      seed: 42 + i,
      kpis: { throughputPerHour: 1800 + i * 10 },
    })),
    config: config(),
    attempt: 1,
    error: null,
    createdBy: { id: manager.id, name: 'Meera Manager' },
    queuedAt: T,
    startedAt: T,
    finishedAt: T,
    durationMs: 1500,
    createdAt: T,
    updatedAt: T,
  };
  return { ...base, ...overrides };
}

const list = (data) => ({ data, nextCursor: null });

describe('format helpers', () => {
  test('KPIs, intervals and shifts read naturally', () => {
    expect(formatKpi('utilisation', 0.8123)).toBe('81.2');
    expect(formatHalfWidth('throughputPerHour', ci(1850, 40))).toBe('± 40');
    expect(formatInterval('wip', { lo: null })).toMatch(/one replication/);
    expect(formatShift(480)).toBe('8 h');
    expect(formatShift(90)).toBe('1 h 30 min');
  });

  test('treeOrder puts clones under their parent', () => {
    const rows = treeOrder([
      scenario(3, { parentId: id(102), createdAt: '2026-11-03T00:00:00Z' }),
      scenario(1, { createdAt: '2026-11-01T00:00:00Z' }),
      scenario(2, { parentId: id(101), createdAt: '2026-11-02T00:00:00Z' }),
      scenario(4, { parentId: id(999), createdAt: '2026-11-04T00:00:00Z' }), // parent deleted
    ]);
    expect(rows.map((r) => [r.name, r.depth])).toEqual([
      ['Line A baseline', 0],
      ['Scenario 2', 1],
      ['Scenario 3', 2],
      ['Scenario 4', 0],
    ]);
  });
});

describe('run console', () => {
  test('queues a run with the chosen settings, shows progress, and cancels', async () => {
    const queued = run(9, {
      status: 'running',
      progress: { completed: 3, total: 30 },
      kpis: null,
      ci: null,
      machines: null,
      seed: 1234,
      replications: 30,
    });
    let cancelled = false;
    const api = mockApi(
      {
        'GET /scenarios': list([scenario(1), scenario(2)]),
        'GET /simulations': list([run(1)]),
        'POST /simulations': () => ({ simulation: queued }),
        'GET /simulations/:id': () => ({
          simulation: cancelled ? { ...queued, status: 'cancelled' } : queued,
        }),
        'DELETE /simulations/:id': () => {
          cancelled = true;
          return { simulation: { ...queued, status: 'cancelled' } };
        },
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/simulation-runs');
    const form = await screen.findByRole('form', { name: 'Run console' });
    await user.selectOptions(within(form).getByLabelText('Scenario'), id(102));
    const seed = within(form).getByLabelText('Seed');
    await user.clear(seed);
    await user.type(seed, '1234');
    await user.click(within(form).getByRole('button', { name: '30×' }));
    await user.selectOptions(within(form).getByLabelText('Shift length'), '720');
    await user.click(within(form).getByRole('button', { name: 'Run simulation' }));

    await waitFor(() => expect(api.calls('POST /simulations')).toHaveLength(1));
    const body = api.calls('POST /simulations')[0].body;
    expect(body).toMatchObject({
      scenarioId: id(102),
      seed: 1234,
      replications: 30,
      shiftMinutes: 720,
    });
    expect(body.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,100}$/);

    const bar = await screen.findByRole('progressbar', { name: 'Simulation progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect(screen.getByText('Replication 3 of 30')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel run' }));
    await waitFor(() => expect(api.calls('DELETE /simulations/:id')).toHaveLength(1));
    expect(api.calls('DELETE /simulations/:id')[0].path).toBe(`/simulations/${queued.id}`);
  });

  test('invalid settings are shown and nothing is queued', async () => {
    const api = mockApi(
      { 'GET /scenarios': list([scenario(1)]), 'GET /simulations': list([]) },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/simulation-runs');
    const form = await screen.findByRole('form', { name: 'Run console' });
    const reps = within(form).getByLabelText(/Replications/);
    await user.clear(reps);
    await user.type(reps, '500');
    await user.click(within(form).getByRole('button', { name: 'Run simulation' }));
    expect(await within(form).findByText('At most 100')).toBeInTheDocument();
    expect(api.calls('POST /simulations')).toHaveLength(0);
    expect(screen.getByText('No runs yet')).toBeInTheDocument();
  });

  test('without scenarios the console points to the scenario manager', async () => {
    mockApi({ 'GET /scenarios': list([]), 'GET /simulations': list([]) }, { user: manager });
    renderApp('/simulation-runs');
    expect(await screen.findByText('No scenarios yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a scenario' })).toHaveAttribute(
      'href',
      '/simulation-runs/scenarios',
    );
  });

  test('ticking two finished runs opens the comparison', async () => {
    mockApi(
      {
        'GET /scenarios': list([scenario(1)]),
        'GET /simulations': list([
          run(1),
          run(2, { seed: 7 }),
          run(3, { status: 'failed', ci: null, kpis: null }),
        ]),
      },
      { user: manager },
    );
    const user = userEvent.setup();
    const { router } = renderApp('/simulation-runs');
    const compare = await screen.findByRole('button', { name: /Compare \(0\/3\)/ });
    expect(compare).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /seed 42/ }));
    await user.click(screen.getByRole('checkbox', { name: /seed 7/ }));
    expect(screen.queryByRole('checkbox', { name: /Compare run .* seed 42.*failed/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Compare \(2\/3\)/ }));
    expect(router.state.location.pathname).toBe('/simulation-runs/compare');
    expect(router.state.location.search).toBe(`?runs=${id(201)},${id(202)}`);
  });
});

describe('results and comparison', () => {
  test('a finished run shows KPIs with confidence intervals and machines', async () => {
    mockApi({ 'GET /simulations/:id': { simulation: run(1) } }, { user: manager });
    renderApp(`/simulation-runs/runs/${id(201)}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Line A baseline' }),
    ).toBeInTheDocument();
    const figures = screen.getByRole('region', { name: 'Key figures' });
    expect(within(figures).getByText('Throughput')).toBeInTheDocument();
    expect(within(figures).getByText('± 40')).toBeInTheDocument();
    expect(within(figures).getByText(/95% CI 1,810–1,890 units\/h/)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Results per machine' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(screen.getByRole('link', { name: 'Run again' })).toHaveAttribute(
      'href',
      `/simulation-runs?scenario=${id(101)}&seed=42&replications=10&shift=480`,
    );
  });

  test('compare shows each KPI side by side with deltas and config differences', async () => {
    const faster = config();
    faster.stations[1].speed = 65;
    mockApi(
      {
        'GET /simulations': list([run(1), run(2)]),
        'GET /simulations/:id': ({ url }) =>
          url.pathname.endsWith(id(201))
            ? { simulation: run(1) }
            : {
                simulation: run(2, {
                  scenarioName: 'Faster filler',
                  config: faster,
                  ci: { ...run(1).ci, throughputPerHour: ci(2050, 40) },
                }),
              },
      },
      { user: manager },
    );
    renderApp(`/simulation-runs/compare?runs=${id(201)},${id(202)}`);
    const table = await screen.findByRole('table', { name: 'KPIs of the compared runs' });
    const row = within(table).getByRole('row', { name: /Throughput/ });
    expect(within(row).getByText('better')).toBeInTheDocument();
    expect(within(row).getByText(/\+200 \(\+10\.8%\)/)).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /WIP/ })).toHaveTextContent('within noise');
    const diff = screen.getByRole('region', { name: 'Run B versus baseline' });
    expect(diff).toHaveTextContent('M02 Filler · speed');
    expect(diff).toHaveTextContent('50/min → 65/min');
  });
});

describe('scenario manager', () => {
  test('lists scenarios as a tree and clones one', async () => {
    const clone = scenario(3, { name: 'Line A baseline (copy)', parentId: id(101) });
    const api = mockApi(
      {
        'GET /scenarios': list([
          scenario(1),
          scenario(2, { parentId: id(101), createdAt: '2026-11-21T00:00:00Z' }),
        ]),
        'POST /scenarios/:id/clone': () => ({ scenario: clone }),
        'GET /scenarios/:id': { scenario: clone },
        'GET /products': list([]),
      },
      { user: manager },
    );
    const user = userEvent.setup();
    const { router } = renderApp('/simulation-runs/scenarios');
    const table = await screen.findByRole('table', { name: 'Scenarios' });
    // The table first renders skeleton rows; wait for the data.
    await within(table).findByText('Scenario 2');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Line A baseline');
    expect(rows[1]).toHaveTextContent('Scenario 2');
    expect(within(rows[1]).getByLabelText('Clone of the row above')).toBeInTheDocument();
    await user.click(within(rows[0]).getByRole('button', { name: 'Clone Line A baseline' }));
    await waitFor(() => expect(api.calls('POST /scenarios/:id/clone')).toHaveLength(1));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/simulation-runs/scenarios/${clone.id}`),
    );
  });

  test('editing a machine speed saves with the version and shows the change', async () => {
    const original = scenario(1);
    const api = mockApi(
      {
        'GET /scenarios/:id': { scenario: original },
        'GET /scenarios': list([original]),
        'GET /products': list([]),
        'PUT /scenarios/:id': ({ body }) => ({ scenario: { ...original, ...body, version: 2 } }),
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp(`/simulation-runs/scenarios/${original.id}`);
    const speed = await screen.findByLabelText('M02 Filler speed');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.clear(speed);
    await user.type(speed, '65');
    expect(screen.getByText('1 change not saved')).toBeInTheDocument();
    await user.click(save);
    await waitFor(() => expect(api.calls('PUT /scenarios/:id')).toHaveLength(1));
    const body = api.calls('PUT /scenarios/:id')[0].body;
    expect(body.version).toBe(1);
    expect(body.config.stations[1].speed).toBe(65);
    expect(body.config.stations[0].speed).toBe(original.config.stations[0].speed);
  });

  test('an invalid value blocks saving; a stale save offers reload or a copy', async () => {
    const original = scenario(1);
    const theirs = { ...original, version: 2, updatedBy: { id: 'x', name: 'Asha Admin' } };
    const api = mockApi(
      {
        'GET /scenarios/:id': { scenario: original },
        'GET /scenarios': list([original]),
        'GET /products': list([]),
        'PUT /scenarios/:id': () =>
          new Response(
            JSON.stringify({
              error: { code: 'CONFLICT', message: 'changed', details: { current: theirs } },
            }),
            { status: 409 },
          ),
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp(`/simulation-runs/scenarios/${original.id}`);
    const buffer = await screen.findByLabelText('M03 Packer buffer capacity');
    await user.clear(buffer);
    await user.type(buffer, '0');
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved: At least 1');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.clear(buffer);
    await user.type(buffer, '8');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Someone else saved this scenario' });
    expect(dialog).toHaveTextContent('v2, saved by Asha Admin');
    expect(
      within(dialog).getByRole('button', { name: 'Save mine as a new scenario' }),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reload their version' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.calls('GET /scenarios/:id').length).toBeGreaterThanOrEqual(2);
  });

  test('version history shows the tree, the changes against the parent and the edits', async () => {
    const parent = scenario(1);
    const child = scenario(2, {
      name: 'Faster filler',
      parentId: parent.id,
      version: 2,
      config: (() => {
        const c = config();
        c.stations[1].speed = 65;
        return c;
      })(),
      history: [
        {
          version: 1,
          at: T,
          by: null,
          action: 'clone',
          changes: ['Cloned from Line A baseline v1'],
        },
        {
          version: 2,
          at: T,
          by: { id: 'm', name: 'Meera Manager' },
          action: 'update',
          changes: ['M02 Filler · speed: 50/min → 65/min'],
        },
      ],
    });
    mockApi(
      {
        'GET /scenarios/:id': { scenario: child },
        'GET /scenarios': list([parent, child]),
        'GET /products': list([]),
      },
      { user: manager },
    );
    renderApp(`/simulation-runs/scenarios/${child.id}`);
    const tree = await screen.findByRole('region', { name: 'Version tree' });
    expect(await within(tree).findByRole('link', { name: 'Line A baseline' })).toBeInTheDocument();
    const changes = await screen.findByRole('region', { name: 'Changes against the parent' });
    expect(changes).toHaveTextContent('M02 Filler · speed 50/min → 65/min');
    const edits = screen.getByRole('region', { name: 'Edit history' });
    expect(within(edits).getAllByRole('listitem')[0]).toHaveTextContent('v2');
    expect(edits).toHaveTextContent('Cloned from Line A baseline v1');
  });

  test('roles without runSimulations cannot open the page', async () => {
    mockApi({}, { user: makeUser('qcInspector') });
    renderApp('/simulation-runs/scenarios');
    expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeInTheDocument();
  });
});

test('a failed queue request shows the server message', async () => {
  mockApi(
    {
      'GET /scenarios': list([scenario(1)]),
      'GET /simulations': list([]),
      'POST /simulations': () =>
        apiError(503, 'SERVICE_UNAVAILABLE', 'The simulation queue is not running.'),
    },
    { user: manager },
  );
  const user = userEvent.setup();
  renderApp('/simulation-runs');
  await user.click(await screen.findByRole('button', { name: 'Run simulation' }));
  expect(await screen.findByText('The simulation queue is not running.')).toBeInTheDocument();
});

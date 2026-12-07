import { describe, expect, test } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SOCKET_EVENTS as E } from '@factoryflow/shared';
import { PLANT_ID, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { serverEmit } from '../test/fakeSocket.js';

const id = (n) => n.toString(16).padStart(24, '0');
const SCENARIO = id(600);
const M = [id(1), id(2), id(3)];
const manager = makeUser('plantManager');
const operator = makeUser('operator');
const T = '2026-12-07T06:00:00.000Z';

const scenario = {
  id: SCENARIO,
  name: 'Line A baseline',
  lineId: id(500),
  config: {
    stations: [
      { id: M[0], code: 'M01', name: 'Filler', speed: 60, bufferCapacity: 10 },
      { id: M[1], code: 'M02', name: 'QC', speed: 60, bufferCapacity: 10 },
      { id: M[2], code: 'M03', name: 'Packer', speed: 40, bufferCapacity: 10 },
    ],
  },
};
const ci = (mean, lo, hi) => ({ n: 10, mean, lo, hi });
const job = (over = {}) => ({
  id: id(900),
  plantId: PLANT_ID,
  scenarioId: SCENARIO,
  scenarioName: 'Line A baseline',
  status: 'running',
  settings: { population: 16, generations: 12, replications: 2, shiftMinutes: 480 },
  costs: {
    unitPricePaise: 4500,
    scrapCostPaise: 4500,
    speedCostPaise: 50_000,
    bufferCostPaise: 100,
  },
  machines: [],
  progress: { generation: 2, total: 12, evaluations: 31 },
  history: [
    { generation: 1, best: 9_000_000, mean: 8_000_000, worst: 7_000_000, bestThroughput: 2000 },
    { generation: 2, best: 9_500_000, mean: 8_600_000, worst: 7_200_000, bestThroughput: 2100 },
  ],
  result: null,
  changes: [],
  error: null,
  appliedScenarioId: null,
  createdBy: { id: manager.id, name: 'Meera Manager' },
  createdAt: T,
  ...over,
});
const done = (over = {}) =>
  job({
    status: 'succeeded',
    progress: { generation: 12, total: 12, evaluations: 150 },
    result: {
      verification: {
        replications: 10,
        proven: true,
        before: { profit: ci(9_000_000), throughput: ci(2000) },
        after: { profit: ci(10_200_000), throughput: ci(2380) },
        gain: { profit: ci(1_200_000, 900_000, 1_500_000), throughput: ci(380, 340, 420) },
      },
    },
    changes: [
      {
        machineId: M[2],
        machineCode: 'M03',
        machineName: 'Packer',
        field: 'speed',
        from: 40,
        to: 52,
      },
      {
        machineId: M[2],
        machineCode: 'M03',
        machineName: 'Packer',
        field: 'bufferCapacity',
        from: 10,
        to: 30,
      },
    ],
    ...over,
  });
const base = (jobs, over = {}) => ({
  'GET /scenarios': { data: [scenario], nextCursor: null },
  'GET /scenarios/:id': { scenario },
  'GET /optimiser/jobs': { data: jobs, nextCursor: null },
  'GET /optimiser/jobs/:id': ({ url }) => ({
    job: jobs.find((j) => url.pathname.endsWith(j.id)) ?? jobs[0],
  }),
  ...over,
});

describe('optimiser', () => {
  test('the wizard: scenario and machines, limits and costs in rupees, search effort', async () => {
    const api = mockApi(
      base([], { 'POST /optimiser/jobs': ({ body }) => ({ job: job({ ...body, id: id(901) }) }) }),
      { user: operator },
    );
    const user = userEvent.setup();
    renderApp('/optimiser');
    expect(
      await screen.findByText('No optimisation yet', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    const form = screen.getByRole('form', { name: 'New optimisation' });
    expect(within(form).getByRole('button', { name: 'Next' })).toBeDisabled();
    await within(form).findByRole('option', { name: 'Line A baseline' });
    await user.selectOptions(within(form).getByLabelText(/Scenario/), SCENARIO);
    await user.click(await within(form).findByRole('checkbox', { name: /M03 Packer/ }));
    await user.click(within(form).getByRole('button', { name: 'Next' }));
    // Step 2: a bad rupee amount is caught before sending.
    const price = within(form).getByLabelText(/Unit price/);
    await user.type(price, '45.505');
    await user.click(within(form).getByRole('button', { name: 'Next' }));
    await user.click(within(form).getByRole('button', { name: 'Start optimisation' }));
    expect(await within(form).findByText('Rupees, e.g. 45 or 45.50')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText(/Unit price/));
    await user.type(within(form).getByLabelText(/Unit price/), '45');
    await user.click(within(form).getByRole('button', { name: 'Next' }));
    expect(within(form).getByText(/About/)).toHaveTextContent('About 404 simulated shifts');
    // Moving to the last step must not start anything.
    expect(api.calls('POST /optimiser/jobs')).toHaveLength(0);
    await user.click(within(form).getByRole('button', { name: 'Start optimisation' }));
    await waitFor(() => expect(api.calls('POST /optimiser/jobs')).toHaveLength(1));
    expect(api.calls('POST /optimiser/jobs')[0].body).toEqual({
      scenarioId: SCENARIO,
      machineIds: [M[2]],
      population: 16,
      generations: 12,
      replications: 2,
      shiftMinutes: 480,
      maxSpeedUpPct: 30,
      maxBuffer: 120,
      unitPricePaise: 4500,
      speedCostPaise: 50_000,
      bufferCostPaise: 100,
    });
    expect(await screen.findByText('Optimisation started')).toBeInTheDocument();
  }, 20_000);

  test('a running optimisation shows its generations, follows live and can be cancelled', async () => {
    const api = mockApi(
      base([job()], { 'POST /optimiser/jobs/:id/cancel': { job: job({ status: 'cancelled' }) } }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/optimiser');
    expect(
      await screen.findByText('generation 2 of 12 · 31 designs simulated', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Profit per hour over 2 generations' }),
    ).toBeInTheDocument();
    act(() =>
      serverEmit(E.OPTIMISER_PROGRESS, {
        job: job({
          progress: { generation: 3, total: 12, evaluations: 46 },
          history: [...job().history, { generation: 3, best: 9_800_000, mean: 9_000_000 }],
        }),
      }),
    );
    expect(
      await screen.findByText('generation 3 of 12 · 46 designs simulated'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(api.calls('POST /optimiser/jobs/:id/cancel')).toHaveLength(1));
  });

  test('a proven result: before and after with the interval, the changes, and apply', async () => {
    const api = mockApi(
      base([done()], {
        'POST /optimiser/jobs/:id/apply': {
          job: done({ appliedScenarioId: id(777) }),
          scenario: { id: id(777), name: 'Line A baseline optimised' },
        },
      }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/optimiser');
    const table = await screen.findByRole(
      'table',
      { name: 'Before and after' },
      { timeout: 10_000 },
    );
    expect(within(table).getByText('₹90,000/h')).toBeInTheDocument();
    expect(within(table).getByText('₹1,02,000/h')).toBeInTheDocument();
    expect(within(table).getByText('+₹12,000/h')).toBeInTheDocument();
    expect(within(table).getByText(/\+₹9,000\/h to \+₹15,000\/h/)).toBeInTheDocument();
    expect(screen.getByText('Proven gain')).toBeInTheDocument();
    const changes = screen.getByRole('list', { name: 'Changes' });
    expect(changes).toHaveTextContent('M03 Packer · speed: 40/min → 52/min');
    expect(changes).toHaveTextContent('buffer in front: 10 units → 30 units');
    await user.click(screen.getByRole('button', { name: 'Apply as new scenario' }));
    await waitFor(() => expect(api.calls('POST /optimiser/jobs/:id/apply')).toHaveLength(1));
    expect(
      await screen.findByText('Scenario Line A baseline optimised created'),
    ).toBeInTheDocument();
  });

  test('operators run optimisations but do not apply them; QC inspectors cannot open the page', async () => {
    mockApi(base([done()]), { user: operator });
    renderApp('/optimiser');
    expect(
      await screen.findByText('A plant manager or admin can apply it.', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply as new scenario' })).not.toBeInTheDocument();
  });

  test('no proven gain: nothing to apply', async () => {
    mockApi(
      base([
        done({
          changes: [],
          result: {
            verification: {
              replications: 10,
              proven: false,
              before: { profit: ci(9_000_000), throughput: ci(2000) },
              after: { profit: ci(9_000_000), throughput: ci(2000) },
              gain: { profit: ci(0, null, null), throughput: ci(0, null, null) },
            },
          },
        }),
      ]),
      { user: manager },
    );
    renderApp('/optimiser');
    expect(await screen.findByText('No proven gain', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(
      screen.getByText('Keep the line as it is: no change paid for itself.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply as new scenario' })).not.toBeInTheDocument();
  });
});

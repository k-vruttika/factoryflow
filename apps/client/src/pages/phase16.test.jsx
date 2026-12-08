import { describe, expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLANT_ID, jsonResponse, makeUser, mockApi, renderApp } from '../test/utils.jsx';

const id = (n) => n.toString(16).padStart(24, '0');
const RUN = id(700);
const LINE = id(500);
const M1 = id(1);
const M2 = id(2);

const run = {
  id: RUN,
  plantId: PLANT_ID,
  lineId: LINE,
  scenarioId: id(600),
  scenarioName: 'Line A baseline',
  seed: 7,
  replications: 5,
  shiftMinutes: 480,
  status: 'succeeded',
  kpis: { throughputPerHour: 2400 },
  createdAt: '2026-11-29T10:00:00.000Z',
};
const analysis = {
  run,
  stations: [
    { id: M1, code: 'M01', name: 'Filler' },
    { id: M2, code: 'M02', name: 'Packer' },
  ],
  bottleneck: {
    primaryId: M2,
    replications: 5,
    shiftCount: 1,
    machines: [
      {
        id: M1,
        code: 'M01',
        name: 'Filler',
        bottleneckSec: 600,
        share: 0.02,
        causes: {},
        primaryIn: 0,
        shareCi: {},
      },
      {
        id: M2,
        code: 'M02',
        name: 'Packer',
        bottleneckSec: 28200,
        share: 0.98,
        causes: {},
        primaryIn: 5,
        shareCi: {},
      },
    ],
    intervals: [
      { machineId: M2, start: 0, end: 28800, cause: 'process', causeShare: 1, causes: {} },
    ],
  },
  shifts: [],
  shiftsTruncated: false,
};
const model = {
  id: id(800),
  lineId: LINE,
  version: 2,
  stations: analysis.stations,
  horizonMin: 10,
  windowMin: 10,
  runs: { train: 9, test: 3 },
  samples: { train: 4000, test: 1300 },
  metrics: {
    machineAccuracy: 0.91,
    baselineMachineAccuracy: 0.84,
    causeAccuracy: 0.88,
    baselineCauseAccuracy: 0.86,
    warnedShare: 0.6,
    meanLeadMin: 6.5,
  },
  trainedAt: '2026-11-30T01:00:00.000Z',
};
const prediction = {
  runId: RUN,
  modelId: model.id,
  horizonMin: 10,
  timeline: { t: [], machine: [], probability: [], cause: [], current: [] },
  alerts: [
    {
      t: 115,
      machine: { id: M1, code: 'M01', name: 'Filler' },
      cause: 'breakdown',
      probability: 0.82,
      happened: true,
      leadMin: 7,
    },
    {
      t: 300,
      machine: { id: M1, code: 'M01', name: 'Filler' },
      cause: 'process',
      probability: 0.55,
      happened: false,
      leadMin: null,
    },
  ],
  shifts: [],
  summary: { alerts: 2, hits: 1, shifts: 2, warned: 1 },
};
const base = (over = {}) => ({
  'GET /simulations': { data: [run], nextCursor: null },
  'GET /analysis/runs/:id': analysis,
  'GET /analysis/latest': analysis,
  'GET /predictions/models': { model, runs: 12, needed: 3, horizonMin: 10 },
  'GET /predictions/runs/:id': { prediction, model },
  ...over,
});

describe('bottleneck prediction', () => {
  test('model metrics against the baseline, and the run warnings with their outcome', async () => {
    mockApi(base(), { user: makeUser('qcInspector') });
    renderApp(`/bottleneck-intelligence?run=${RUN}`);
    const panel = await screen.findByRole('region', { name: 'Prediction' }, { timeout: 10_000 });
    expect(within(panel).getByText('91%')).toBeInTheDocument();
    expect(within(panel).getByText('vs 84% baseline')).toBeInTheDocument();
    expect(within(panel).getByText('6.5 min')).toBeInTheDocument();
    const table = await within(panel).findByRole('table', { name: 'Early warnings' });
    expect(within(table).getByText('01:55:00')).toBeInTheDocument();
    expect(within(table).getByText('82%')).toBeInTheDocument();
    expect(within(table).getByText('Did not happen')).toBeInTheDocument();
    expect(within(table).getByText(/Happened/)).toHaveTextContent('Happened 7 min later');
    // QC inspectors read; they cannot retrain.
    expect(within(panel).queryByRole('button', { name: /train/i })).not.toBeInTheDocument();
  }, 20_000);

  test('no model yet: how many runs it can learn from; training it', async () => {
    let trained = false;
    const api = mockApi(
      base({
        'GET /predictions/models': () =>
          trained
            ? { model, runs: 4, needed: 3, horizonMin: 10 }
            : { model: null, runs: 4, needed: 3, horizonMin: 10 },
        'POST /predictions/models': () => {
          trained = true;
          return { model };
        },
      }),
      { user: makeUser('operator') },
    );
    const user = userEvent.setup();
    renderApp(`/bottleneck-intelligence?run=${RUN}`);
    expect(
      await screen.findByText('No prediction model for this line yet', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('4 finished runs are ready to learn from.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Train model' }));
    await waitFor(() => expect(api.calls('POST /predictions/models')).toHaveLength(1));
    expect(api.calls('POST /predictions/models')[0].body).toEqual({ lineId: LINE });
    expect(await screen.findByText('Prediction model v2 trained')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Retrain' })).toBeInTheDocument();
  });
  test('a run of an older line layout is explained, not shown as an error', async () => {
    mockApi(
      base({
        'GET /predictions/runs/:id': () =>
          jsonResponse(
            {
              error: {
                code: 'CONFLICT',
                message: 'This run has different machines than the model was trained on',
                details: { runMachines: ['M01', 'M02'], modelMachines: ['M01', 'M02', 'M03'] },
              },
            },
            409,
          ),
      }),
      { user: makeUser('qcInspector') },
    );
    renderApp(`/bottleneck-intelligence?run=${RUN}`);
    const panel = await screen.findByRole('region', { name: 'Prediction' }, { timeout: 10_000 });
    expect(
      await within(panel).findByText('This run is of a different line layout'),
    ).toBeInTheDocument();
    expect(within(panel).getByText('M01 → M02 → M03')).toBeInTheDocument();
    expect(within(panel).getByText('M01 → M02')).toBeInTheDocument();
    expect(within(panel).queryByText('Something went wrong')).not.toBeInTheDocument();
  }, 20_000);
});

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SOCKET_EVENTS as E } from '@factoryflow/shared';
import { PLANT_ID, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { serverEmit } from '../test/fakeSocket.js';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE = id(500);
const manager = makeUser('plantManager');
const operator = makeUser('operator');
const qc = makeUser('qcInspector');
const admin = makeUser('admin');

const figures = (over = {}) => ({
  shifts: 21,
  plannedMin: 10_080,
  runMin: 9_500,
  downtimeMin: 580,
  totalCount: 420_000,
  goodCount: 412_000,
  availability: 0.9425,
  performance: 0.884,
  quality: 0.981,
  oee: 0.8174,
  ...over,
});
const oeeBody = (over = {}) => ({
  from: '2026-11-01',
  to: '2026-11-30',
  lineId: null,
  totals: figures(),
  previous: figures({ oee: 0.8, shifts: 90 }),
  target: 0.85,
  byShift: [
    { shift: 'A', ...figures({ shifts: 7, oee: 0.84 }) },
    { shift: 'C', ...figures({ shifts: 7, oee: 0.78 }) },
  ],
  byLine: [{ lineId: LINE, name: 'Line A', ...figures() }],
  byDay: [
    { day: '2026-11-28', ...figures({ shifts: 3 }), rollingOee: 0.81 },
    { day: '2026-11-29', ...figures({ shifts: 3 }), rollingOee: 0.82 },
  ],
  downtime: [
    { reason: 'minorStop', minutes: 300, events: 21 },
    { reason: 'breakdown', minutes: 200, events: 3 },
  ],
  rejects: [
    { reason: 'labelOffsetMm', count: 4000, share: 0.5, cumulativeShare: 0.5 },
    { reason: 'fillMl', count: 3000, share: 0.375, cumulativeShare: 0.875 },
    { reason: 'seal', count: 1000, share: 0.125, cumulativeShare: 1 },
  ],
  distribution: [
    { min: 0.7, max: 0.75, shifts: 2 },
    { min: 0.85, max: 0.9, shifts: 5 },
  ],
  worst: [
    {
      id: id(1),
      day: '2026-11-21',
      shift: 'B',
      lineName: 'Line A',
      oee: 0.654,
      availability: 0.72,
      performance: 0.9,
      quality: 0.99,
      downtimeMin: 134,
    },
  ],
  ...over,
});
const log = (over = {}) => ({
  id: id(900),
  plantId: PLANT_ID,
  lineId: LINE,
  lineName: 'Line A',
  day: '2026-11-29',
  shift: 'B',
  productId: id(300),
  productName: 'Mango Juice 500 ml',
  plannedMin: 480,
  downtimeMin: 20,
  totalCount: 20_000,
  goodCount: 19_600,
  availability: 0.958,
  performance: 0.87,
  quality: 0.98,
  oee: 0.817,
  version: 1,
  downtime: [{ reason: 'minorStop', minutes: 20, note: '', workOrderId: null }],
  rejects: [{ reason: 'labelOffsetMm', count: 400 }],
  notes: '',
  ...over,
});
const draft = (over = {}) => ({
  lineId: LINE,
  lineName: 'Line A',
  day: '2026-11-29',
  shift: 'B',
  start: '2026-11-29T08:30:00.000Z',
  end: '2026-11-29T16:30:00.000Z',
  plannedMin: 480,
  idealRatePerMin: 50,
  productId: id(300),
  productName: 'Mango Juice 500 ml',
  downtime: [{ reason: 'breakdown', minutes: 60, note: 'WO-2026-0001 M02', workOrderId: id(801) }],
  rejects: [{ reason: 'labelOffsetMm', count: 2 }],
  qc: { inspected: 3, rework: 1, scrap: 1 },
  existing: null,
  ...over,
});
const SHIFTS = [
  { name: 'A', start: '06:00', end: '14:00' },
  { name: 'B', start: '14:00', end: '22:00' },
  { name: 'C', start: '22:00', end: '06:00' },
];
const base = (over = {}) => ({
  'GET /plants': {
    data: [{ id: PLANT_ID, name: 'Bengaluru Plant 1', timezone: 'Asia/Kolkata', shifts: SHIFTS }],
    nextCursor: null,
  },
  'GET /lines': { data: [{ id: LINE, name: 'Line A' }], nextCursor: null },
  'GET /products': { data: [{ id: id(300), name: 'Mango Juice 500 ml' }], nextCursor: null },
  'GET /analytics/oee': oeeBody(),
  'GET /production-logs': { data: [log()], nextCursor: null },
  'GET /production-logs/draft': { draft: draft() },
  ...over,
});

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:report');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('OEE analytics', () => {
  test('rings, trend, Pareto, shifts and the shift log for the period', async () => {
    const api = mockApi(base(), { user: manager });
    const { router } = renderApp('/oee-analytics');
    // The first test also loads the page chunk and the chart library: allow it more time.
    const rings = await screen.findByRole(
      'img',
      { name: 'OEE 81.7%: availability 94.3% × performance 88.4% × quality 98.1%' },
      { timeout: 20_000 },
    );
    expect(rings).toBeInTheDocument();
    expect(screen.getByText('+1.7 pts')).toBeInTheDocument();
    // Below target: the number is an alert.
    expect(within(rings).getByText('81.7%')).toHaveClass('text-bottleneck');
    const pareto = screen.getByRole('table', { name: 'Rejects by failed check' });
    expect(within(pareto).getByText('Label position')).toBeInTheDocument();
    expect(within(pareto).getByText('87.5%')).toBeInTheDocument();
    // Details sit in tabs under the headline row: Losses first, then Shifts and Shift log.
    expect(screen.getByRole('tab', { name: 'Losses' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('table', { name: 'OEE by shift' })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Shifts' }));
    expect(router.state.location.search).toBe('?view=shifts');
    const byShift = screen.getByRole('table', { name: 'OEE by shift' });
    expect(within(byShift).getByText('78.0%')).toBeInTheDocument();
    const worst = screen.getByRole('table', { name: 'The five lowest OEE shifts' });
    expect(within(worst).getByText('134 min')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Shift log' }));
    expect(await screen.findByRole('table', { name: 'Shift logs' })).toBeInTheDocument();
    // 30 days by default, all lines.
    const q = api.calls('GET /analytics/oee')[0].url.searchParams;
    expect(q.get('lineId')).toBeNull();
    const days = (Date.parse(q.get('to')) - Date.parse(q.get('from'))) / 86_400_000 + 1;
    expect(days).toBe(30);
    // The first test loads the page chunk and Recharts, which can take more than 5 s under load.
  }, 30_000);

  test('the shift log shows the latest 10 shifts, with "Show all" for the period', async () => {
    const logs = Array.from({ length: 14 }, (_, i) =>
      log({ id: id(900 + i), day: `2026-11-${String(29 - i).padStart(2, '0')}`, shift: 'A' }),
    );
    mockApi(base({ 'GET /production-logs': { data: logs, nextCursor: null } }), {
      user: manager,
    });
    const user = userEvent.setup();
    renderApp('/oee-analytics?view=log');
    // The log moves into its tab once the OEE figures load: wait for that.
    await screen.findByRole('tab', { name: 'Shift log', selected: true });
    const table = await screen.findByRole('table', { name: 'Shift logs' });
    const dataRows = () => within(table).getAllByRole('row').slice(1);
    expect(await within(table).findByText('2026-11-29')).toBeInTheDocument();
    expect(dataRows()).toHaveLength(10);
    expect(within(table).queryByText('2026-11-16')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all 14 shifts' }));
    expect(dataRows()).toHaveLength(14);
    expect(within(table).getByText('2026-11-16')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show latest 10' }));
    expect(dataRows()).toHaveLength(10);
  });

  test('a short shift log has no "Show all" button', async () => {
    mockApi(base(), { user: manager });
    renderApp('/oee-analytics?view=log');
    await screen.findByRole('table', { name: 'Shift logs' });
    expect(screen.queryByRole('button', { name: /^Show all/ })).not.toBeInTheDocument();
  });

  test('period and line filters ask the server again and stay in the URL', async () => {
    const api = mockApi(base(), { user: manager });
    const user = userEvent.setup();
    const { router } = renderApp('/oee-analytics');
    await screen.findByRole('table', { name: 'Rejects by failed check' });
    await user.click(screen.getByRole('button', { name: '7 days' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Line' }), LINE);
    await waitFor(() => {
      const q = api.calls('GET /analytics/oee').at(-1).url.searchParams;
      expect(q.get('lineId')).toBe(LINE);
      expect((Date.parse(q.get('to')) - Date.parse(q.get('from'))) / 86_400_000 + 1).toBe(7);
    });
    expect(router.state.location.search).toBe(`?days=7&line=${LINE}`);
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('an empty period invites a shift log; QC inspectors only read', async () => {
    mockApi(base({ 'GET /analytics/oee': oeeBody({ totals: figures({ shifts: 0, oee: 0 }) }) }), {
      user: operator,
    });
    renderApp('/oee-analytics');
    expect(await screen.findByText('No shifts logged in this period')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Log shift output' })).toHaveLength(2);
  });

  test('QC inspectors see OEE but cannot log or correct shifts', async () => {
    mockApi(base(), { user: qc });
    renderApp('/oee-analytics?view=log');
    await screen.findByRole('table', { name: 'Shift logs' });
    expect(screen.queryByRole('button', { name: 'Log shift output' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Correct / })).not.toBeInTheDocument();
  });

  test('logging a shift: the draft prefills downtime and rejects; the preview shows its OEE', async () => {
    const api = mockApi(
      base({ 'POST /production-logs': ({ body }) => ({ log: log({ ...body, oee: 0.7 }) }) }),
      { user: operator },
    );
    const user = userEvent.setup();
    renderApp('/oee-analytics');
    await user.click(await screen.findByRole('button', { name: 'Log shift output' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log shift output' });
    const form = await within(dialog).findByRole('form', { name: 'Shift output' });
    expect(within(form).getByLabelText('Stop 1 reason')).toHaveValue('breakdown');
    expect(within(form).getByLabelText('Minutes')).toHaveValue(60);
    expect(within(form).getByLabelText('Reject 1 check')).toHaveValue('labelOffsetMm');
    expect(within(form).getByText(/QC inspected 3 units/)).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/Units made/), '19200');
    await user.type(within(form).getByLabelText(/Good units/), '19000');
    // 420 of 480 min running; 19,200 of 21,000 possible; 19,000 of 19,200 good.
    expect(within(form).getByText(/A 87.5% × P 91.4% × Q 99.0% = OEE 79.2%/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Log shift' }));
    await waitFor(() => expect(api.calls('POST /production-logs')).toHaveLength(1));
    const sent = api.calls('POST /production-logs')[0].body;
    expect(sent).toMatchObject({
      lineId: LINE,
      totalCount: 19_200,
      goodCount: 19_000,
      productId: id(300),
      downtime: [
        { reason: 'breakdown', minutes: 60, note: 'WO-2026-0001 M02', workOrderId: id(801) },
      ],
      rejects: [{ reason: 'labelOffsetMm', count: 2 }],
    });
    expect(sent.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await screen.findByText(/^Logged Line A shift/)).toBeInTheDocument();
  });

  test('good units above units made are refused before sending', async () => {
    const api = mockApi(base(), { user: operator });
    const user = userEvent.setup();
    renderApp('/oee-analytics');
    await user.click(await screen.findByRole('button', { name: 'Log shift output' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log shift output' });
    const form = await within(dialog).findByRole('form', { name: 'Shift output' });
    await user.type(within(form).getByLabelText(/Units made/), '100');
    await user.type(within(form).getByLabelText(/Good units/), '101');
    await user.click(within(dialog).getByRole('button', { name: 'Log shift' }));
    expect(
      await within(form).findByText('Good units cannot be more than the units made'),
    ).toBeInTheDocument();
    expect(api.calls('POST /production-logs')).toHaveLength(0);
  });

  test('correcting a logged shift sends its version', async () => {
    const api = mockApi(
      base({
        'GET /production-logs/draft': { draft: draft({ existing: log() }) },
        'PATCH /production-logs/:id': ({ body }) => ({ log: log({ ...body, version: 2 }) }),
      }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/oee-analytics?view=log');
    await user.click(
      await screen.findByRole('button', { name: 'Correct Line A shift B of 2026-11-29' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Log shift output' });
    expect(await within(dialog).findByText(/already logged \(OEE 81.7%\)/)).toBeInTheDocument();
    const good = within(dialog).getByLabelText(/Good units/);
    expect(good).toHaveValue(19_600);
    await user.clear(good);
    await user.type(good, '19700');
    await user.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(api.calls('PATCH /production-logs/:id')).toHaveLength(1));
    const call = api.calls('PATCH /production-logs/:id')[0];
    expect(call.path).toBe(`/production-logs/${id(900)}`);
    expect(call.body).toMatchObject({ version: 1, goodCount: 19_700, totalCount: 20_000 });
  });

  test('export as PDF makes a report and downloads it', async () => {
    const report = {
      id: id(600),
      type: 'oee',
      format: 'pdf',
      title: 'OEE and quality',
      fileName: 'oee-plant-2026-11-01-to-2026-11-30.pdf',
      size: 4096,
    };
    const api = mockApi(
      base({
        'POST /reports': { report },
        'GET /reports/:id/download': () =>
          new Response('%PDF-1.4', { status: 200, headers: { 'Content-Type': 'application/pdf' } }),
      }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/oee-analytics');
    await screen.findByRole('table', { name: 'Rejects by failed check' });
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(await screen.findByRole('menuitem', { name: 'PDF' }));
    expect(await screen.findByText(`${report.fileName} downloaded`)).toBeInTheDocument();
    expect(api.calls('POST /reports')[0].body).toMatchObject({
      type: 'oee',
      format: 'pdf',
      lineId: null,
    });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  test('a shift logged elsewhere refreshes the figures live', async () => {
    const api = mockApi(base(), { user: manager });
    renderApp('/oee-analytics');
    await screen.findByRole('table', { name: 'Rejects by failed check' });
    const before = api.calls('GET /analytics/oee').length;
    act(() => serverEmit(E.PRODUCTION_LOGGED, { log: log() }));
    await waitFor(() => expect(api.calls('GET /analytics/oee').length).toBe(before + 1));
  });
});

describe('reports', () => {
  const report = (n, over = {}) => ({
    id: id(600 + n),
    type: 'oee',
    format: 'pdf',
    title: `OEE and quality, Line A, week ${n}`,
    fileName: `oee-week-${n}.pdf`,
    contentType: 'application/pdf',
    size: 12_288,
    source: 'manual',
    emailedTo: [],
    createdBy: { id: manager.id, name: 'Meera Manager' },
    createdAt: '2026-11-30T05:00:00.000Z',
    ...over,
  });

  test('lists reports; a new one is created and downloaded', async () => {
    const api = mockApi(
      base({
        'GET /reports': {
          data: [
            report(1, {
              source: 'schedule',
              emailedTo: ['manager@factoryflow.local'],
              format: 'xlsx',
              fileName: 'w1.xlsx',
            }),
            report(2),
          ],
          nextCursor: null,
        },
        'POST /reports': ({ body }) => ({ report: report(3, { ...body, fileName: 'new.xlsx' }) }),
        'GET /reports/:id/download': () => new Response('x', { status: 200 }),
      }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/reports');
    const table = await screen.findByRole('table', { name: 'Reports' });
    expect(await within(table).findByText('Weekly email', { exact: false })).toBeInTheDocument();
    expect(within(table).getByText('· sent to 1')).toBeInTheDocument();
    expect(within(table).getByText('Excel')).toBeInTheDocument();
    expect(within(table).getAllByText('12 KB')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'New report' }));
    const dialog = await screen.findByRole('dialog', { name: 'New report' });
    await user.selectOptions(within(dialog).getByLabelText('Report'), 'maintenance');
    await user.selectOptions(within(dialog).getByLabelText('Format'), 'xlsx');
    await user.click(within(dialog).getByRole('button', { name: 'Create report' }));
    await waitFor(() => expect(api.calls('POST /reports')).toHaveLength(1));
    expect(api.calls('POST /reports')[0].body).toMatchObject({
      type: 'maintenance',
      format: 'xlsx',
      lineId: null,
    });
    await waitFor(() => expect(api.calls('GET /reports/:id/download')).toHaveLength(1));
    expect(api.calls('GET /reports/:id/download')[0].path).toBe(`/reports/${id(603)}/download`);
  });

  test('the weekly email can be sent now by managers, not operators', async () => {
    const api = mockApi(
      base({
        'GET /reports': { data: [], nextCursor: null },
        'POST /reports/weekly/send': {
          sent: [
            {
              plantId: PLANT_ID,
              period: { from: '2026-11-23', to: '2026-11-29' },
              emailedTo: ['manager@factoryflow.local'],
              reports: [],
            },
          ],
        },
      }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/reports');
    expect(await screen.findByText('No reports yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Email weekly report now' }));
    expect(await screen.findByText('Weekly report sent to 1 plant manager')).toBeInTheDocument();
    expect(api.calls('POST /reports/weekly/send')).toHaveLength(1);
  });

  test('operators make reports but do not send the weekly email', async () => {
    mockApi(base({ 'GET /reports': { data: [], nextCursor: null } }), { user: operator });
    renderApp('/reports');
    expect(await screen.findByText('No reports yet')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Email weekly report now' }),
    ).not.toBeInTheDocument();
  });
});

describe('audit log', () => {
  const entry = (n, over = {}) => ({
    id: id(1000 + n),
    at: `2026-11-2${n}T10:00:00.000Z`,
    action: 'line.update',
    entityType: 'line',
    entityId: LINE,
    summary: `Change ${n}`,
    before: { name: 'Bottling', speed: 50 },
    after: { name: 'Juice', speed: 50 },
    user: { id: admin.id, name: 'Asha Admin', email: admin.email, role: 'admin' },
    plant: { id: PLANT_ID, name: 'Bengaluru Plant 1' },
    requestId: 'req-1',
    ip: '127.0.0.1',
    ...over,
  });
  const facets = {
    actions: ['line.update', 'user.invite'],
    entityTypes: ['line', 'user'],
    users: [{ id: admin.id, name: 'Asha Admin' }],
  };

  test('newest first; search, filters and load more go to the server', async () => {
    const api = mockApi(
      {
        'GET /audit/facets': facets,
        'GET /audit': ({ url }) =>
          url.searchParams.get('cursor')
            ? { data: [entry(1)], nextCursor: null }
            : url.searchParams.get('q') === 'juice'
              ? { data: [entry(3, { summary: 'Renamed to Juice' })], nextCursor: null }
              : { data: [entry(3), entry(2)], nextCursor: 'next-1' },
      },
      { user: admin },
    );
    const user = userEvent.setup();
    renderApp('/admin/audit');
    const table = await screen.findByRole('table', { name: 'Audit log' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(4));
    expect(api.calls('GET /audit').at(-1).url.searchParams.get('cursor')).toBe('next-1');
    expect(screen.getByText('3 changes shown, newest first')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'juice');
    expect(await screen.findByText('Renamed to Juice')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Action' }), 'line.update');
    await waitFor(() => {
      const q = api.calls('GET /audit').at(-1).url.searchParams;
      expect(q.get('q')).toBe('juice');
      expect(q.get('action')).toBe('line.update');
    });
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    // The unfiltered list is back (from the cache) and the search box is empty.
    expect(await screen.findByText('Change 2')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  test('an entry opens with its before/after diff', async () => {
    mockApi(
      { 'GET /audit/facets': facets, 'GET /audit': { data: [entry(3)], nextCursor: null } },
      { user: admin },
    );
    const user = userEvent.setup();
    renderApp('/admin/audit');
    await user.click(await screen.findByRole('button', { name: 'Change 3' }));
    const drawer = await screen.findByRole('dialog', { name: 'Change 3' });
    expect(within(drawer).getByText('line.update')).toBeInTheDocument();
    const changes = within(drawer).getByRole('table', { name: 'Changes' });
    const name = within(changes).getByText('name').closest('tr');
    expect(within(name).getByText('Bottling')).toBeInTheDocument();
    expect(within(name).getByText('Juice')).toBeInTheDocument();
    expect(name).toHaveTextContent('(changed)');
    const speed = within(changes).getByText('speed').closest('tr');
    expect(speed).not.toHaveTextContent('changed');
  });

  test('nothing matching shows an empty state', async () => {
    mockApi(
      { 'GET /audit/facets': facets, 'GET /audit': { data: [], nextCursor: null } },
      { user: manager },
    );
    renderApp('/admin/audit?q=nothing');
    expect(await screen.findByText('Nothing matches these filters')).toBeInTheDocument();
  });
});

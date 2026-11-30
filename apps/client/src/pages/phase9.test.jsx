import { afterEach, describe, expect, test } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SOCKET_EVENTS as E } from '@factoryflow/shared';
import { PLANT_ID, jsonResponse, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { currentSocket, serverEmit } from '../test/fakeSocket.js';
import { resetMemoryQueue } from '../features/qc/offlineQueue.js';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE_ID = id(500);
const BATCH_ID = id(700);
const qcUser = makeUser('qcInspector');
const manager = makeUser('plantManager');
const T = '2026-12-01T06:00:00.000Z';
const list = (data) => ({ data, nextCursor: null });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const line = {
  id: LINE_ID,
  plantId: PLANT_ID,
  name: 'Line A',
  description: '',
  version: 1,
  machineCount: 0,
  machines: [],
  updatedBy: null,
  createdAt: T,
  updatedAt: T,
};
const qc = (o = {}) => ({
  inspected: 0,
  passed: 0,
  reworked: 0,
  scrapped: 0,
  scrapCostPaise: 0,
  hold: false,
  holdAt: null,
  holdRate: null,
  ...o,
});
const product = {
  id: id(1),
  name: 'Mango Juice 500 ml',
  sku: 'MJ-500',
  type: 'liquid',
  qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
  checks: [
    { key: 'fillMl', kind: 'measure', unit: 'ml' },
    { key: 'labelOffsetMm', kind: 'measure', unit: 'mm' },
    { key: 'seal', kind: 'flag', unit: null },
    { key: 'barcode', kind: 'flag', unit: null },
  ],
};
const batchItem = (q = qc(), rejectRate = 0) => ({
  batch: {
    id: BATCH_ID,
    orderId: id(600),
    lineId: LINE_ID,
    code: 'PO-2026-0001/1',
    productId: id(1),
    productName: 'Mango Juice 500 ml',
    productType: 'liquid',
    quantity: 6000,
    dueDate: T,
    sequence: 0,
    start: T,
    end: T,
    changeoverMin: 0,
    late: false,
    status: 'planned',
    qc: q,
  },
  product,
  rejectRate,
});
const inspection = (unitId, result, extra = {}) => ({
  id: id(900 + Math.floor(Math.random() * 1000)),
  clientId: crypto.randomUUID(),
  batchId: BATCH_ID,
  batchCode: 'PO-2026-0001/1',
  unitId,
  attempt: 1,
  checks: {},
  failed: result === 'pass' ? [] : ['fillMl'],
  result,
  costPaise: 0,
  inspectedAt: T,
  inspector: { id: qcUser.id, name: 'Kavya Inspector' },
  source: 'online',
  ...extra,
});

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value });
  window.dispatchEvent(new Event(value ? 'online' : 'offline'));
}

afterEach(() => {
  resetMemoryQueue();
  setOnline(true);
});

const station = (overrides = {}) => ({
  'GET /lines': list([line]),
  'GET /qc/batches': { data: [batchItem()] },
  'GET /qc/inspections': list([]),
  ...overrides,
});

describe('QC station', () => {
  test('judges the unit as it is entered and records it with a fresh clientId', async () => {
    const api = mockApi(
      station({
        'POST /qc/inspections': ({ body }) =>
          jsonResponse(
            {
              status: 'created',
              inspection: inspection(body.unitId, 'rework'),
              batch: batchItem(qc({ inspected: 1, reworked: 1 })).batch,
              rejectRate: 1,
            },
            201,
          ),
      }),
      { user: qcUser },
    );
    const user = userEvent.setup();
    renderApp('/qc-station');
    const form = await screen.findByRole('form', { name: 'Inspection' });
    expect(within(form).getByLabelText('Unit ID')).toHaveValue('U-0001');
    expect(within(form).getByRole('spinbutton', { name: /Fill volume/ })).toHaveValue(502.5);
    expect(within(form).getByRole('status')).toHaveTextContent('Passes all checks');

    const fill = within(form).getByRole('spinbutton', { name: /Fill volume/ });
    await user.clear(fill);
    await user.type(fill, '490');
    await user.click(
      within(within(form).getByRole('radiogroup', { name: 'Seal' })).getByRole('radio', {
        name: 'Fail',
      }),
    );
    expect(within(form).getByRole('status')).toHaveTextContent(
      'Fails: goes to rework (Fill volume, Seal)',
    );

    await user.click(within(form).getByRole('button', { name: 'Record inspection' }));
    await waitFor(() => expect(api.calls('POST /qc/inspections')).toHaveLength(1));
    const body = api.calls('POST /qc/inspections')[0].body;
    expect(body).toMatchObject({
      batchId: BATCH_ID,
      unitId: 'U-0001',
      values: { fillMl: 490, labelOffsetMm: 0, seal: false, barcode: true },
    });
    expect(body.clientId).toMatch(UUID);
    expect(await screen.findByText('U-0001: rework')).toBeInTheDocument();
    expect(within(form).getByLabelText('Unit ID')).toHaveValue('U-0002');
  });

  test('offline: inspections wait in the queue and sync when the connection returns', async () => {
    const api = mockApi(
      station({
        'POST /qc/inspections/sync': ({ body }) => ({
          results: body.inspections.map((i) => ({
            clientId: i.clientId,
            status: 'created',
            inspection: inspection(i.unitId, 'pass'),
          })),
        }),
      }),
      { user: qcUser },
    );
    const user = userEvent.setup();
    renderApp('/qc-station');
    const form = await screen.findByRole('form', { name: 'Inspection' });
    act(() => setOnline(false));
    expect(await screen.findByText('Offline')).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Record inspection' }));
    await user.click(within(form).getByRole('button', { name: 'Record inspection' }));
    // The header count, plus one tag per queued unit in the recent list.
    await waitFor(() => expect(screen.getAllByText('waiting to sync')).toHaveLength(3));
    expect(screen.getAllByText('waiting to sync')[0].parentElement).toHaveTextContent(
      '2 waiting to sync',
    );
    expect(api.calls('POST /qc/inspections')).toHaveLength(0);
    // The queued units show in the recent list, judged locally.
    const recent = screen.getByRole('list', { name: 'Recent inspections' });
    expect(within(recent).getAllByText('waiting to sync')).toHaveLength(2);

    act(() => setOnline(true));
    await waitFor(() => expect(api.calls('POST /qc/inspections/sync')).toHaveLength(1));
    const sent = api.calls('POST /qc/inspections/sync')[0].body.inspections;
    expect(sent.map((i) => i.unitId)).toEqual(['U-0001', 'U-0002']);
    expect(sent.every((i) => UUID.test(i.clientId) && !('queuedAt' in i))).toBe(true);
    await waitFor(() => expect(screen.queryByText('waiting to sync')).toBeNull());
  });

  test('a failed request queues the inspection; a refused sync is shown', async () => {
    let syncs = 0;
    const api = mockApi(
      station({
        'POST /qc/inspections': () => Promise.reject(new TypeError('Failed to fetch')),
        'POST /qc/inspections/sync': ({ body }) => {
          syncs += 1;
          return {
            results: body.inspections.map((i) => ({
              clientId: i.clientId,
              status: 'rejected',
              error: `Unit ${i.unitId} has already passed`,
            })),
          };
        },
      }),
      { user: qcUser },
    );
    const user = userEvent.setup();
    renderApp('/qc-station');
    const form = await screen.findByRole('form', { name: 'Inspection' });
    await user.click(within(form).getByRole('button', { name: 'Record inspection' }));
    await waitFor(() => expect(syncs).toBe(1));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'U-0001: Unit U-0001 has already passed',
    );
    expect(api.calls('POST /qc/inspections')).toHaveLength(1);
  });

  test('a batch on QC hold, released at the station by an admin; Kannada labels', async () => {
    const api = mockApi(
      station({
        'GET /qc/batches': {
          data: [
            batchItem(
              qc({ inspected: 20, passed: 18, reworked: 2, hold: true, holdRate: 0.1 }),
              0.1,
            ),
          ],
        },
        'POST /qc/batches/:batchId/release-hold': { batch: batchItem().batch },
      }),
      { user: makeUser('admin') },
    );
    const user = userEvent.setup();
    renderApp('/qc-station');
    const hold = await screen.findByText(/QC hold: reject rate above the limit/);
    expect(hold.closest('[role="alert"]')).toHaveTextContent('10.0% > 5.0%');
    expect(screen.getByRole('meter', { name: 'Reject rate' })).toHaveAttribute(
      'aria-valuenow',
      '10',
    );
    await user.click(screen.getByRole('button', { name: 'Release hold' }));
    await waitFor(() =>
      expect(api.calls('POST /qc/batches/:batchId/release-hold')).toHaveLength(1),
    );

    await user.click(screen.getByRole('button', { name: 'ಕನ್ನಡ' }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'ಗುಣಮಟ್ಟ ತಪಾಸಣೆ ಕೇಂದ್ರ' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ತಪಾಸಣೆ ದಾಖಲಿಸಿ' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('heading', { level: 1, name: 'QC Station' })).toBeInTheDocument();
  });

  test('units to re-inspect, and a QC hold alert arriving live', async () => {
    mockApi(
      station({
        'GET /qc/inspections': list([inspection('U-0007', 'rework'), inspection('U-0003', 'pass')]),
      }),
      { user: qcUser },
    );
    const user = userEvent.setup();
    renderApp('/qc-station');
    const form = await screen.findByRole('form', { name: 'Inspection' });
    // The suggestion follows the history once it has loaded (U-0007 is the highest so far).
    await waitFor(() => expect(within(form).getByLabelText('Unit ID')).toHaveValue('U-0008'));
    await user.click(await screen.findByRole('button', { name: 'U-0007' }));
    expect(within(form).getByLabelText('Unit ID')).toHaveValue('U-0007');
    expect(within(form).getByText('U-0007: re-inspection (attempt 2)')).toBeInTheDocument();
    fireEvent.change(within(form).getByRole('spinbutton', { name: /Fill volume/ }), {
      target: { value: '480' },
    });
    expect(within(form).getByRole('status')).toHaveTextContent('Fails again: scrapped');

    await waitFor(() => expect(currentSocket()?.connected).toBe(true));
    act(() =>
      serverEmit(E.QC_REJECT_RATE, {
        batchId: BATCH_ID,
        batchCode: 'PO-2026-0001/1',
        rate: 0.12,
        limit: 0.05,
        hold: true,
      }),
    );
    // The hold refreshes QC data; the alert itself is a notification for inspectors and managers.
    act(() =>
      serverEmit(E.NOTIFICATION_NEW, {
        notification: {
          id: 'n2',
          type: 'qc.hold',
          severity: 'critical',
          title: 'QC hold on PO-2026-0001/1',
          body: 'Reject rate 12.0% is above the 5% limit.',
          link: `/trace/${BATCH_ID}`,
          read: false,
          createdAt: T,
        },
        unread: { total: 1, info: 0, warning: 0, critical: 1 },
      }),
    );
    expect(await screen.findByText('QC hold on PO-2026-0001/1')).toBeInTheDocument();
    expect(screen.getByText('Reject rate 12.0% is above the 5% limit.')).toBeInTheDocument();
  });
});

describe('trace page', () => {
  test('order, machine path, units with rework history, packaging and a QR code', async () => {
    mockApi(
      {
        'GET /trace/:batchId': {
          batch: batchItem(qc({ inspected: 2, passed: 2, reworked: 1 })).batch,
          order: {
            id: id(600),
            code: 'PO-2026-0001',
            status: 'completed',
            quantity: 6000,
            dueDate: T,
            reservation: { status: 'consumed', at: T, lines: [] },
          },
          product: {
            id: id(1),
            name: 'Mango Juice 500 ml',
            sku: 'MJ-500',
            type: 'liquid',
            qcLimits: {},
          },
          line: { id: LINE_ID, name: 'Line A' },
          path: [
            { id: id(11), code: 'M01', name: 'Rinser', type: 'rinser' },
            { id: id(12), code: 'M02', name: 'Filler', type: 'filler' },
          ],
          qc: { ...qc({ inspected: 2, passed: 2, reworked: 1 }), rejectRate: 1 / 3 },
          units: [
            {
              unitId: 'U-0001',
              final: 'pass',
              attempts: [
                inspection('U-0001', 'rework'),
                inspection('U-0001', 'pass', { attempt: 2 }),
              ],
            },
            { unitId: 'U-0002', final: 'pass', attempts: [inspection('U-0002', 'pass')] },
          ],
          unitsTruncated: false,
          packaging: [
            {
              id: id(950),
              itemId: id(800),
              item: { sku: 'PET-500', name: 'PET bottle 500 ml' },
              type: 'consumption',
              quantity: -6000,
              reservedChange: -6000,
              stockAfter: 54000,
              reservedAfter: 0,
              createdAt: T,
            },
          ],
          shifts: [
            {
              id: id(960),
              runId: id(970),
              t: 7394,
              summary: 'Bottleneck shifted M05 → M01 at 02:03:14.',
              cause: 'changeover',
            },
          ],
        },
      },
      { user: makeUser('maintenanceTech') },
    );
    renderApp(`/trace/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'PO-2026-0001/1' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'QR code linking to the trace of PO-2026-0001/1' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Machine path' })).toHaveTextContent(
      'M01 RinserM02 Filler',
    );
    const units = screen.getByRole('table', { name: 'Inspected units' });
    const u1 = within(units).getByText('U-0001').closest('tr');
    expect(
      within(u1)
        .getAllByText(/^(rework|pass)$/)
        .map((n) => n.textContent),
    ).toEqual(['rework', 'pass']);
    expect(within(u1).getByText('fillMl')).toBeInTheDocument();
    const pack = screen.getByRole('table', { name: 'Packaging movements' });
    expect(within(pack).getByText('Consumed')).toBeInTheDocument();
    expect(within(pack).getByText('6,000')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /02:03:14 · Changeover/ })).toHaveAttribute(
      'href',
      `/bottleneck-intelligence?run=${id(970)}`,
    );
  });
});

describe('releasing a QC hold from the trace page', () => {
  test('a plant manager sees the hold and releases it', async () => {
    const held = batchItem(qc({ inspected: 20, hold: true, holdRate: 0.1 })).batch;
    const api = mockApi(
      {
        'GET /trace/:batchId': {
          batch: held,
          order: null,
          product: {
            id: id(1),
            name: 'Mango Juice 500 ml',
            sku: 'MJ-500',
            type: 'liquid',
            qcLimits: {},
          },
          line: { id: LINE_ID, name: 'Line A' },
          path: [],
          qc: { ...held.qc, rejectRate: 0.1 },
          units: [],
          unitsTruncated: false,
          packaging: [],
          shifts: [],
        },
        'POST /qc/batches/:batchId/release-hold': { batch: batchItem().batch },
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp(`/trace/${BATCH_ID}`);
    await user.click(await screen.findByRole('button', { name: 'Release hold' }));
    await waitFor(() =>
      expect(api.calls('POST /qc/batches/:batchId/release-hold')).toHaveLength(1),
    );
    expect(await screen.findByText('QC hold on PO-2026-0001/1 released')).toBeInTheDocument();
  });
});

describe('starting offline', () => {
  const offline = () => Promise.reject(new TypeError('Failed to fetch'));

  test('the last signed-in user gets their pages; the station works from what it has', async () => {
    window.localStorage.setItem(
      'ff-last-user',
      JSON.stringify({ id: qcUser.id, name: qcUser.name, role: 'qcInspector', plantId: PLANT_ID }),
    );
    mockApi({
      'POST /auth/refresh': offline,
      'GET /lines': offline,
      'GET /qc/batches': offline,
      'GET /qc/inspections': offline,
    });
    renderApp(`/qc-station?line=${LINE_ID}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'QC Station' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Sign in' })).toBeNull();
  });

  test('without a remembered user, no network means the sign-in page', async () => {
    mockApi({ 'POST /auth/refresh': offline });
    renderApp('/qc-station');
    expect(await screen.findByRole('form', { name: 'Sign in' })).toBeInTheDocument();
  });

  test('signing in remembers the user (no token); signing out forgets them', async () => {
    mockApi(station({ 'POST /auth/logout': () => jsonResponse(null, 204) }), { user: qcUser });
    const { store } = renderApp('/qc-station');
    await screen.findByRole('form', { name: 'Inspection' });
    const saved = JSON.parse(window.localStorage.getItem('ff-last-user'));
    expect(saved).toEqual({
      id: qcUser.id,
      name: qcUser.name,
      role: 'qcInspector',
      plantId: PLANT_ID,
    });
    expect(window.localStorage.getItem('ff-last-user')).not.toMatch(/access|token/i);
    const { baseApi } = await import('../store/api.js');
    await store.dispatch(baseApi.endpoints.logout.initiate());
    await waitFor(() => expect(window.localStorage.getItem('ff-last-user')).toBeNull());
  });
});

import { describe, expect, test } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SOCKET_EVENTS as E, planTimeline } from '@factoryflow/shared';
import { PLANT_ID, apiError, jsonResponse, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { currentSocket, serverEmit } from '../test/fakeSocket.js';
import { planningApi, previewMove } from '../store/planningApi.js';

const id = (n) => n.toString(16).padStart(24, '0');
const LINE_ID = id(500);
const manager = makeUser('plantManager');
const operator = makeUser('operator');
const T = '2026-12-01T06:00:00.000Z';
const list = (data) => ({ data, nextCursor: null });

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

const batch = (n, productId, productType, quantity, dueDate) => ({
  id: id(700 + n),
  orderId: id(600 + n),
  lineId: LINE_ID,
  code: `PO-2026-000${n}/1`,
  productId,
  productName: productId === id(1) ? 'Mango Juice' : 'Butter Biscuits',
  productType,
  quantity,
  dueDate,
  sequence: n - 1,
  status: 'planned',
});

function scheduleOf(batches, version = 3) {
  const changeover = { sameTypeMin: 5, crossTypeMin: 45 };
  const plan = planTimeline(batches, { start: T, ratePerHour: 3600, line: { changeover } });
  return {
    lineId: LINE_ID,
    lineName: 'Line A',
    version,
    startAt: T,
    ratePerHour: 3600,
    rateSource: 'run',
    changeover,
    batches: plan.batches,
    changeoverMin: plan.changeoverMin,
    end: plan.end,
    lateCount: plan.lateCount,
  };
}
const due = '2026-12-02T00:00:00.000Z';
const baseBatches = [
  batch(1, id(1), 'liquid', 600, due),
  batch(2, id(2), 'solid', 600, due),
  batch(3, id(1), 'liquid', 600, due),
];

const order = (n, overrides = {}) => ({
  id: id(600 + n),
  plantId: PLANT_ID,
  code: `PO-2026-000${n}`,
  product: { id: id(1), name: 'Mango Juice', sku: 'MJ-500', type: 'liquid' },
  quantity: 600,
  dueDate: due,
  priority: 'normal',
  notes: '',
  status: 'draft',
  lineId: null,
  reservation: { status: 'none', at: null, lines: [] },
  version: 1,
  createdBy: null,
  completedAt: null,
  createdAt: T,
  updatedAt: T,
  ...overrides,
});

const item = (overrides = {}) => ({
  id: id(800),
  plantId: PLANT_ID,
  sku: 'PET-500',
  name: 'PET bottle 500 ml',
  category: 'bottle',
  unit: 'pcs',
  stock: 6000,
  reserved: 1000,
  available: 5000,
  low: false,
  reorderLevel: 1500,
  reorderQty: 4000,
  unitCostPaise: 350,
  supplier: 'Polypack',
  usage: [{ productId: id(1), perUnit: 1 }],
  version: 1,
  createdAt: T,
  updatedAt: T,
  ...overrides,
});

describe('schedule maths on the client', () => {
  test('previewMove re-times the batches the way the server does', () => {
    const s = scheduleOf(baseBatches);
    expect(s.changeoverMin).toBe(90);
    const moved = previewMove(s, id(703), 1);
    expect(moved.batches.map((b) => b.code)).toEqual([
      'PO-2026-0001/1',
      'PO-2026-0003/1',
      'PO-2026-0002/1',
    ]);
    expect(moved.changeoverMin).toBe(45);
    expect(new Date(moved.end) < new Date(s.end)).toBe(true);
  });
});

describe('orders and schedule', () => {
  test('the Gantt board, totals and cutting changovers', async () => {
    const api = mockApi(
      {
        'GET /lines': list([line]),
        'GET /schedules/:lineId': { schedule: scheduleOf(baseBatches) },
        'GET /orders': list([
          order(1, { status: 'scheduled', reservation: { status: 'reserved', at: T, lines: [] } }),
        ]),
        'POST /schedules/:lineId/resequence': () => {
          const s = scheduleOf([baseBatches[0], baseBatches[2], baseBatches[1]], 4);
          return { schedule: s, before: { changeoverMin: 90, lateCount: 0 } };
        },
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/orders-schedule');
    const board = await screen.findByRole('list', { name: 'Schedule' });
    const rows = within(board).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveAccessibleName(
      /PO-2026-0002\/1, Butter Biscuits, 600 units, .* after a 45 minute changeover/,
    );
    expect(within(rows[0]).getByText('Packaging')).toBeInTheDocument();
    const tile = (label) => screen.getByText(label, { exact: true }).parentElement;
    expect(tile('Changeover time')).toHaveTextContent('1 h 30 min');
    expect(tile('Line rate')).toHaveTextContent('3,600');

    await user.click(screen.getByRole('button', { name: 'Cut changeovers' }));
    await waitFor(() => expect(api.calls('POST /schedules/:lineId/resequence')).toHaveLength(1));
    expect(api.calls('POST /schedules/:lineId/resequence')[0].body).toEqual({ version: 3 });
    expect(await screen.findByText('Changeovers cut')).toBeInTheDocument();
    expect(screen.getByText(/1 h 30 min → 45 min/)).toBeInTheDocument();
    await waitFor(() => expect(tile('Changeover time')).toHaveTextContent('45 min'));
  });

  test('moving a batch is optimistic and rolls back to theirs on a 409', async () => {
    let respond;
    mockApi(
      {
        'GET /lines': list([line]),
        'GET /schedules/:lineId': { schedule: scheduleOf(baseBatches) },
        'GET /orders': list([]),
        'POST /schedules/:lineId/move': () => new Promise((r) => (respond = r)),
      },
      { user: manager },
    );
    const { store } = renderApp('/orders-schedule');
    await screen.findByRole('list', { name: 'Schedule' });
    const pending = store.dispatch(
      planningApi.endpoints.moveBatch.initiate({
        lineId: LINE_ID,
        version: 3,
        batchId: id(703),
        toIndex: 1,
      }),
    );
    const codes = () =>
      within(screen.getByRole('list', { name: 'Schedule' }))
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label').split(',')[0]);
    await waitFor(() =>
      expect(codes()).toEqual(['1. PO-2026-0001/1', '2. PO-2026-0003/1', '3. PO-2026-0002/1']),
    );
    const theirs = scheduleOf([baseBatches[1], baseBatches[0], baseBatches[2]], 4);
    respond(
      jsonResponse(
        { error: { code: 'CONFLICT', message: 'changed', details: { current: theirs } } },
        409,
      ),
    );
    await pending;
    await waitFor(() =>
      expect(codes()).toEqual(['1. PO-2026-0002/1', '2. PO-2026-0001/1', '3. PO-2026-0003/1']),
    );
  });

  test('creating an order, and a reservation shortage lists the short items', async () => {
    const api = mockApi(
      {
        'GET /lines': list([line]),
        'GET /schedules/:lineId': { schedule: scheduleOf([]) },
        'GET /orders': list([order(1)]),
        'GET /products': list([{ id: id(1), name: 'Mango Juice', sku: 'MJ-500', type: 'liquid' }]),
        'POST /orders': ({ body }) =>
          jsonResponse({ order: order(2, { quantity: body.quantity }) }, 201),
        'POST /orders/:id/reserve': () =>
          jsonResponse(
            {
              error: {
                code: 'CONFLICT',
                message: 'Not enough packaging',
                details: {
                  shortages: [
                    {
                      itemId: id(800),
                      sku: 'BOX-24',
                      name: 'Carton, 24 bottles',
                      need: 25,
                      available: 10,
                    },
                  ],
                },
              },
            },
            409,
          ),
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/orders-schedule?tab=orders');
    const table = await screen.findByRole('table', { name: 'Production orders' });
    await within(table).findByText('PO-2026-0001');

    await user.click(screen.getByRole('button', { name: 'New order' }));
    const dialog = await screen.findByRole('dialog', { name: 'New production order' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /^Product/ }), id(1));
    const qty = within(dialog).getByLabelText(/Quantity/);
    await user.clear(qty);
    await user.type(qty, '2400');
    await user.click(within(dialog).getByRole('button', { name: 'Create order' }));
    await waitFor(() => expect(api.calls('POST /orders')).toHaveLength(1));
    expect(api.calls('POST /orders')[0].body).toMatchObject({
      productId: id(1),
      quantity: 2400,
      priority: 'normal',
    });
    expect(api.calls('POST /orders')[0].body.dueDate).toMatch(/T18:00:00.000Z$/);

    await user.click(within(table).getByRole('button', { name: 'Reserve packaging' }));
    const shortage = await screen.findByRole('dialog', { name: 'Not enough packaging' });
    expect(within(shortage).getByText('Carton, 24 bottles')).toBeInTheDocument();
    expect(within(shortage).getByText('25')).toBeInTheDocument();
  });

  test('managers get a drag handle per batch; operators have no access to planning', async () => {
    mockApi(
      {
        'GET /lines': list([line]),
        'GET /schedules/:lineId': { schedule: scheduleOf(baseBatches) },
        'GET /orders': list([]),
      },
      { user: makeUser('admin') },
    );
    const first = renderApp('/orders-schedule');
    expect(await screen.findAllByRole('button', { name: /^Move PO-/ })).toHaveLength(3);
    first.unmount();
    mockApi(
      {
        'GET /lines': list([line]),
        'GET /schedules/:lineId': { schedule: scheduleOf(baseBatches) },
        'GET /orders': list([]),
      },
      { user: operator },
    );
    renderApp('/orders-schedule');
    expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeInTheDocument();
  });
});

describe('inventory', () => {
  test('stock bars, the reorder list, receiving stock and the ledger', async () => {
    const low = item({
      id: id(801),
      sku: 'PCH-1KG',
      name: 'Pouch 1 kg',
      category: 'pouch',
      stock: 4000,
      reserved: 0,
      available: 4000,
      low: true,
      reorderLevel: 5000,
      reorderQty: 20000,
      unitCostPaise: 450,
    });
    const api = mockApi(
      {
        'GET /inventory': list([item(), low]),
        'GET /inventory/reorder-list': {
          data: [{ item: low, suggestedQty: 20000, costPaise: 9_000_000 }],
          totalCostPaise: 9_000_000,
        },
        'POST /inventory/:id/receipts': ({ body }) =>
          jsonResponse({ item: item({ stock: 6000 + body.quantity }) }, 201),
        'GET /stock-movements': list([
          {
            id: id(900),
            itemId: id(800),
            item: { sku: 'PET-500', name: 'PET bottle 500 ml' },
            orderId: null,
            orderCode: 'PO-2026-0001',
            type: 'reservation',
            quantity: 0,
            reservedChange: 1000,
            stockAfter: 6000,
            reservedAfter: 1000,
            note: 'Reserved for PO-2026-0001',
            by: null,
            createdAt: T,
          },
        ]),
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/inventory');
    const table = await screen.findByRole('table', { name: 'Packaging stock' });
    await within(table).findByText('PET bottle 500 ml');
    expect(
      within(table).getByRole('img', {
        name: 'PET bottle 500 ml: 5,000 available, 1,000 reserved, reorder at 1,500',
      }),
    ).toBeInTheDocument();
    expect(within(table).getByText('Reorder')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Reorder list/ })).toHaveTextContent('1');

    const petRow = within(table).getByText('PET bottle 500 ml').closest('tr');
    await user.click(within(petRow).getByRole('button', { name: 'Receive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Receive PET bottle 500 ml' });
    const qty = within(dialog).getByLabelText(/Quantity/);
    await user.clear(qty);
    await user.type(qty, '2500');
    await user.click(within(dialog).getByRole('button', { name: 'Receive' }));
    await waitFor(() => expect(api.calls('POST /inventory/:id/receipts')).toHaveLength(1));
    expect(api.calls('POST /inventory/:id/receipts')[0].body).toEqual({ quantity: 2500, note: '' });

    await user.click(screen.getByRole('tab', { name: /Reorder list/ }));
    const reorder = await screen.findByRole('table', { name: 'Reorder list' });
    expect(within(reorder).getByText('20,000 pcs')).toBeInTheDocument();
    expect(screen.getByText('Total').parentElement).toHaveTextContent('₹90,000.00');

    await user.click(screen.getByRole('tab', { name: 'Ledger' }));
    const ledger = await screen.findByRole('table', { name: 'Stock ledger' });
    expect(await within(ledger).findByText('Reserved')).toBeInTheDocument();
    expect(within(ledger).getByText('+1,000')).toBeInTheDocument();
  });

  test('a low-stock event refreshes inventory; the alert comes as my notification', async () => {
    const api = mockApi(
      {
        'GET /inventory': list([item()]),
        'GET /inventory/reorder-list': { data: [], totalCostPaise: 0 },
      },
      { user: manager },
    );
    renderApp('/inventory');
    await screen.findByRole('table', { name: 'Packaging stock' });
    await waitFor(() => expect(currentSocket()?.connected).toBe(true));
    const before = api.calls('GET /inventory').length;
    act(() => serverEmit(E.INVENTORY_LOW_STOCK, { item: item({ available: 900, low: true }) }));
    await waitFor(() => expect(api.calls('GET /inventory').length).toBeGreaterThan(before));
    // Everyone's data refreshes; only those the alert rules name get a notification (module 17).
    expect(screen.queryByText('Low stock: PET bottle 500 ml')).toBeNull();
    act(() =>
      serverEmit(E.NOTIFICATION_NEW, {
        notification: {
          id: 'n1',
          type: 'inventory.lowStock',
          severity: 'warning',
          title: 'Low stock: PET bottle 500 ml',
          body: '900 pcs available, reorder level 1,500.',
          link: '/inventory?tab=reorder',
          read: false,
          createdAt: '2026-12-01T06:00:00.000Z',
        },
        unread: { total: 1, info: 0, warning: 1, critical: 0 },
      }),
    );
    expect(await screen.findByText('Low stock: PET bottle 500 ml')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Notifications, 1 unread' })).toBeInTheDocument();
  });

  test('empty and error states', async () => {
    mockApi(
      {
        'GET /inventory': () => apiError(500, 'INTERNAL_ERROR', 'boom'),
        'GET /inventory/reorder-list': { data: [], totalCostPaise: 0 },
      },
      { user: manager },
    );
    renderApp('/inventory');
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});

import { describe, expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PLANT_ID, makeUser, mockApi, renderApp, renderWithProviders } from '../test/utils.jsx';
import { LinesOverview } from '../features/lines/LinesOverview.jsx';

// Three production lines everywhere: the remembered line, "All lines" and the overview.
const id = (n) => n.toString(16).padStart(24, '0');
const T = '2026-12-01T06:00:00.000Z';
const list = (data) => ({ data, nextCursor: null });
const LINES = ['Line A', 'Line B', 'Line C'].map((name, i) => ({
  id: id(500 + i),
  plantId: PLANT_ID,
  name,
  description: '',
  version: 1,
  machineCount: 0,
  bufferCount: 0,
  machines: [],
  updatedBy: null,
  createdAt: T,
  updatedAt: T,
}));
const [A, B, C] = LINES.map((l) => l.id);

const order = (n, lineId) => ({
  id: id(600 + n),
  plantId: PLANT_ID,
  code: `PO-2026-000${n}`,
  product: { id: id(1), name: 'Mango Juice', sku: 'MJ-500', type: 'liquid' },
  quantity: 600,
  dueDate: T,
  priority: 'normal',
  notes: '',
  status: lineId ? 'scheduled' : 'draft',
  lineId,
  reservation: { status: 'none', at: null, lines: [] },
  version: 1,
  createdBy: null,
  completedAt: null,
  createdAt: T,
  updatedAt: T,
});

function ordersApi(user) {
  return mockApi(
    {
      'GET /lines': list(LINES),
      'GET /orders': ({ url }) => {
        const lineId = url.searchParams.get('lineId');
        const all = [order(1, A), order(2, B), order(3, null)];
        return list(lineId ? all.filter((o) => o.lineId === lineId || !o.lineId) : all);
      },
    },
    { user },
  );
}

describe('the selected line', () => {
  test('opens on the line the user chose last and remembers a new choice', async () => {
    const api = ordersApi(makeUser('plantManager', { preferredLineId: B }));
    const user = userEvent.setup();
    renderApp('/orders-schedule?tab=orders');

    const table = await screen.findByRole('table', { name: 'Production orders' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3));
    expect(screen.getByRole('combobox', { name: 'Line' })).toHaveValue(B);
    expect(api.calls('GET /orders').at(-1).url.searchParams.get('lineId')).toBe(B);
    // Line names in the table; a draft not on a line says so.
    expect(within(table).getByText('Line B')).toBeInTheDocument();
    expect(within(table).getByText('Not scheduled')).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Line' }), C);
    await waitFor(() => expect(api.calls('PATCH /auth/me')).toHaveLength(1));
    expect(api.calls('PATCH /auth/me')[0].body).toEqual({ preferredLineId: C });
    await waitFor(() =>
      expect(api.calls('GET /orders').at(-1).url.searchParams.get('lineId')).toBe(C),
    );
  });

  test('"All lines" aggregates orders of every line and clears the remembered line', async () => {
    const api = ordersApi(makeUser('plantManager', { preferredLineId: A }));
    const user = userEvent.setup();
    renderApp('/orders-schedule?tab=orders');
    await screen.findByRole('table', { name: 'Production orders' });
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Line' }), '');
    expect(screen.getByRole('combobox', { name: 'Line' })).toHaveValue('');
    expect(api.calls('GET /orders').some((c) => !c.url.searchParams.has('lineId'))).toBe(true);
    const table = screen.getByRole('table', { name: 'Production orders' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(4));
    expect(within(table).getByText('Line A')).toBeInTheDocument();
    expect(within(table).getByText('Line B')).toBeInTheDocument();
    expect(api.calls('PATCH /auth/me')[0].body).toEqual({ preferredLineId: null });
  });

  test('a ?line= link wins over the remembered line', async () => {
    const api = ordersApi(makeUser('plantManager', { preferredLineId: B }));
    renderApp(`/orders-schedule?tab=orders&line=${A}`);
    await screen.findByRole('table', { name: 'Production orders' });
    await waitFor(() =>
      expect(api.calls('GET /orders').at(-1).url.searchParams.get('lineId')).toBe(A),
    );
    expect(api.calls('PATCH /auth/me')).toHaveLength(0);
  });
});

describe('lines overview', () => {
  const row = (i, extra) => ({
    id: LINES[i].id,
    name: LINES[i].name,
    description: '',
    machineCount: 6,
    status: 'running',
    machinesDown: [],
    openWorkOrders: 0,
    run: { id: id(900 + i), finishedAt: T, throughputPerHour: 2400 - i * 600, output: 19000 },
    bottleneck: null,
    ...extra,
  });

  test('one card per line: status, throughput and the bottleneck with its cause', async () => {
    mockApi(
      {
        'GET /lines/overview': list([
          row(0, {
            bottleneck: {
              machineId: id(1),
              code: 'M03',
              name: 'Labeller',
              share: 0.6,
              cause: 'rework',
            },
          }),
          row(1, {
            status: 'down',
            machinesDown: [{ id: id(2), code: 'M03', name: 'Oven / Dryer' }],
            openWorkOrders: 1,
            bottleneck: {
              machineId: id(2),
              code: 'M03',
              name: 'Oven / Dryer',
              share: 0.5,
              cause: 'breakdown',
            },
          }),
          row(2, { run: null }),
        ]),
      },
      { user: makeUser('plantManager') },
    );
    const picked = [];
    const user = userEvent.setup();
    renderWithProviders(
      <LinesOverview selectedId={A} onSelect={(lineId) => picked.push(lineId)} />,
    );

    const region = await screen.findByRole('region', { name: 'Lines overview' });
    const cards = within(region).getAllByRole('button');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveAttribute('aria-pressed', 'true');
    expect(cards[0]).toHaveTextContent('Running');
    expect(cards[0]).toHaveTextContent('Labeller');
    expect(cards[0]).toHaveTextContent('Rework');
    expect(cards[0]).toHaveTextContent('60% of the shift');
    expect(cards[1]).toHaveTextContent('M03 down');
    expect(cards[1]).toHaveTextContent('Breakdown');
    expect(cards[1]).toHaveTextContent('1 open work order');
    expect(cards[2]).toHaveTextContent('No finished run yet');

    await user.click(cards[2]);
    expect(picked).toEqual([C]);
  });
});

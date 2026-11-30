import { describe, expect, test } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SOCKET_EVENTS as E } from '@factoryflow/shared';
import { PLANT_ID, jsonResponse, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { currentSocket, serverEmit } from '../test/fakeSocket.js';
import { maintenanceApi } from '../store/maintenanceApi.js';

const id = (n) => n.toString(16).padStart(24, '0');
const T = '2026-12-01T06:00:00.000Z';
const tech = makeUser('maintenanceTech');
const manager = makeUser('plantManager');

const wo = (n, overrides = {}) => ({
  id: id(800 + n),
  plantId: PLANT_ID,
  code: `WO-2026-000${n}`,
  kind: 'breakdown',
  machine: { id: id(1), code: 'M02', name: 'Filler' },
  lineId: id(500),
  title: 'M02 Filler is down',
  description: 'Nozzle jammed',
  priority: 'critical',
  status: 'open',
  assignee: null,
  dueAt: null,
  startedAt: null,
  doneAt: null,
  downtimeMin: null,
  resolution: '',
  source: { kind: 'machine-down', at: T },
  history: [{ at: T, by: null, from: null, to: 'open', note: 'Opened when the machine went down' }],
  version: 1,
  createdAt: T,
  updatedAt: T,
  ...overrides,
});
const techs = [
  { id: tech.id, name: 'Mohan Tech', assigned: 0, inProgress: 0, open: 0 },
  { id: id(901), name: 'Ravi Tech', assigned: 2, inProgress: 1, open: 3 },
];
const machines = [
  {
    id: id(1),
    code: 'M02',
    name: 'Filler',
    lineId: id(500),
    lineName: 'Line A',
    status: 'down',
    since: T,
    reason: 'Nozzle jammed',
    workOrderId: id(801),
  },
  {
    id: id(2),
    code: 'M03',
    name: 'Labeller',
    lineId: id(500),
    lineName: 'Line A',
    status: 'running',
    since: null,
    reason: '',
    workOrderId: null,
  },
];
const note = (n, overrides = {}) => ({
  id: id(700 + n),
  type: 'breakdown',
  severity: 'critical',
  title: `Breakdown: M02 Filler ${n}`,
  body: 'WO-2026-0001 opened.',
  link: `/maintenance?wo=${id(801)}`,
  read: false,
  readAt: null,
  createdAt: T,
  ...overrides,
});
const board = (overrides) => ({
  'GET /work-orders': {
    data: [
      wo(1),
      wo(2, {
        kind: 'preventive',
        priority: 'normal',
        title: 'Preventive service of M03',
        status: 'assigned',
        assignee: { id: id(901), name: 'Ravi Tech' },
      }),
    ],
    nextCursor: null,
  },
  'GET /maintenance/technicians': { data: techs },
  'GET /maintenance/machines': { data: machines },
  ...overrides,
});

describe('notifications', () => {
  test('the bell shows the unread count and the latest; opening one marks it read', async () => {
    const api = mockApi(
      {
        'GET /notifications/unread-count': {
          unread: { total: 2, info: 0, warning: 1, critical: 1 },
        },
        'GET /notifications': {
          data: [
            note(1),
            note(2, {
              severity: 'warning',
              type: 'workorder.assigned',
              title: 'WO-2026-0002 assigned to you',
              read: true,
            }),
          ],
          nextCursor: null,
          unread: { total: 1 },
        },
        'POST /notifications/:id/read': {
          notification: note(1, { read: true }),
          unread: { total: 1 },
        },
        'POST /notifications/read-all': { marked: 1, unread: { total: 0 } },
        ...board(),
      },
      { user: tech },
    );
    const user = userEvent.setup();
    renderApp('/maintenance?tab=machines');
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
    await user.click(bell);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Breakdown: M02 Filler 1')).toBeInTheDocument();
    expect(within(menu).getByText('(unread)', { exact: false })).toBeInTheDocument();
    await user.click(within(menu).getByRole('menuitem', { name: /Breakdown: M02 Filler 1/ }));
    await waitFor(() => expect(api.calls('POST /notifications/:id/read')).toHaveLength(1));
    expect(api.calls('POST /notifications/:id/read')[0].path).toBe(
      `/notifications/${id(701)}/read`,
    );
    // Its link opens the work order it is about.
    expect(await screen.findByRole('dialog', { name: /WO-2026-0001/ })).toBeInTheDocument();
  });

  test('the notification centre: unread filter and mark all read', async () => {
    const api = mockApi(
      {
        'GET /notifications/unread-count': {
          unread: { total: 1, info: 0, warning: 0, critical: 1 },
        },
        'GET /notifications': ({ url }) => ({
          data:
            url.searchParams.get('unread') === 'true'
              ? [note(1)]
              : [note(1), note(2, { read: true })],
          nextCursor: null,
          unread: { total: 1, info: 0, warning: 0, critical: 1 },
        }),
        'POST /notifications/read-all': { marked: 1, unread: { total: 0 } },
      },
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/notifications');
    const list = await screen.findByRole('list', { name: 'Your notifications' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByText(/^Critical:/)).toHaveLength(2);
    await user.click(screen.getByLabelText('Unread only'));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Your notifications' })).getAllByRole('listitem'),
      ).toHaveLength(1),
    );
    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(api.calls('POST /notifications/read-all')).toHaveLength(1));
  });

  test('a notification for me updates the bell and toasts at once', async () => {
    let unread = { total: 0, info: 0, warning: 0, critical: 0 };
    mockApi(
      {
        'GET /notifications/unread-count': () => ({ unread }),
        'GET /notifications': { data: [], nextCursor: null, unread: { total: 0 } },
        ...board(),
      },
      { user: tech },
    );
    renderApp('/maintenance?tab=machines');
    await screen.findByRole('button', { name: 'Notifications' });
    await waitFor(() => expect(currentSocket()?.connected).toBe(true));
    unread = { total: 1, info: 0, warning: 1, critical: 0 };
    act(() =>
      serverEmit(E.NOTIFICATION_NEW, {
        notification: note(5, {
          severity: 'warning',
          type: 'workorder.assigned',
          title: 'WO-2026-0005 assigned to you',
          body: 'M02 Filler: fix it',
        }),
        unread: { total: 1, info: 0, warning: 1, critical: 0 },
      }),
    );
    expect(await screen.findByText('WO-2026-0005 assigned to you')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Notifications, 1 unread' }),
    ).toBeInTheDocument();
  });
});

describe('maintenance board', () => {
  test('columns, technician load, and a move that asks for the technician first', async () => {
    let respond;
    const api = mockApi(
      board({ 'POST /work-orders/:id/move': () => new Promise((r) => (respond = r)) }),
      { user: manager },
    );
    const user = userEvent.setup();
    renderApp('/maintenance');
    const open = await screen.findByRole('region', { name: 'Open, 1' });
    expect(screen.getByRole('region', { name: 'Assigned, 1' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Technician load' })).getByText(
        '2 assigned · 1 active',
      ),
    ).toBeInTheDocument();

    await user.click(
      within(open).getByRole('button', { name: /WO-2026-0001: M02 Filler is down/ }),
    );
    const drawer = await screen.findByRole('dialog', { name: /WO-2026-0001/ });
    expect(within(drawer).getByRole('list', { name: 'History' })).toHaveTextContent(
      'Opened when the machine went down',
    );
    await user.click(within(drawer).getByRole('button', { name: 'Move to Assigned' }));
    const dialog = await screen.findByRole('dialog', { name: 'WO-2026-0001 → Assigned' });
    await user.selectOptions(within(dialog).getByLabelText('Technician'), tech.id);
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(api.calls('POST /work-orders/:id/move')).toHaveLength(1));
    expect(api.calls('POST /work-orders/:id/move')[0].body).toEqual({
      version: 1,
      status: 'assigned',
      assigneeId: tech.id,
    });
    // Optimistic: the card is in Assigned before the server answers. (The board sits behind the
    // open drawer, hence hidden: true.)
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Assigned, 2', hidden: true })).toBeInTheDocument(),
    );
    // Someone else changed it: the server's version comes back and replaces ours.
    respond(
      jsonResponse(
        {
          error: {
            code: 'CONFLICT',
            message: 'This work order was changed by someone else',
            details: {
              current: wo(1, {
                status: 'in_progress',
                version: 3,
                assignee: { id: id(901), name: 'Ravi Tech' },
              }),
            },
          },
        },
        409,
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: 'In progress, 1', hidden: true }),
      ).toBeInTheDocument(),
    );
    expect(await screen.findByText('Someone else changed this work order')).toBeInTheDocument();
  });

  test('finishing needs a resolution', async () => {
    const api = mockApi(
      board({
        'GET /work-orders': {
          data: [
            wo(1, {
              status: 'in_progress',
              assignee: { id: tech.id, name: 'Mohan Tech' },
              version: 4,
            }),
          ],
          nextCursor: null,
        },
        'POST /work-orders/:id/move': ({ body }) => ({
          workOrder: wo(1, {
            status: body.status,
            resolution: body.resolution,
            version: 5,
            downtimeMin: 42,
            doneAt: T,
            assignee: { id: tech.id, name: 'Mohan Tech' },
          }),
        }),
      }),
      { user: tech },
    );
    const user = userEvent.setup();
    renderApp(`/maintenance?wo=${id(801)}`);
    const drawer = await screen.findByRole('dialog', { name: /WO-2026-0001/ });
    await user.click(within(drawer).getByRole('button', { name: 'Move to Done' }));
    const dialog = await screen.findByRole('dialog', { name: 'WO-2026-0001 → Done' });
    expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('What was done'), 'Cleared the nozzle');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(api.calls('POST /work-orders/:id/move')).toHaveLength(1));
    expect(api.calls('POST /work-orders/:id/move')[0].body).toEqual({
      version: 4,
      status: 'done',
      resolution: 'Cleared the nozzle',
    });
    // The drawer stays on the updated work order; the board behind it has the card in Done.
    await waitFor(() => expect(within(drawer).getByText('42 min')).toBeInTheDocument());
    expect(within(drawer).getByText('Cleared the nozzle')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Done, 1', hidden: true })).toHaveTextContent(
      'down 42 min',
    );
  });

  test('a work order changed elsewhere refreshes the board live', async () => {
    const api = mockApi(board(), { user: tech });
    const { store } = renderApp('/maintenance');
    await screen.findByRole('region', { name: 'Open, 1' });
    await waitFor(() => expect(currentSocket()?.connected).toBe(true));
    const before = api.calls('GET /work-orders').length;
    act(() => serverEmit(E.WORKORDER_UPDATED, { workOrder: wo(3) }));
    await waitFor(() => expect(api.calls('GET /work-orders').length).toBeGreaterThan(before));
    void store;
    void maintenanceApi;
  });
});

describe('machines and the preventive plan', () => {
  test('machine status and reporting a breakdown', async () => {
    const api = mockApi(
      board({
        'POST /maintenance/machines/:id/breakdown': () =>
          jsonResponse({ machine: { id: id(2), status: 'down' } }, 202),
      }),
      { user: tech },
    );
    const user = userEvent.setup();
    renderApp('/maintenance?tab=machines');
    const table = await screen.findByRole('table', { name: 'Machine status' });
    // The table shows skeleton rows until the data arrives.
    const m2 = (await within(table).findByText('Filler')).closest('tr');
    expect(m2).toHaveTextContent('Down');
    expect(within(m2).queryByRole('button', { name: 'Report breakdown' })).toBeNull();
    const m3 = within(table).getByText('Labeller').closest('tr');
    await user.click(within(m3).getByRole('button', { name: 'Report breakdown' }));
    const dialog = await screen.findByRole('dialog', { name: 'Report M03 Labeller down' });
    await user.type(within(dialog).getByLabelText('What happened'), 'Label roll jammed');
    await user.click(within(dialog).getByRole('button', { name: 'Report breakdown' }));
    await waitFor(() =>
      expect(api.calls('POST /maintenance/machines/:id/breakdown')).toHaveLength(1),
    );
    expect(api.calls('POST /maintenance/machines/:id/breakdown')[0].body).toEqual({
      reason: 'Label roll jammed',
    });
    expect(await screen.findByText('M03 Labeller reported down')).toBeInTheDocument();
  });

  test('the preventive plan, and planning due services', async () => {
    const api = mockApi(
      board({
        'GET /maintenance/preventive': {
          data: [
            {
              machine: {
                id: id(1),
                code: 'M02',
                name: 'Filler',
                lineId: id(500),
                lineName: 'Line A',
              },
              mtbfMin: 3000,
              intervalDays: 2.5,
              lastPmAt: null,
              nextDueAt: '2026-11-01T00:00:00.000Z',
              overdue: true,
              openWorkOrder: null,
            },
            {
              machine: {
                id: id(2),
                code: 'M03',
                name: 'Labeller',
                lineId: id(500),
                lineName: 'Line A',
              },
              mtbfMin: 720,
              intervalDays: 1,
              lastPmAt: T,
              nextDueAt: '2030-01-01T00:00:00.000Z',
              overdue: false,
              openWorkOrder: { id: id(802), code: 'WO-2026-0002' },
            },
          ],
        },
        'POST /maintenance/preventive/plan': () =>
          jsonResponse({ created: [wo(4, { kind: 'preventive' })] }, 201),
      }),
      { user: tech },
    );
    const user = userEvent.setup();
    renderApp('/maintenance?tab=preventive');
    const table = await screen.findByRole('table', { name: 'Preventive plan' });
    // The table shows skeleton rows until the data arrives.
    const m2 = (await within(table).findByText('Filler')).closest('tr');
    expect(m2).toHaveTextContent('2.5 d');
    expect(within(m2).getByText('Overdue')).toBeInTheDocument();
    expect(within(table).getByText('WO-2026-0002')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Plan due services' }));
    await waitFor(() => expect(api.calls('POST /maintenance/preventive/plan')).toHaveLength(1));
    expect(await screen.findByText('1 preventive work order opened')).toBeInTheDocument();
  });

  test('operators cannot open maintenance', async () => {
    mockApi({}, { user: makeUser('operator') });
    renderApp('/maintenance');
    expect(await screen.findByRole('heading', { level: 1, name: 'No access' })).toBeInTheDocument();
  });
});

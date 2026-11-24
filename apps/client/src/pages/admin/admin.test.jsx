import { describe, expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PLANT_ID,
  apiError,
  jsonResponse,
  makeUser,
  mockApi,
  renderApp,
} from '../../test/utils.jsx';

const admin = makeUser('admin');
const plant = {
  id: PLANT_ID,
  name: 'Bengaluru Plant 1',
  code: 'BLR-1',
  location: 'Peenya',
  timezone: 'Asia/Kolkata',
  shifts: [{ name: 'A', start: '06:00', end: '14:00' }],
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};
const operator = makeUser('operator');
const pending = makeUser('qcInspector', { status: 'invited', name: 'Pending Person' });
const plants = { data: [plant], nextCursor: null };

describe('users admin', () => {
  test('lists users with role, plant and status, and marks you', async () => {
    mockApi(
      {
        'GET /plants': plants,
        'GET /users': { data: [admin, operator, pending], nextCursor: null },
      },
      { user: admin },
    );
    renderApp('/admin/users');
    // The table renders skeleton rows first, and plant names arrive in a separate request: wait for both.
    const table = await screen.findByRole('table', { name: 'Users' });
    const row = (await within(table).findByText('Omkar Operator')).closest('tr');
    expect(within(row).getByText('Operator')).toBeInTheDocument();
    expect(await within(row).findByText('Bengaluru Plant 1')).toBeInTheDocument();
    expect(within(row).getByText('Active')).toBeInTheDocument();
    expect(within(table).getByText('Invite pending')).toBeInTheDocument();
    expect(within(table).getByText('You')).toBeInTheDocument();
    // You cannot deactivate yourself; others can be
    expect(screen.queryByRole('button', { name: 'Deactivate Asha Admin' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Deactivate Omkar Operator' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Resend invite to Pending Person' }),
    ).toBeInTheDocument();
  });

  test('loads the next page with the cursor', async () => {
    const api = mockApi(
      {
        'GET /plants': plants,
        'GET /users': ({ url }) =>
          url.searchParams.get('cursor') === 'c1'
            ? { data: [pending], nextCursor: null }
            : { data: [admin, operator], nextCursor: 'c1' },
      },
      { user: admin },
    );
    renderApp('/admin/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Pending Person')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(api.calls('GET /users').map((c) => c.url.searchParams.get('cursor'))).toEqual([
      null,
      'c1',
    ]);
  });

  test('invite modal validates and posts to /auth/invite', async () => {
    const api = mockApi(
      {
        'GET /plants': plants,
        'GET /users': { data: [admin], nextCursor: null },
        'POST /auth/invite': () =>
          jsonResponse({ user: pending, emailSent: true, expiresAt: plant.createdAt }, 201),
      },
      { user: admin },
    );
    renderApp('/admin/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Invite user' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    expect(await within(dialog).findByText('Enter a valid email address')).toBeInTheDocument();
    expect(api.calls('POST /auth/invite')).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText(/Email/), 'new@factoryflow.local');
    await userEvent.type(within(dialog).getByLabelText(/Name/), 'New Person');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Role/), 'qcInspector');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));

    await waitFor(() => expect(api.calls('POST /auth/invite')).toHaveLength(1));
    expect(api.calls('POST /auth/invite')[0].body).toEqual({
      email: 'new@factoryflow.local',
      name: 'New Person',
      role: 'qcInspector',
      plantId: PLANT_ID,
    });
    expect(await screen.findByText('Invite sent to new@factoryflow.local')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('a server error stays in the invite modal', async () => {
    mockApi(
      {
        'GET /plants': plants,
        'GET /users': { data: [admin], nextCursor: null },
        'POST /auth/invite': () =>
          apiError(409, 'CONFLICT', 'A user with this email already exists'),
      },
      { user: admin },
    );
    renderApp('/admin/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Invite user' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Email/), 'dup@factoryflow.local');
    await userEvent.type(within(dialog).getByLabelText(/Name/), 'Dup');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('already exists');
  });

  test('deactivating asks for confirmation and sends PATCH status', async () => {
    const api = mockApi(
      {
        'GET /plants': plants,
        'GET /users': { data: [admin, operator], nextCursor: null },
        'PATCH /users/:id': ({ body }) => ({ user: { ...operator, ...body } }),
      },
      { user: admin },
    );
    renderApp('/admin/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate Omkar Operator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Omkar Operator?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(api.calls('PATCH /users/:id')).toHaveLength(1));
    const call = api.calls('PATCH /users/:id')[0];
    expect(call.path).toBe(`/users/${operator.id}`);
    expect(call.body).toEqual({ status: 'deactivated' });
  });

  test('editing sends only the changed fields (role change)', async () => {
    const api = mockApi(
      {
        'GET /plants': plants,
        'GET /users': { data: [admin, operator], nextCursor: null },
        'PATCH /users/:id': ({ body }) => ({ user: { ...operator, ...body } }),
      },
      { user: admin },
    );
    renderApp('/admin/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Omkar Operator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit user' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/Role/), 'plantManager');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.calls('PATCH /users/:id')).toHaveLength(1));
    expect(api.calls('PATCH /users/:id')[0].body).toEqual({ role: 'plantManager' });
  });

  test('shows the error state when the list fails', async () => {
    mockApi(
      { 'GET /plants': plants, 'GET /users': () => apiError(500, 'INTERNAL_ERROR', 'Boom') },
      { user: admin },
    );
    renderApp('/admin/users');
    expect(await screen.findByText('Could not load data')).toBeInTheDocument();
  });
});

describe('plants admin', () => {
  test('lists plants and creates one', async () => {
    const api = mockApi(
      {
        'GET /plants': plants,
        'POST /plants': ({ body }) =>
          jsonResponse({ plant: { ...plant, id: 'c'.repeat(24), ...body } }, 201),
      },
      { user: admin },
    );
    renderApp('/admin/plants');
    expect(await screen.findByText('BLR-1')).toBeInTheDocument();
    expect(screen.getByText('A 06:00–14:00')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add plant' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a plant' });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Mysuru Works');
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'mys-1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add plant' }));

    await waitFor(() => expect(api.calls('POST /plants')).toHaveLength(1));
    expect(api.calls('POST /plants')[0].body).toMatchObject({
      name: 'Mysuru Works',
      code: 'MYS-1',
      timezone: 'Asia/Kolkata',
      shifts: [],
    });
  });

  test('deleting a plant with users shows the server reason', async () => {
    mockApi(
      {
        'GET /plants': plants,
        'DELETE /plants/:id': () =>
          apiError(
            409,
            'CONFLICT',
            'Move or deactivate the 5 user(s) of this plant before deleting it',
          ),
      },
      { user: admin },
    );
    renderApp('/admin/plants');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Bengaluru Plant 1' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete plant' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('5 user(s)');
  });

  test('empty state when there are no plants', async () => {
    mockApi({ 'GET /plants': { data: [], nextCursor: null } }, { user: admin });
    renderApp('/admin/plants');
    expect(await screen.findByText('No plants yet')).toBeInTheDocument();
  });
});

describe('my sessions', () => {
  const sessions = [
    {
      id: 'family-current-1',
      current: true,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36',
      ip: '127.0.0.1',
      createdAt: plant.createdAt,
      lastUsedAt: plant.createdAt,
      expiresAt: plant.createdAt,
    },
    {
      id: 'family-phone-2',
      current: false,
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36',
      ip: '10.0.0.7',
      createdAt: plant.createdAt,
      lastUsedAt: plant.createdAt,
      expiresAt: plant.createdAt,
    },
  ];

  test('lists devices and logs one out remotely', async () => {
    const api = mockApi(
      {
        'GET /auth/sessions': { data: sessions },
        'DELETE /auth/sessions/:id': () => jsonResponse(null, 204),
      },
      { user: operator },
    );
    renderApp('/account/sessions');
    expect(await screen.findByText('Chrome on Windows')).toBeInTheDocument();
    expect(screen.getByText('This device')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Log out Chrome on Android' }));
    await waitFor(() => expect(api.calls('DELETE /auth/sessions/:id')).toHaveLength(1));
    expect(api.calls('DELETE /auth/sessions/:id')[0].path).toBe('/auth/sessions/family-phone-2');
  });

  test('logging out this device returns to login', async () => {
    mockApi(
      {
        'GET /auth/sessions': { data: sessions },
        'DELETE /auth/sessions/:id': () => jsonResponse(null, 204),
      },
      { user: operator },
    );
    const { router } = renderApp('/account/sessions');
    await userEvent.click(await screen.findByRole('button', { name: 'Log out this device' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
});

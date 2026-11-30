import { expect, test, describe } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ROLE_VALUES } from '@factoryflow/shared';
import { apiError, authBody, jsonResponse, makeUser, mockApi, renderApp } from '../test/utils.jsx';
import { ROLE_HOME, afterLoginPath } from './access.js';

async function signIn(email = 'x@factoryflow.local', password = 'secret-pass-1') {
  await userEvent.type(await screen.findByLabelText(/email/i), email);
  await userEvent.type(screen.getByLabelText(/password/i), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('session bootstrap and login', () => {
  test('a signed-out visitor is sent to /login', async () => {
    mockApi();
    const { router } = renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  test('an existing session is restored from the refresh cookie without showing login', async () => {
    const api = mockApi({}, { user: makeUser('plantManager') });
    renderApp('/');
    // The page swaps its loading heading for the loaded one, so wait on the query, not a node.
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'Command Center' })).toBeInTheDocument(),
    );
    expect(api.calls('POST /auth/refresh')).toHaveLength(1);
  });

  test.each(ROLE_VALUES)('%s lands on their home route after signing in', async (role) => {
    const user = makeUser(role);
    const api = mockApi({ 'POST /auth/login': authBody(user) });
    const { router } = renderApp('/login');
    await signIn(user.email);
    await waitFor(() => expect(router.state.location.pathname).toBe(ROLE_HOME[role]));
    expect(api.calls('POST /auth/login')[0].body).toEqual({
      email: user.email,
      password: 'secret-pass-1',
    });
  });

  test('after signing in you return to the page that sent you to login', async () => {
    const user = makeUser('admin');
    mockApi({ 'POST /auth/login': authBody(user) });
    const { router } = renderApp('/inventory');
    await signIn();
    await waitFor(() => expect(router.state.location.pathname).toBe('/inventory'));
  });

  test('wrong credentials show the server message', async () => {
    mockApi({
      'POST /auth/login': () =>
        apiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect'),
    });
    renderApp('/login');
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect');
  });

  test('the login form validates before calling the API', async () => {
    const api = mockApi();
    renderApp('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(api.calls('POST /auth/login')).toHaveLength(0);
  });

  test('a signed-in user who opens /login is sent home', async () => {
    mockApi({}, { user: makeUser('qcInspector') });
    const { router } = renderApp('/login');
    await waitFor(() => expect(router.state.location.pathname).toBe('/qc-station'));
  });

  test('afterLoginPath ignores auth pages and the root', () => {
    expect(afterLoginPath({ pathname: '/login' }, 'operator')).toBe('/simulation-runs');
    expect(afterLoginPath({ pathname: '/' }, 'admin')).toBe('/admin/users');
    expect(afterLoginPath({ pathname: '/inventory', search: '?x=1' }, 'admin')).toBe(
      '/inventory?x=1',
    );
  });
});

describe('silent refresh', () => {
  test('a 401 triggers one refresh, then the request is retried with the new token', async () => {
    const user = makeUser('admin');
    let refreshes = 0;
    const api = mockApi(
      {
        'POST /auth/refresh': () => authBody(user, `access-${++refreshes}`),
        'GET /auth/sessions': ({ request }) =>
          request.headers.get('authorization') === 'Bearer access-2'
            ? { data: [] }
            : apiError(401, 'TOKEN_EXPIRED', 'Access token expired'),
      },
      { user },
    );
    renderApp('/account/sessions');
    expect(await screen.findByText('No active sessions')).toBeInTheDocument();
    expect(api.calls('POST /auth/refresh')).toHaveLength(2); // bootstrap + silent refresh
    const tried = api
      .calls('GET /auth/sessions')
      .map((c) => c.request.headers.get('authorization'));
    expect(tried).toEqual(['Bearer access-1', 'Bearer access-2']);
  });

  test('concurrent 401s share a single refresh request', async () => {
    const user = makeUser('admin');
    let refreshes = 0;
    const fresh = (request) => request.headers.get('authorization') === 'Bearer access-2';
    const api = mockApi(
      {
        'POST /auth/refresh': async () => {
          refreshes += 1;
          await new Promise((r) => setTimeout(r, 20));
          return authBody(user, `access-${refreshes}`);
        },
        'GET /users': ({ request }) =>
          fresh(request) ? { data: [], nextCursor: null } : apiError(401, 'TOKEN_EXPIRED'),
        'GET /plants': ({ request }) =>
          fresh(request) ? { data: [], nextCursor: null } : apiError(401, 'TOKEN_EXPIRED'),
      },
      { user },
    );
    renderApp('/admin/users');
    expect(await screen.findByText('No users yet')).toBeInTheDocument();
    expect(api.calls('POST /auth/refresh')).toHaveLength(2); // bootstrap + one shared refresh
  });

  test('when the refresh fails the user is signed out and sent to login', async () => {
    const user = makeUser('admin');
    let refreshes = 0;
    mockApi(
      {
        'POST /auth/refresh': () =>
          ++refreshes === 1
            ? authBody(user)
            : apiError(401, 'TOKEN_REUSED', 'This session was ended for your security.'),
        'GET /auth/sessions': () => apiError(401, 'TOKEN_EXPIRED'),
      },
      { user },
    );
    const { router } = renderApp('/account/sessions');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getByRole('alert')).toHaveTextContent(/ended for security/i);
  });
});

describe('route guards by permission', () => {
  test('an operator opening the admin pages gets the no-access page', async () => {
    mockApi({}, { user: makeUser('operator') });
    renderApp('/admin/users');
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
    expect(screen.getByText(/Your role \(Operator\)/)).toBeInTheDocument();
  });

  test('the sidebar only shows pages the role may open', async () => {
    mockApi({}, { user: makeUser('qcInspector') });
    renderApp('/qc-station');
    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    const labels = within(nav)
      .getAllByRole('link')
      .map((a) => a.getAttribute('aria-label'));
    expect(labels).toContain('QC Station');
    expect(labels).toContain('Command Center');
    expect(labels).not.toContain('Admin and Audit');
    expect(labels).toContain('Line Designer'); // read-only for this role
    expect(labels).not.toContain('Maintenance');
  });

  test('a plant manager sees the audit tab but not users or plants', async () => {
    mockApi({}, { user: makeUser('plantManager') });
    const { router } = renderApp('/admin');
    expect(await screen.findByRole('search', { name: 'Filter the audit log' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/audit');
    const tabs = screen.getByRole('navigation', { name: 'Admin sections' });
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Audit log']);
  });

  test('a maintenance tech can open the lines list but not create products', async () => {
    mockApi(
      { 'GET /lines': { data: [], nextCursor: null } },
      { user: makeUser('maintenanceTech') },
    );
    renderApp('/line-designer');
    expect(await screen.findByRole('heading', { name: 'Line Designer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New line' })).toBeNull();
  });

  test('only editors can open the new-product form', async () => {
    mockApi({}, { user: makeUser('operator') });
    renderApp('/products/new');
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
  });
});

describe('avatar menu and theme', () => {
  test('shows name and role, and logs out', async () => {
    const api = mockApi({}, { user: makeUser('qcInspector') });
    const { router } = renderApp('/qc-station');
    const trigger = await screen.findByRole('button', {
      name: 'Account menu for Kavya Inspector, QC Inspector',
    });
    await userEvent.click(trigger);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Kavya Inspector')).toBeInTheDocument();
    expect(within(menu).getByText('QC Inspector')).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Log out' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(api.calls('POST /auth/logout')).toHaveLength(1);
  });

  test('the theme saved on the profile is applied on sign-in', async () => {
    mockApi({}, { user: makeUser('admin', { themePreference: 'light' }) });
    renderApp('/admin/users');
    await screen.findByRole('button', { name: /Account menu/ });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  test('changing the theme while signed in saves it to the profile', async () => {
    const api = mockApi({}, { user: makeUser('admin') });
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Switch to light theme' }));
    await waitFor(() => expect(api.calls('PATCH /auth/me')).toHaveLength(1));
    expect(api.calls('PATCH /auth/me')[0].body).toEqual({ themePreference: 'light' });
  });

  test('changing the theme while signed out does not call the API', async () => {
    const api = mockApi();
    renderApp('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Switch to light theme' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(api.calls('PATCH /auth/me')).toHaveLength(0);
  });
});

describe('invite and password reset pages', () => {
  const invite = {
    email: 'new@factoryflow.local',
    name: 'New Person',
    role: 'qcInspector',
    plantName: 'Bengaluru Plant 1',
    expiresAt: '2026-12-01T00:00:00.000Z',
  };
  const token = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

  test('accept invite: shows the invite, sets a password and lands on the role home', async () => {
    const user = makeUser('qcInspector', { email: invite.email, name: invite.name });
    const api = mockApi({
      'GET /auth/invites/:token': invite,
      'POST /auth/accept-invite': () => jsonResponse(authBody(user), 201),
    });
    const { router } = renderApp(`/accept-invite?token=${token}`);
    expect(
      await screen.findByText(/invited as QC Inspector at Bengaluru Plant 1/),
    ).toBeInTheDocument();
    expect(screen.getByText(invite.email)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Password/), 'Brand-new-pass-7');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'Brand-new-pass-7');
    await userEvent.click(screen.getByRole('button', { name: 'Create account and sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/qc-station'));
    expect(api.calls('POST /auth/accept-invite')[0].body).toEqual({
      token,
      password: 'Brand-new-pass-7',
      name: 'New Person',
    });
  });

  test('accept invite: mismatched passwords are caught on the client', async () => {
    const api = mockApi({ 'GET /auth/invites/:token': invite });
    renderApp(`/accept-invite?token=${token}`);
    await userEvent.type(await screen.findByLabelText(/^Password/), 'Brand-new-pass-7');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'Brand-new-pass-8');
    await userEvent.click(screen.getByRole('button', { name: 'Create account and sign in' }));
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(api.calls('POST /auth/accept-invite')).toHaveLength(0);
  });

  test('accept invite: an expired link shows the invalid state', async () => {
    mockApi({
      'GET /auth/invites/:token': () =>
        apiError(400, 'INVALID_TOKEN', 'This link is invalid or has expired. Ask for a new one.'),
    });
    renderApp(`/accept-invite?token=${token}`);
    expect(await screen.findByRole('heading', { name: 'Invite not valid' })).toBeInTheDocument();
    expect(screen.getByText(/invalid or has expired/)).toBeInTheDocument();
  });

  test('forgot password shows a neutral confirmation', async () => {
    const api = mockApi({
      'POST /auth/forgot-password': () => jsonResponse({ message: 'ok' }, 202),
    });
    renderApp('/forgot-password');
    await userEvent.type(await screen.findByLabelText(/email/i), 'someone@factoryflow.local');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(api.calls('POST /auth/forgot-password')[0].body).toEqual({
      email: 'someone@factoryflow.local',
    });
  });

  test('reset password posts the token and new password', async () => {
    const api = mockApi({ 'POST /auth/reset-password': () => jsonResponse(null, 204) });
    renderApp(`/reset-password?token=${token}`);
    await userEvent.type(await screen.findByLabelText(/^New password/), 'Brand-new-pass-7');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'Brand-new-pass-7');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument();
    expect(api.calls('POST /auth/reset-password')[0].body).toEqual({
      token,
      password: 'Brand-new-pass-7',
    });
  });

  test('reset password enforces the shared password policy', async () => {
    const api = mockApi();
    renderApp(`/reset-password?token=${token}`);
    await userEvent.type(await screen.findByLabelText(/^New password/), 'short');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Use at least 10 characters')).toBeInTheDocument();
    expect(api.calls('POST /auth/reset-password')).toHaveLength(0);
  });
});

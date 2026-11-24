import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import App from '../App.jsx';
import Providers from '../app/Providers.jsx';
import { routes } from '../app/routes.jsx';
import { createStore } from '../store/index.js';

/** Fake window.matchMedia so tests control the OS colour scheme. Returns a function to flip it. */
export function mockSystemTheme(theme) {
  let light = theme === 'light';
  const listeners = new Set();
  window.matchMedia = vi.fn((query) => ({
    media: query,
    get matches() {
      return query.includes('prefers-color-scheme: light') ? light : false;
    },
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
  }));
  return (next) => {
    light = next === 'light';
    listeners.forEach((fn) => fn({ matches: light }));
  };
}

export const jsonResponse = (body, status = 200) =>
  Promise.resolve(
    status === 204
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), { status }),
  );

export const apiError = (status, code, message = code) =>
  jsonResponse({ error: { code, message, details: null } }, status);

export const healthy = { status: 'ok', db: 'connected', uptime: 5, version: '0.1.0' };

export const PLANT_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

export function makeUser(role = 'admin', overrides = {}) {
  const names = {
    admin: 'Asha Admin',
    plantManager: 'Meera Manager',
    operator: 'Omkar Operator',
    qcInspector: 'Kavya Inspector',
    maintenanceTech: 'Mohan Tech',
  };
  return {
    id: `${role.length.toString(16).padStart(2, '0')}${'b'.repeat(22)}`,
    name: names[role],
    email: `${role.toLowerCase()}@factoryflow.local`,
    role,
    plantId: PLANT_ID,
    status: 'active',
    themePreference: 'system',
    lastLoginAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

export const authBody = (user, accessToken = 'access-1') => ({
  accessToken,
  expiresIn: 900,
  user,
});

/**
 * Install a fake fetch that answers by "METHOD /path" (path without /api/v1).
 * A handler is a body, or a function ({ request, url, body, calls }) => Response | body.
 * Unmatched requests return 404. Returns the mock; `calls(key)` lists requests per route.
 * Defaults: health is healthy, refresh is 401 (signed out) unless `user` is given.
 */
export function mockApi(handlers = {}, { user } = {}) {
  const log = [];
  const all = {
    'GET /health': healthy,
    'POST /auth/refresh': user ? authBody(user) : () => apiError(401, 'UNAUTHENTICATED'),
    'POST /auth/logout': () => jsonResponse(null, 204),
    'PATCH /auth/me': ({ body }) => ({ user: { ...user, ...body } }),
    'GET /plants': { data: [], nextCursor: null },
    ...handlers,
  };
  const fetchMock = vi.fn(async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const text = request.method === 'GET' ? '' : await request.clone().text();
    const body = text ? JSON.parse(text) : undefined;
    const key = Object.keys(all).find((k) => {
      const [method, pattern] = k.split(' ');
      if (method !== request.method) return false;
      const re = new RegExp(`^${pattern.replace(/:[^/]+/g, '[^/]+')}$`);
      return re.test(path);
    });
    log.push({ key, method: request.method, path, url, body, request });
    if (!key) return apiError(404, 'NOT_FOUND', `No mock for ${request.method} ${path}`);
    const handler = all[key];
    const calls = log.filter((c) => c.key === key);
    const result =
      typeof handler === 'function' ? await handler({ request, url, body, calls }) : handler;
    return result instanceof Response ? result : jsonResponse(result);
  });
  fetchMock.calls = (key) => log.filter((c) => c.key === key);
  fetchMock.log = log;
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Render pieces that need the store and providers but no router. */
export function renderWithProviders(ui, { store = createStore() } = {}) {
  return { store, ...render(<Providers store={store}>{ui}</Providers>) };
}

/** Render the whole app at a URL with an in-memory router. */
export function renderApp(path = '/', { store = createStore() } = {}) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return { store, router, ...render(<App store={store} router={router} />) };
}

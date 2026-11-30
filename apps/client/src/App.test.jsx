import { beforeEach, expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pages } from './app/pages.js';
import { apiError, jsonResponse, makeUser, mockApi, renderApp } from './test/utils.jsx';

const admin = makeUser('admin');
// Built pages have their own tests; the rest are still placeholders.
const BUILT = [
  'admin-audit',
  'ai-analysis',
  'bottleneck-intelligence',
  'command-center',
  'factory-3d',
  'inventory',
  'maintenance',
  'oee-analytics',
  'orders-schedule',
  'qc-station',
  'line-designer',
  'products',
  'reports',
  'simulation-runs',
];
const placeholderPages = pages.filter((p) => !BUILT.includes(p.id));

beforeEach(() => {
  mockApi({}, { user: admin });
});

test('the sidebar links to all 14 pages for an admin', async () => {
  renderApp('/');
  const nav = await screen.findByRole('navigation', { name: 'Primary' });
  expect(within(nav).getAllByRole('link')).toHaveLength(14);
  expect(pages).toHaveLength(14);
});

test.each(placeholderPages)(
  '$title route renders its placeholder',
  async ({ path, title, concept }) => {
    renderApp(path);
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText(`Planned: ${concept}.`)).toBeInTheDocument();
  },
);

test('the design system page renders at /dev/ui in both themes', async () => {
  renderApp('/dev/ui');
  expect(await screen.findByRole('heading', { name: 'Design system' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'dark theme preview' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'light theme preview' })).toBeInTheDocument();
});

test('unknown URLs show the 404 page inside the shell', async () => {
  renderApp('/nope/at/all');
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
});

test('the top bar shows a healthy API status', async () => {
  renderApp('/');
  const status = await screen.findByRole('status', { name: 'API healthy, DB connected' });
  expect(status).toBeInTheDocument();
});

test('the top bar shows a degraded API status on 503', async () => {
  mockApi(
    {
      'GET /health': () =>
        jsonResponse({ status: 'degraded', db: 'disconnected', uptime: 5, version: '0.1.0' }, 503),
    },
    { user: admin },
  );
  renderApp('/');
  expect(
    await screen.findByRole('status', { name: 'API degraded: database disconnected' }),
  ).toBeInTheDocument();
});

test('the top bar shows unreachable when the health request fails', async () => {
  mockApi({ 'GET /health': () => apiError(502, 'INTERNAL_ERROR') }, { user: admin });
  renderApp('/');
  expect(await screen.findByRole('status', { name: 'API unreachable' })).toBeInTheDocument();
});

test('health requests go to /api/v1/health', async () => {
  const api = mockApi({}, { user: admin });
  renderApp('/');
  await screen.findByRole('status', { name: 'API healthy, DB connected' });
  expect(api.calls('GET /health')[0].url.pathname).toBe('/api/v1/health');
});

test('Ctrl+K opens the command palette and selecting a page navigates there', async () => {
  const { router } = renderApp('/');
  await waitFor(() =>
    expect(screen.getByRole('heading', { level: 1, name: 'Command Center' })).toBeInTheDocument(),
  );

  await userEvent.keyboard('{Control>}k{/Control}');
  const input = await screen.findByPlaceholderText(/jump to a page/i);
  await userEvent.type(input, 'inventory');
  await userEvent.click(await screen.findByRole('option', { name: /inventory/i }));

  expect(router.state.location.pathname).toBe('/inventory');
  expect(await screen.findByRole('heading', { level: 1, name: 'Inventory' })).toBeInTheDocument();
  expect(screen.queryByPlaceholderText(/jump to a page/i)).toBeNull();
});

test('Cmd+K also opens the palette, and clicking the search box does too', async () => {
  renderApp('/');
  await waitFor(() =>
    expect(screen.getByRole('heading', { level: 1, name: 'Command Center' })).toBeInTheDocument(),
  );

  await userEvent.keyboard('{Meta>}k{/Meta}');
  expect(await screen.findByPlaceholderText(/jump to a page/i)).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByPlaceholderText(/jump to a page/i)).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'Search pages and commands' }));
  expect(await screen.findByPlaceholderText(/jump to a page/i)).toBeInTheDocument();
});

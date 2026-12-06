import { beforeEach, expect, test } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pages } from './app/pages.js';
import { apiError, jsonResponse, makeUser, mockApi, renderApp } from './test/utils.jsx';

const admin = makeUser('admin');

beforeEach(() => {
  mockApi({}, { user: admin });
});

test('the sidebar lists all 14 pages by name, in task groups, for an admin', async () => {
  renderApp('/');
  const nav = await screen.findByRole('navigation', { name: 'Primary' });
  expect(within(nav).getAllByRole('link')).toHaveLength(14);
  expect(pages).toHaveLength(14);
  const groups = within(nav)
    .getAllByRole('heading', { level: 2 })
    .map((h) => h.textContent);
  expect(groups).toEqual(['Monitor', 'Build', 'Simulate', 'Operations', 'Insights', 'Admin']);
  const simulate = within(nav).getByRole('region', { name: 'Simulate' });
  expect(within(simulate).getByRole('link', { name: 'Simulation Runs' })).toBeInTheDocument();
  // Names are visible text, not only tooltips.
  expect(within(nav).getByText('Bottleneck Intelligence')).toBeVisible();
});

test('every sidebar page says in one sentence what it is for, under its title', async () => {
  for (const page of pages) expect(page.purpose, page.id).toMatch(/^[A-Z].{10,80}\.$/);
  renderApp('/inventory');
  const title = await screen.findByRole('heading', { level: 1, name: 'Inventory' });
  expect(title.nextElementSibling).toHaveTextContent(
    'Packaging and materials in stock, and what to reorder.',
  );
});

test('only the current page is highlighted in the sidebar, sub-pages included', async () => {
  renderApp('/simulation-runs/scenarios');
  const nav = await screen.findByRole('navigation', { name: 'Primary' });
  const link = (name) => within(nav).getByRole('link', { name });
  expect(link('Simulation Runs')).toHaveClass('bg-surface2');
  expect(link('Simulation Runs')).toHaveAttribute('aria-current', 'page');
  expect(link('Command Center')).not.toHaveClass('bg-surface2');
  expect(link('Inventory')).not.toHaveClass('bg-surface2');
  expect(link('Inventory').className).not.toContain('=>'); // never a stringified function
});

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

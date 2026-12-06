import { expect, test } from 'vitest';
import { screen, within } from '@testing-library/react';
import { makeUser, mockApi, renderApp } from '../../test/utils.jsx';

const empty = { data: [], nextCursor: null };
const scenario = { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Line A baseline' };

test('a new plant sees the first steps on Command Center, next one linked', async () => {
  mockApi(
    { 'GET /lines': empty, 'GET /scenarios': empty, 'GET /simulations': empty },
    { user: makeUser('plantManager') },
  );
  renderApp('/');
  const panel = await screen.findByRole('region', { name: 'Getting started' });
  expect(panel).toHaveTextContent('0 of 3 done');
  const steps = within(panel).getAllByRole('listitem');
  expect(steps).toHaveLength(3);
  expect(within(steps[0]).getByRole('link', { name: 'Design a production line' })).toHaveAttribute(
    'href',
    '/line-designer',
  );
  expect(steps[0]).toHaveTextContent('Step 1, to do');
});

test('steps tick off from real data; it hides once a run has finished', async () => {
  mockApi(
    { 'GET /lines': empty, 'GET /scenarios': { data: [scenario] }, 'GET /simulations': empty },
    { user: makeUser('plantManager') },
  );
  const { unmount } = renderApp('/');
  const panel = await screen.findByRole('region', { name: 'Getting started' });
  const steps = within(panel).getAllByRole('listitem');
  expect(steps[1]).toHaveTextContent('Step 2, done');
  expect(within(steps[1]).queryByRole('link')).not.toBeInTheDocument();
  expect(
    within(steps[2]).getByRole('link', { name: 'Run your first simulation' }),
  ).toBeInTheDocument();
  unmount();

  mockApi(
    {
      'GET /lines': empty,
      'GET /scenarios': { data: [scenario] },
      'GET /simulations': { data: [{ id: 'cccccccccccccccccccccccc' }], nextCursor: null },
    },
    { user: makeUser('plantManager') },
  );
  renderApp('/');
  expect(await screen.findByRole('heading', { name: 'No lines yet' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Getting started' })).not.toBeInTheDocument();
});

test('roles that cannot run simulations do not see it', async () => {
  mockApi({ 'GET /lines': empty }, { user: makeUser('qcInspector') });
  renderApp('/');
  expect(await screen.findByRole('heading', { name: 'No lines yet' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Getting started' })).not.toBeInTheDocument();
});

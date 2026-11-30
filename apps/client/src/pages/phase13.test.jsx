import { expect, test } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeUser, mockApi, renderApp } from '../test/utils.jsx';

const PRODUCT = 'c'.repeat(24);

test('the command palette finds records and opens them', async () => {
  const api = mockApi(
    {
      'GET /search': ({ url }) => ({
        data:
          url.searchParams.get('q') === 'mango'
            ? [
                {
                  type: 'product',
                  id: PRODUCT,
                  label: 'Mango Juice 500 ml',
                  detail: 'Product · MJ-500',
                  path: `/products/${PRODUCT}`,
                },
              ]
            : [],
      }),
    },
    { user: makeUser('plantManager') },
  );
  const user = userEvent.setup();
  const { router } = renderApp('/account/sessions');
  await screen.findByRole('heading', { level: 1 }, { timeout: 10_000 });
  await user.keyboard('{Control>}k{/Control}');
  await user.type(await screen.findByPlaceholderText(/jump to a page/i), 'mango');
  const item = await screen.findByText('Mango Juice 500 ml', {}, { timeout: 3000 });
  expect(screen.getByText('Product · MJ-500')).toBeInTheDocument();
  // One request for the settled text, not one per key.
  expect(api.calls('GET /search').map((c) => c.url.searchParams.get('q'))).toEqual(['mango']);
  // The top record is highlighted: Enter opens it.
  expect(item.closest('[cmdk-item]')).toHaveAttribute('data-selected', 'true');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(router.state.location.pathname).toBe(`/products/${PRODUCT}`));
}, 20_000);

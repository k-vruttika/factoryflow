import { afterEach, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from './App.jsx';

const jsonResponse = (body, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

test('shows the healthy message when the API reports a connected DB', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => jsonResponse({ status: 'ok', db: 'connected', uptime: 5, version: '0.1.0' })),
  );
  render(<App />);
  expect(await screen.findByText('API healthy, DB connected')).toBeInTheDocument();
});

test('shows the error when the API is degraded', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      jsonResponse({ status: 'degraded', db: 'disconnected', uptime: 5, version: '0.1.0' }, 503),
    ),
  );
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('database disconnected');
});

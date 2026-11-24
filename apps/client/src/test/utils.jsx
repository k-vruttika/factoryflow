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

/** Render pieces that need the store and providers but no router. */
export function renderWithProviders(ui, { store = createStore() } = {}) {
  return { store, ...render(<Providers store={store}>{ui}</Providers>) };
}

/** Render the whole app at a URL with an in-memory router. */
export function renderApp(path = '/', { store = createStore() } = {}) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return { store, router, ...render(<App store={store} router={router} />) };
}

export const jsonResponse = (body, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

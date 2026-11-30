import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

// Pages are lazy chunks: the first test that opens one also pays for compiling it, which can
// exceed the default 1 s findBy* wait on a busy machine. Real failures still fail, just later.
configure({ asyncUtilTimeout: 3000 });
import { mockSystemTheme } from './utils.jsx';
import { resetFakeSockets } from './fakeSocket.js';
import { disconnectRealtime } from '../realtime/client.js';

// No real Socket.IO connections in tests: the fake records emits and lets tests push events.
vi.mock('socket.io-client', () => import('./fakeSocket.js'));

// jsdom lacks these browser APIs (cmdk and Radix use them).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => {};
// No WebGL in jsdom: the 3D twin shows its fallback and the machine list.
HTMLCanvasElement.prototype.getContext = () => null;
// Radix DropdownMenu uses pointer capture.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  mockSystemTheme('dark');
});

afterEach(() => {
  cleanup();
  disconnectRealtime();
  resetFakeSockets();
  vi.unstubAllGlobals();
});

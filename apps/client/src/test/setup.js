import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { mockSystemTheme } from './utils.jsx';

// jsdom lacks these browser APIs (cmdk and Radix use them).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => {};

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  mockSystemTheme('dark');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

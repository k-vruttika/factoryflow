import { expect, test } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore } from '../store/index.js';
import { mockSystemTheme, renderWithProviders } from '../test/utils.jsx';
import ThemeToggle from './ThemeToggle.jsx';

const html = () => document.documentElement;

test('first visit follows a dark system setting and writes nothing to storage', () => {
  mockSystemTheme('dark');
  renderWithProviders(<ThemeToggle />, { store: createStore() });
  expect(html().dataset.theme).toBe('dark');
  expect(window.localStorage.getItem('ff-theme')).toBeNull();
});

test('first visit follows a light system setting', () => {
  mockSystemTheme('light');
  renderWithProviders(<ThemeToggle />, { store: createStore() });
  expect(html().dataset.theme).toBe('light');
});

test('clicking toggles data-theme on <html>, relabels the button and saves the choice', async () => {
  mockSystemTheme('dark');
  renderWithProviders(<ThemeToggle />, { store: createStore() });

  await userEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }));
  expect(html().dataset.theme).toBe('light');
  expect(window.localStorage.getItem('ff-theme')).toBe('light');

  await userEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
  expect(html().dataset.theme).toBe('dark');
  expect(window.localStorage.getItem('ff-theme')).toBe('dark');
});

test('a saved choice beats the system setting on the next visit', () => {
  window.localStorage.setItem('ff-theme', 'light');
  mockSystemTheme('dark');
  renderWithProviders(<ThemeToggle />, { store: createStore() });
  expect(html().dataset.theme).toBe('light');
});

test('an invalid saved value is ignored', () => {
  window.localStorage.setItem('ff-theme', 'purple');
  mockSystemTheme('dark');
  renderWithProviders(<ThemeToggle />, { store: createStore() });
  expect(html().dataset.theme).toBe('dark');
});

test('follows live OS changes until the user chooses, then stops', async () => {
  const setSystem = mockSystemTheme('dark');
  renderWithProviders(<ThemeToggle />, { store: createStore() });

  act(() => setSystem('light'));
  expect(html().dataset.theme).toBe('light');

  await userEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
  act(() => setSystem('light'));
  expect(html().dataset.theme).toBe('dark'); // the explicit choice sticks
});

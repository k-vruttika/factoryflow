export const THEME_STORAGE_KEY = 'ff-theme';
export const THEMES = ['dark', 'light'];

export const isTheme = (value) => THEMES.includes(value);

export function readStoredTheme() {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isTheme(stored) ? stored : null;
  } catch {
    return null; // storage blocked (private mode, disabled cookies)
  }
}

export function writeStoredTheme(theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore: the choice just will not survive a reload
  }
}

export const systemTheme = () =>
  window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';

/** Saved choice wins; otherwise follow the system setting (first visit). */
export function resolveInitialTheme() {
  const stored = readStoredTheme();
  return stored ? { theme: stored, source: 'user' } : { theme: systemTheme(), source: 'system' };
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
}

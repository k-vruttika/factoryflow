import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { applyTheme, systemTheme, writeStoredTheme } from './theme.js';
import { selectTheme, selectThemeSource, systemThemeChanged } from '../store/uiSlice.js';

/**
 * Keeps data-theme on <html> in step with the store, saves explicit choices to localStorage
 * and follows OS changes until the user has chosen.
 * Saving on the user profile happens in useChooseTheme (signed-in users).
 */
export function useThemeSync() {
  const dispatch = useDispatch();
  const theme = useSelector(selectTheme);
  const source = useSelector(selectThemeSource);

  useEffect(() => {
    applyTheme(theme);
    if (source === 'user') writeStoredTheme(theme);
  }, [theme, source]);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!query?.addEventListener) return undefined;
    const onChange = () => dispatch(systemThemeChanged(systemTheme()));
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [dispatch]);
}

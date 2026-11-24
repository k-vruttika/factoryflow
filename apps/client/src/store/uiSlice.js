import { createSlice } from '@reduxjs/toolkit';
import { resolveInitialTheme } from '../lib/theme.js';

export function createInitialUiState() {
  return { ...resolveInitialTheme(), paletteOpen: false };
}

const uiSlice = createSlice({
  name: 'ui',
  initialState: createInitialUiState,
  reducers: {
    /** The user picked a theme explicitly (persisted by useThemeSync). */
    themeChosen(state, action) {
      state.theme = action.payload;
      state.source = 'user';
    },
    /** OS preference changed; only honoured until the user has chosen. */
    systemThemeChanged(state, action) {
      if (state.source === 'system') state.theme = action.payload;
    },
    paletteToggled(state, action) {
      state.paletteOpen = action.payload ?? !state.paletteOpen;
    },
  },
});

export const { themeChosen, systemThemeChanged, paletteToggled } = uiSlice.actions;
export const selectTheme = (state) => state.ui.theme;
export const selectThemeSource = (state) => state.ui.source;
export const selectPaletteOpen = (state) => state.ui.paletteOpen;
export default uiSlice.reducer;

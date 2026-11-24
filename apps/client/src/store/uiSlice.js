import { createSlice } from '@reduxjs/toolkit';
import { isTheme, resolveInitialTheme } from '../lib/theme.js';
import { credentialsReceived } from './authSlice.js';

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
  extraReducers: (builder) => {
    // The theme saved on the profile follows the user across devices ('system' leaves it alone).
    builder.addCase(credentialsReceived, (state, action) => {
      const preference = action.payload.user?.themePreference;
      if (isTheme(preference)) {
        state.theme = preference;
        state.source = 'user';
      }
    });
  },
});

export const { themeChosen, systemThemeChanged, paletteToggled } = uiSlice.actions;
export const selectTheme = (state) => state.ui.theme;
export const selectThemeSource = (state) => state.ui.source;
export const selectPaletteOpen = (state) => state.ui.paletteOpen;
export default uiSlice.reducer;

import { createSlice } from '@reduxjs/toolkit';

/**
 * The access token lives only in memory (never localStorage). On page load the app restores the
 * session from the httpOnly refresh cookie, so status starts as 'unknown'.
 */
const initialState = { status: 'unknown', accessToken: null, user: null, endedReason: null };

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    credentialsReceived(state, action) {
      state.status = 'authenticated';
      state.accessToken = action.payload.accessToken;
      state.user = action.payload.user;
      state.endedReason = null;
    },
    userUpdated(state, action) {
      state.user = action.payload;
    },
    /** payload: optional reason shown on the login page (e.g. session ended elsewhere). */
    loggedOut(state, action) {
      state.status = 'anonymous';
      state.accessToken = null;
      state.user = null;
      state.endedReason = action.payload ?? null;
    },
  },
});

export const { credentialsReceived, userUpdated, loggedOut } = authSlice.actions;
export const selectAuthStatus = (state) => state.auth.status;
export const selectAccessToken = (state) => state.auth.accessToken;
export const selectCurrentUser = (state) => state.auth.user;
export const selectEndedReason = (state) => state.auth.endedReason;
export default authSlice.reducer;

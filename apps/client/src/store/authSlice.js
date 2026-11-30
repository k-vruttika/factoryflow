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
    /**
     * No network at start-up: the session cannot be restored, so the last signed-in user is
     * shown their pages without a token (the QC station keeps working from its cache and
     * queue). When the network returns, the session is restored from the refresh cookie.
     */
    offlineSession(state, action) {
      state.status = 'offline';
      state.accessToken = null;
      state.user = action.payload;
      state.endedReason = null;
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

export const { credentialsReceived, userUpdated, offlineSession, loggedOut } = authSlice.actions;

// The last signed-in user for offline start-up: who they are and what they may open, nothing
// secret (no token). Cleared on sign-out.
const LAST_USER = 'ff-last-user';

export function rememberUser(user) {
  try {
    if (user) {
      const { id, name, role, plantId } = user;
      localStorage.setItem(LAST_USER, JSON.stringify({ id, name, role, plantId }));
    } else localStorage.removeItem(LAST_USER);
  } catch {
    /* no storage: no offline start-up */
  }
}

export function lastUser() {
  try {
    const u = JSON.parse(localStorage.getItem(LAST_USER) ?? 'null');
    return u?.id && u?.role ? u : null;
  } catch {
    return null;
  }
}
export const selectAuthStatus = (state) => state.auth.status;
export const selectAccessToken = (state) => state.auth.accessToken;
export const selectCurrentUser = (state) => state.auth.user;
export const selectEndedReason = (state) => state.auth.endedReason;
export default authSlice.reducer;

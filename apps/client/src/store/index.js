import { configureStore } from '@reduxjs/toolkit';
import { baseApi } from './api.js';
import authReducer, { rememberUser } from './authSlice.js';
import uiReducer from './uiSlice.js';

export function createStore(preloadedState) {
  const store = configureStore({
    reducer: { ui: uiReducer, auth: authReducer, [baseApi.reducerPath]: baseApi.reducer },
    middleware: (getDefault) => getDefault().concat(baseApi.middleware),
    preloadedState,
  });
  // Keep the last signed-in user for offline start-up; forget them on sign-out.
  let last = store.getState().auth;
  store.subscribe(() => {
    const auth = store.getState().auth;
    if (auth === last) return;
    if (auth.status === 'authenticated' && auth.user !== last.user) rememberUser(auth.user);
    if (auth.status === 'anonymous' && last.status !== 'anonymous') rememberUser(null);
    last = auth;
  });
  return store;
}

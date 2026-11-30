import { fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { credentialsReceived, lastUser, loggedOut, offlineSession } from './authSlice.js';

// Absolute URL so fetch works in browsers, the Vite proxy and jsdom alike.
export const API_PREFIX = '/api/v1';
const baseUrl = () => `${window.location.origin}${API_PREFIX}`;

/** Endpoints where a 401 means "wrong credentials or link", never "token expired". */
const NO_REAUTH = [
  '/auth/login',
  '/auth/refresh',
  '/auth/logout',
  '/auth/accept-invite',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/invites/',
];

const rawBaseQuery = (args, api, extra) =>
  fetchBaseQuery({
    baseUrl: baseUrl(),
    credentials: 'include', // send the httpOnly refresh cookie to /api/v1/auth
    prepareHeaders(headers, { getState }) {
      const token = getState().auth?.accessToken;
      if (token && !headers.has('authorization')) headers.set('authorization', `Bearer ${token}`);
      return headers;
    },
  })(args, api, extra);

/** Run `fn` holding a cross-tab lock where supported, so two tabs never rotate at once. */
function withRefreshLock(fn) {
  const locks = globalThis.navigator?.locks;
  return locks?.request ? locks.request('ff-auth-refresh', fn) : fn();
}

let inflight = null;

/**
 * Single-flight refresh: concurrent 401s (and React StrictMode's double effects) share one
 * request. A second request with the same refresh token would look like token theft to the
 * server and end the session.
 */
export function refreshSession(api) {
  inflight ??= withRefreshLock(() =>
    rawBaseQuery({ url: '/auth/refresh', method: 'POST' }, api, {}),
  )
    .then((result) => {
      const offline = ['FETCH_ERROR', 'TIMEOUT_ERROR'].includes(result.error?.status);
      const known = offline && api.getState().auth?.status !== 'authenticated' ? lastUser() : null;
      if (result.data) {
        api.dispatch(credentialsReceived(result.data));
      } else if (known) {
        // No network at start-up: keep the last user's pages (offline QC station) until it returns.
        api.dispatch(offlineSession(known));
      } else {
        const code = result.error?.data?.error?.code;
        api.dispatch(loggedOut(code === 'TOKEN_REUSED' ? 'reused' : null));
      }
      return result;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const urlOf = (args) => (typeof args === 'string' ? args : args.url);

/** Base query with silent refresh: on a 401, refresh once and retry the original request. */
export async function baseQueryWithReauth(args, api, extra) {
  const tokenUsed = api.getState().auth?.accessToken;
  let result = await rawBaseQuery(args, api, extra);
  const url = urlOf(args);
  if (result.error?.status !== 401 || NO_REAUTH.some((p) => url.startsWith(p))) return result;

  // Another request may already have refreshed while this one was in flight.
  const current = api.getState().auth?.accessToken;
  const refreshed = current && current !== tokenUsed ? { data: true } : await refreshSession(api);
  if (refreshed.data) result = await rawBaseQuery(args, api, extra);
  return result;
}

/** Human message from an RTK Query error. */
export function errorMessage(error, fallback = 'Something went wrong. Try again.') {
  if (!error) return null;
  if (error.status === 'FETCH_ERROR') return 'Cannot reach the server. Check your connection.';
  return error.data?.error?.message ?? fallback;
}

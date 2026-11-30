import { useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';

/**
 * One Socket.IO connection per tab (SYNOPSIS 10.4), on the same origin as the API (Vite
 * proxies /socket.io in development). The access token is read on every (re)connect attempt, so
 * a refreshed token is picked up without tearing the socket down.
 *
 * status: 'offline' (signed out or never connected) | 'connecting' | 'live'
 */
let socket = null;
let status = 'offline';
const listeners = new Set();

function setStatus(next) {
  if (next === status) return;
  status = next;
  for (const fn of listeners) fn();
}

export function getSocket() {
  return socket;
}

/** Connect (or keep the existing connection). `getToken` returns the current access token. */
export function connectRealtime(getToken, { factory = io } = {}) {
  if (socket) {
    if (!socket.connected && !socket.active) socket.connect();
    return socket;
  }
  socket = factory({
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    auth: (cb) => cb({ token: getToken() }),
    reconnectionDelayMax: 10_000,
  });
  setStatus('connecting');
  socket.on('connect', () => setStatus('live'));
  socket.on('disconnect', () => setStatus(socket?.active ? 'connecting' : 'offline'));
  socket.on('connect_error', () => setStatus(socket?.active ? 'connecting' : 'offline'));
  return socket;
}

export function disconnectRealtime() {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
  setStatus('offline');
}

/** After a token refresh: a socket refused for an expired token tries again now. */
export function retryRealtime() {
  if (socket && !socket.connected) socket.connect();
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const getRealtimeStatus = () => status;

export function useRealtimeStatus() {
  return useSyncExternalStore(subscribe, getRealtimeStatus, getRealtimeStatus);
}

/**
 * Polling interval for data that also arrives live: fast polling only while the live
 * connection is down, a slow safety net while it is up, nothing when idle.
 */
export function useLivePolling(active, { fallbackMs = 1000, liveMs = 10_000 } = {}) {
  const live = useRealtimeStatus() === 'live';
  if (!active) return 0;
  return live ? liveMs : fallbackMs;
}

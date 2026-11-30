import { useEffect, useRef } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { SOCKET_EVENTS as E, ACTIVE_RUN_STATUSES } from '@factoryflow/shared';
import { selectAccessToken } from '../store/authSlice.js';
import { baseApi } from '../store/api.js';
import { simulationApi } from '../store/simulationApi.js';
import { connectRealtime, disconnectRealtime, retryRealtime } from './client.js';

/**
 * Keeps the live connection open while signed in and feeds server events into the RTK Query
 * cache: run progress and status patch the cached run; a finished run refreshes run lists and
 * bottleneck analysis. Renders nothing.
 */
export default function RealtimeBridge() {
  const token = useSelector(selectAccessToken);
  const store = useStore();
  const dispatch = useDispatch();
  const signedIn = Boolean(token);
  const lastToken = useRef(token);

  useEffect(() => {
    if (!signedIn) return undefined;
    const socket = connectRealtime(() => selectAccessToken(store.getState()));

    const patchRun = (runId, fn) =>
      dispatch(simulationApi.util.updateQueryData('getSimulation', runId, fn));

    const onProgress = ({ runId, completed, total }) =>
      patchRun(runId, (run) => {
        run.progress = { completed, total };
        if (run.status === 'queued') run.status = 'running';
      });
    const onStatus = ({ runId, status }) => {
      // "succeeded" is not patched in: the cached run has no results yet, and pages read them
      // as soon as the status says succeeded. The refetch below brings status and results together.
      if (status !== 'succeeded') {
        patchRun(runId, (run) => {
          run.status = status;
        });
      }
      const tags = [{ type: 'Simulations', id: 'LIST' }];
      // A finished run's results come from the API (KPIs, intervals, machines).
      if (!ACTIVE_RUN_STATUSES.includes(status)) tags.push({ type: 'Simulations', id: runId });
      dispatch(baseApi.util.invalidateTags(tags));
    };
    const onDetected = () => dispatch(baseApi.util.invalidateTags(['Analysis']));

    socket.on(E.SIM_PROGRESS, onProgress);
    socket.on(E.SIM_STATUS, onStatus);
    socket.on(E.BOTTLENECK_DETECTED, onDetected);
    return () => {
      socket.off(E.SIM_PROGRESS, onProgress);
      socket.off(E.SIM_STATUS, onStatus);
      socket.off(E.BOTTLENECK_DETECTED, onDetected);
    };
  }, [signedIn, store, dispatch]);

  // A new access token (refresh): a connection refused for the old one tries again.
  useEffect(() => {
    if (token && lastToken.current !== token) retryRealtime();
    lastToken.current = token;
  }, [token]);

  // Signing out closes the connection.
  useEffect(() => () => disconnectRealtime(), []);
  useEffect(() => {
    if (!signedIn) disconnectRealtime();
  }, [signedIn]);

  return null;
}

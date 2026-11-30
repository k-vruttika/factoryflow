import { useEffect, useRef } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { SOCKET_EVENTS as E, ACTIVE_RUN_STATUSES } from '@factoryflow/shared';
import { useToast } from '../components/ui';
import { selectAccessToken, selectCurrentUser } from '../store/authSlice.js';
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
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const lowSeen = useRef(new Map());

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
    // Someone changed a line schedule (or an order on it): refetch that schedule and orders.
    const onSchedule = ({ lineId, by }) => {
      if (by?.id === selectCurrentUser(store.getState())?.id) return; // our own change is cached
      dispatch(baseApi.util.invalidateTags([{ type: 'Schedule', id: lineId }, 'Orders']));
    };
    // An item fell to its reorder level: refresh inventory and say so (once a minute per item).
    const onLowStock = ({ item }) => {
      dispatch(baseApi.util.invalidateTags(['Inventory']));
      const now = Date.now();
      if (now - (lowSeen.current.get(item.id) ?? 0) < 60_000) return;
      lowSeen.current.set(item.id, now);
      toastRef.current({
        title: `Low stock: ${item.name}`,
        description: `${item.available.toLocaleString()} ${item.unit} available, reorder level ${item.reorderLevel.toLocaleString()}.`,
        tone: 'alert',
      });
    };

    // QC: a new inspection refreshes QC data; a batch put on hold is an alert for everyone.
    const onInspection = () => dispatch(baseApi.util.invalidateTags(['Qc']));
    const onRejectRate = ({ batchCode, rate, limit, hold }) => {
      dispatch(baseApi.util.invalidateTags(['Qc', 'Schedule']));
      if (!hold) return;
      toastRef.current({
        title: `QC hold on ${batchCode}`,
        description: `Reject rate ${(rate * 100).toFixed(1)}% is above the ${(limit * 100).toFixed(0)}% limit.`,
        tone: 'alert',
      });
    };
    socket.on(E.QC_INSPECTION, onInspection);
    socket.on(E.QC_REJECT_RATE, onRejectRate);
    socket.on(E.SIM_PROGRESS, onProgress);
    socket.on(E.SIM_STATUS, onStatus);
    socket.on(E.BOTTLENECK_DETECTED, onDetected);
    socket.on(E.SCHEDULE_UPDATED, onSchedule);
    socket.on(E.INVENTORY_LOW_STOCK, onLowStock);
    return () => {
      socket.off(E.QC_INSPECTION, onInspection);
      socket.off(E.QC_REJECT_RATE, onRejectRate);
      socket.off(E.SIM_PROGRESS, onProgress);
      socket.off(E.SIM_STATUS, onStatus);
      socket.off(E.BOTTLENECK_DETECTED, onDetected);
      socket.off(E.SCHEDULE_UPDATED, onSchedule);
      socket.off(E.INVENTORY_LOW_STOCK, onLowStock);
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

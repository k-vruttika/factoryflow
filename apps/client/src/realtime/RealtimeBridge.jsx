import { useEffect, useRef } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { SOCKET_EVENTS as E, ACTIVE_RUN_STATUSES } from '@factoryflow/shared';
import { useToast } from '../components/ui';
import { selectAccessToken, selectCurrentUser } from '../store/authSlice.js';
import { baseApi } from '../store/api.js';
import { optimiserApi } from '../store/optimiserApi.js';
import { simulationApi } from '../store/simulationApi.js';
import { maintenanceApi } from '../store/maintenanceApi.js';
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
    // Stock and QC changes refresh their data for everyone; who is alerted about them is decided
    // on the server by the notification rules (module 17) and arrives as notification:new.
    const onLowStock = () => dispatch(baseApi.util.invalidateTags(['Inventory']));

    // QC: a new inspection refreshes QC data; a batch put on hold is an alert for everyone.
    const onInspection = () => dispatch(baseApi.util.invalidateTags(['Qc']));
    const onRejectRate = () => dispatch(baseApi.util.invalidateTags(['Qc', 'Schedule']));
    // Maintenance: the board, machine status and the preventive plan follow live.
    const onWorkOrder = () =>
      dispatch(baseApi.util.invalidateTags(['WorkOrders', 'Technicians', 'Preventive']));
    const onMachine = () => dispatch(baseApi.util.invalidateTags(['Machines']));
    // A notification for me: the bell count updates at once; warnings and critical alerts toast.
    const onNotification = ({ notification, unread }) => {
      dispatch(maintenanceApi.util.upsertQueryData('getUnreadCount', undefined, unread));
      dispatch(baseApi.util.invalidateTags(['Notifications']));
      if (notification.severity === 'info') return;
      toastRef.current({
        title: notification.title,
        description: notification.body,
        tone: notification.severity === 'critical' ? 'alert' : 'neutral',
      });
    };
    // A shift was logged (module 12): OEE figures and the shift log change.
    // An optimisation moved on (module 08): its page and the list follow live.
    const onOptimiser = ({ job }) => {
      dispatch(optimiserApi.util.upsertQueryData('getOptimiserJob', job.id, job));
      dispatch(baseApi.util.invalidateTags([{ type: 'Optimiser', id: 'LIST' }]));
    };
    const onProduction = () =>
      dispatch(baseApi.util.invalidateTags(['Oee', 'ProductionLogs', 'Audit']));
    // An AI fix was proposed, verified, rejected or applied (module 09).
    const onSuggestion = () =>
      dispatch(baseApi.util.invalidateTags([{ type: 'Ai', id: 'SUGGESTIONS' }]));
    socket.on(E.AI_SUGGESTION, onSuggestion);
    // Bottleneck prediction (module 07): a model was trained, or a finished run has warnings.
    const onModel = () => dispatch(baseApi.util.invalidateTags(['Prediction']));
    const onPredictionAlert = ({ alerts, horizonMin }) => {
      dispatch(baseApi.util.invalidateTags(['Prediction']));
      const first = alerts?.[0];
      if (!first) return;
      toastRef.current({
        title: `Early warning: ${first.machineCode} likely to become the bottleneck`,
        description: `${first.cause} · ${Math.round(first.probability * 100)}% · up to ${horizonMin} min ahead (simulated)`,
      });
    };
    socket.on(E.PREDICTION_MODEL, onModel);
    socket.on(E.PREDICTION_ALERT, onPredictionAlert);
    socket.on(E.WORKORDER_UPDATED, onWorkOrder);
    socket.on(E.WORKORDER_ASSIGNED, onWorkOrder);
    socket.on(E.MACHINE_STATUS, onMachine);
    socket.on(E.PRODUCTION_LOGGED, onProduction);
    socket.on(E.OPTIMISER_PROGRESS, onOptimiser);
    socket.on(E.NOTIFICATION_NEW, onNotification);
    socket.on(E.QC_INSPECTION, onInspection);
    socket.on(E.QC_REJECT_RATE, onRejectRate);
    socket.on(E.SIM_PROGRESS, onProgress);
    socket.on(E.SIM_STATUS, onStatus);
    socket.on(E.BOTTLENECK_DETECTED, onDetected);
    socket.on(E.SCHEDULE_UPDATED, onSchedule);
    socket.on(E.INVENTORY_LOW_STOCK, onLowStock);
    return () => {
      socket.off(E.AI_SUGGESTION, onSuggestion);
      socket.off(E.PREDICTION_MODEL, onModel);
      socket.off(E.PREDICTION_ALERT, onPredictionAlert);
      socket.off(E.WORKORDER_UPDATED, onWorkOrder);
      socket.off(E.WORKORDER_ASSIGNED, onWorkOrder);
      socket.off(E.MACHINE_STATUS, onMachine);
      socket.off(E.PRODUCTION_LOGGED, onProduction);
      socket.off(E.OPTIMISER_PROGRESS, onOptimiser);
      socket.off(E.NOTIFICATION_NEW, onNotification);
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

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRecordInspectionMutation, useSyncInspectionsMutation } from '../../store/qcApi.js';
import { enqueue, onQueueChange, pending, remove } from './offlineQueue.js';

const SYNC_EVERY_MS = 20_000;
const SYNC_CHUNK = 200;

/** True while the browser reports a network connection. */
export function useOnline() {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** A request that never reached the server (or a server that could not answer). */
const isNetworkError = (error) =>
  ['FETCH_ERROR', 'TIMEOUT_ERROR'].includes(error?.status) ||
  (typeof error?.status === 'number' && error.status >= 502);

/**
 * Recording and syncing for the QC station. `record(input)` sends at once when online and
 * queues in IndexedDB when offline or when the request fails on the network; the queue is
 * synced when the connection returns, every 20 s while anything waits, and on "Sync now".
 * Returns { online, queue, syncing, rejected, record, syncNow, dismissRejected }.
 */
export function useQcSync() {
  const online = useOnline();
  const [queue, setQueue] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [rejected, setRejected] = useState([]);
  const [send] = useRecordInspectionMutation();
  const [sync] = useSyncInspectionsMutation();
  const busy = useRef(false);

  const refresh = useCallback(() => pending().then(setQueue), []);
  useEffect(() => {
    refresh();
    return onQueueChange(refresh);
  }, [refresh]);

  const syncNow = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setSyncing(true);
    try {
      const items = await pending();
      for (let i = 0; i < items.length; i += SYNC_CHUNK) {
        const chunk = items.slice(i, i + SYNC_CHUNK);
        const body = chunk.map(({ queuedAt, ...rest }) => rest);
        const result = await sync(body);
        if (result.error) break; // still offline, or the server is down: try again later
        const refused = result.data.results.filter((r) => r.status === 'rejected');
        if (refused.length) {
          setRejected((list) => [
            ...list,
            ...refused.map((r) => ({
              ...chunk.find((c) => c.clientId === r.clientId),
              error: r.error,
            })),
          ]);
        }
        await remove(result.data.results.map((r) => r.clientId));
      }
    } finally {
      busy.current = false;
      setSyncing(false);
    }
  }, [sync]);

  // Back online, or something waits: sync now and then every 20 s.
  useEffect(() => {
    if (!online || queue.length === 0) return undefined;
    syncNow();
    const timer = setInterval(syncNow, SYNC_EVERY_MS);
    return () => clearInterval(timer);
  }, [online, queue.length, syncNow]);

  /** Returns { status: 'sent', inspection, batch } | { status: 'queued' } | { status: 'rejected', error }. */
  const record = useCallback(
    async (input) => {
      if (!online) {
        await enqueue(input);
        return { status: 'queued' };
      }
      const result = await send(input);
      // The server's own status (created or duplicate) must not replace ours.
      if (result.data) return { ...result.data, serverStatus: result.data.status, status: 'sent' };
      if (isNetworkError(result.error)) {
        await enqueue(input);
        return { status: 'queued' };
      }
      return { status: 'rejected', error: result.error };
    },
    [online, send],
  );

  return {
    online,
    queue,
    syncing,
    rejected,
    record,
    syncNow,
    dismissRejected: () => setRejected([]),
  };
}

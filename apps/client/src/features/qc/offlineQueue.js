// The QC station's offline queue (module 15): inspections recorded without a network wait in
// IndexedDB until they are synced. Each one keeps the clientId made when it was recorded, so a
// sync that is retried (or a tab that sends twice) never creates a second inspection.
//
// Without IndexedDB (private windows in some browsers, tests) the queue lives in memory for the
// session, which still covers a dropped connection.

const DB = 'factoryflow-qc';
const STORE = 'pendingInspections';
const memory = new Map();
let dbPromise = null;
const listeners = new Set();

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'clientId' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const result = fn(store);
    t.oncomplete = () => resolve(result?.result);
    t.onerror = () => reject(t.error);
  });
}

const notify = () => listeners.forEach((fn) => fn());

/** Subscribe to queue changes; returns an unsubscribe function. */
export function onQueueChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Add an inspection (with its clientId) to the queue. */
export async function enqueue(inspection) {
  const item = { ...inspection, queuedAt: new Date().toISOString() };
  const db = await openDb();
  if (db) await tx(db, 'readwrite', (s) => s.put(item));
  else memory.set(item.clientId, item);
  notify();
}

/** Everything waiting, oldest inspection first. */
export async function pending() {
  const db = await openDb();
  const all = db ? await tx(db, 'readonly', (s) => s.getAll()) : [...memory.values()];
  return (all ?? []).sort((a, b) => (a.inspectedAt < b.inspectedAt ? -1 : 1));
}

/** Drop synced (or refused) inspections from the queue. */
export async function remove(clientIds) {
  if (clientIds.length === 0) return;
  const db = await openDb();
  if (db) await tx(db, 'readwrite', (s) => clientIds.forEach((id) => s.delete(id)));
  else clientIds.forEach((id) => memory.delete(id));
  notify();
}

/** For tests: empty the in-memory queue. */
export function resetMemoryQueue() {
  memory.clear();
  notify();
}

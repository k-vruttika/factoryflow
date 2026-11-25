// Worker-thread entry: runs the replications of one simulation off the API's event loop.
// Messages in: { id, config, seed, replications, shiftMinutes }.
// Messages out: { id, type: 'progress', completed, total } after each replication, then
// { id, type: 'done', result } or { id, type: 'error', message }.
// Cancelling is done by the pool terminating this thread.
import { parentPort } from 'node:worker_threads';
import { runReplications } from '@factoryflow/sim-engine';

/** Replication 0 is stored: per-minute samples and the incident events. */
const DETAIL = { timeline: { bucketSec: 60 }, events: true };

parentPort.on('message', ({ id, config, seed, replications, shiftMinutes }) => {
  try {
    const result = runReplications(config, {
      seed,
      replications,
      shiftMinutes,
      warmupMinutes: config.warmupMin ?? 0,
      detail: DETAIL,
      onReplication: (i) =>
        parentPort.postMessage({ id, type: 'progress', completed: i + 1, total: replications }),
    });
    parentPort.postMessage({ id, type: 'done', result });
  } catch (err) {
    parentPort.postMessage({ id, type: 'error', message: err.message });
  }
});

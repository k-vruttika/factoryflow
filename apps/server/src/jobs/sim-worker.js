// Worker-thread entry: runs the replications of one simulation off the API's event loop.
// Messages in: { id, config, seed, replications, shiftMinutes }.
// Messages out: { id, type: 'progress', completed, total } after each replication,
// { id, type: 'ticks', bucketSec, machines, flow } once replication 0 is done (its per-minute
// states and unit flow, for live views), then { id, type: 'done', result } or { id, type: 'error', message }.
// Cancelling is done by the pool terminating this thread.
import { parentPort } from 'node:worker_threads';
import { computeRun } from './sim-compute.js';

parentPort.on('message', ({ id, config, seed, replications, shiftMinutes }) => {
  try {
    const result = computeRun(
      { config, seed, replications, shiftMinutes },
      {
        onTicks: (ticks) => parentPort.postMessage({ id, type: 'ticks', ...ticks }),
        onProgress: (completed, total) =>
          parentPort.postMessage({ id, type: 'progress', completed, total }),
      },
    );
    parentPort.postMessage({ id, type: 'done', result });
  } catch (err) {
    parentPort.postMessage({ id, type: 'error', message: err.message });
  }
});

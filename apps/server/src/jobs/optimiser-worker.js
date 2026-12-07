// Worker thread: runs one cost-aware optimisation (module 08) off the API's event loop.
// workerData: { config, options } (options as for optimise() in the engine, without callbacks).
// Posts { type: 'generation', ... } after each generation, then { type: 'done', result } or
// { type: 'error', message }. Cancelling is done by terminating this thread.
import { parentPort, workerData } from 'node:worker_threads';
import { optimise } from '@factoryflow/sim-engine';

try {
  const result = optimise(workerData.config, {
    ...workerData.options,
    onGeneration: (g) => parentPort.postMessage({ type: 'generation', ...g }),
  });
  parentPort.postMessage({ type: 'done', result });
} catch (err) {
  parentPort.postMessage({ type: 'error', message: err.message });
}

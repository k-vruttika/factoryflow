import { Worker } from 'node:worker_threads';

const WORKER_URL = new URL('./sim-worker.js', import.meta.url);

/** The run was cancelled: its worker was terminated. */
export class SimulationCancelled extends Error {
  constructor() {
    super('Simulation cancelled');
    this.name = 'SimulationCancelled';
  }
}

/** The engine rejected the input (deterministic: retrying will not help). */
export class SimulationInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SimulationInputError';
  }
}

/**
 * A fixed-size pool of worker threads running the simulation engine. `run` queues a task when
 * every worker is busy. Aborting a task's signal terminates its worker (the engine is
 * synchronous, so that is the only way to stop it mid-replication) and a fresh worker replaces
 * it on the next task. A crashed worker is dropped the same way.
 */
export function createSimPool({ size, logger, workerUrl = WORKER_URL }) {
  const idle = [];
  const workers = new Set();
  const waiting = [];
  let busy = 0;
  let seq = 0;
  let closed = false;

  function spawn() {
    const worker = new Worker(workerUrl);
    workers.add(worker);
    worker.on('exit', () => workers.delete(worker));
    return worker;
  }

  function dispatch() {
    while (!closed && waiting.length > 0 && (idle.length > 0 || workers.size < size)) {
      const job = waiting.shift();
      if (job.signal?.aborted) {
        job.reject(new SimulationCancelled());
        continue;
      }
      execute(idle.pop() ?? spawn(), job);
    }
  }

  function execute(worker, job) {
    const id = ++seq;
    busy += 1;
    let settled = false;

    const finish = (keep) => {
      settled = true;
      busy -= 1;
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
      job.signal?.removeEventListener('abort', onAbort);
      if (keep && !closed) idle.push(worker);
      else worker.terminate().catch(() => {});
      dispatch();
    };
    function onMessage(msg) {
      if (msg.id !== id || settled) return;
      if (msg.type === 'progress' || msg.type === 'ticks') {
        try {
          if (msg.type === 'progress') job.onProgress?.(msg);
          else job.onTicks?.(msg);
        } catch (err) {
          logger?.warn({ err }, `Simulation ${msg.type} handler failed`);
        }
      } else if (msg.type === 'done') {
        finish(true);
        job.resolve(msg.result);
      } else if (msg.type === 'error') {
        finish(true);
        job.reject(new SimulationInputError(msg.message));
      }
    }
    function onError(err) {
      if (settled) return;
      finish(false);
      job.reject(err);
    }
    function onExit(code) {
      if (settled) return;
      finish(false);
      job.reject(new Error(`Simulation worker exited with code ${code}`));
    }
    function onAbort() {
      if (settled) return;
      finish(false);
      job.reject(new SimulationCancelled());
    }

    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
    job.signal?.addEventListener('abort', onAbort, { once: true });
    worker.postMessage({ id, ...job.task });
  }

  return {
    /** Run { config, seed, replications, shiftMinutes }. Resolves with the Monte Carlo result. */
    run(task, { onProgress, onTicks, signal } = {}) {
      return new Promise((resolve, reject) => {
        if (closed) return reject(new Error('Simulation pool is closed'));
        if (signal?.aborted) return reject(new SimulationCancelled());
        waiting.push({ task, onProgress, onTicks, signal, resolve, reject });
        dispatch();
      });
    },
    stats: () => ({ size, workers: workers.size, busy, waiting: waiting.length }),
    async close() {
      closed = true;
      for (const job of waiting.splice(0)) job.reject(new Error('Simulation pool is closed'));
      await Promise.all([...workers].map((w) => w.terminate().catch(() => {})));
    },
  };
}

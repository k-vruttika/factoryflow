// Pure JS discrete-event simulation engine (modules 03 and 04). Must not use Node or DOM APIs:
// it runs in the server's worker threads, in tests and (later) in the browser.

export const SIM_ENGINE_VERSION = '0.7.0';

export { detectBottlenecks, traceFromTicks } from './bottleneck.js';

export { createRng, mix32, mulberry32, replicationSeed, streamSeed, toSeed } from './rng.js';
export { EventQueue } from './heap.js';
export { createSampler, meanOf } from './distributions.js';
export {
  ACTIVE_CAUSES,
  DEFAULT_PACK_SIZE,
  EVENT_TYPES,
  FLOW_DEFAULTS,
  MACHINE_STATES,
  UNIT_EVENTS,
  SimulationStopped,
  mergeActivePeriods,
  simulate,
} from './engine.js';
export { summarize, tCritical95 } from './stats.js';
export {
  KPI_KEYS,
  MACHINE_KPI_KEYS,
  runReplications,
  summariseReplications,
} from './montecarlo.js';
export { MOCK_MACHINES, MOCK_SCRIPT, mockEventStream, mockEvents } from './mock-stream.js';
export {
  OPTIMISER_DEFAULTS,
  applyGenes,
  baselineGenes,
  optimise,
  profitOf,
  verify as verifyOptimisation,
} from './optimiser.js';

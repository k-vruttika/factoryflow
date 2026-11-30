import { z } from 'zod';
import { isoDateSchema, listQuerySchema, objectIdSchema, sortSchema } from './common.js';
import {
  MACHINE_TYPES,
  formatCycleTime,
  lineNameSchema,
  machineInputSchema,
  orderFlow,
} from './lines.js';
import { PRODUCT_TYPE_VALUES } from './products.js';

// ---- limits and defaults ----

export const SIM_LIMITS = Object.freeze({
  maxReplications: 100,
  minShiftMinutes: 15,
  maxShiftMinutes: 1440,
  maxSeed: 4_294_967_295,
  maxBatches: 50,
  maxReworkAttempts: 5,
});

export const SIM_DEFAULTS = Object.freeze({
  replications: 10,
  shiftMinutes: 480,
  /** Units that fit between two machines with no buffer node between them (a short conveyor). */
  linkBuffer: 2,
});

export const RUN_STATUSES = Object.freeze({
  QUEUED: 'queued',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});
export const RUN_STATUS_VALUES = Object.freeze(Object.values(RUN_STATUSES));
export const ACTIVE_RUN_STATUSES = Object.freeze([RUN_STATUSES.QUEUED, RUN_STATUSES.RUNNING]);
export const RUN_STATUS_LABELS = Object.freeze({
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
});

/** Run KPIs (each with a 95% confidence interval), in display order. */
export const RUN_KPIS = Object.freeze([
  { key: 'throughputPerHour', label: 'Throughput', unit: 'units/h', digits: 0, better: 'higher' },
  { key: 'output', label: 'Good output', unit: 'units', digits: 0, better: 'higher' },
  {
    key: 'utilisation',
    label: 'Utilisation',
    unit: '%',
    digits: 1,
    percent: true,
    better: 'higher',
  },
  { key: 'wip', label: 'WIP', unit: 'units', digits: 1, better: 'lower' },
  { key: 'avgQueue', label: 'Avg queue', unit: 'units', digits: 2, better: 'lower' },
  { key: 'rejects', label: 'Rejects', unit: 'units', digits: 0, better: 'lower' },
]);

// ---- scenario config (the engine input) ----

const num = (message = 'Enter a number') => z.number({ error: message });
const int = (message = 'Enter a whole number') => num(message).int('Must be a whole number');

export const scenarioStationSchema = machineInputSchema
  .extend({
    /** The machine's id in the line the scenario was taken from. */
    id: objectIdSchema,
    /** Units that can wait in front of this machine. */
    bufferCapacity: int().min(1, 'At least 1').max(100_000),
    /** Name of the buffer node in front of it, when there is one. */
    bufferName: z.string().max(60).nullable().default(null),
  })
  .strict();

export const arrivalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('saturated') }).strict(),
  z
    .object({
      kind: z.literal('poisson'),
      ratePerMin: num().positive('Must be more than 0').max(10_000, 'At most 10000 per minute'),
    })
    .strict(),
]);

export const batchSchema = z
  .object({
    productId: objectIdSchema.nullable().default(null),
    name: z.string().trim().min(1, 'Name is required').max(80),
    productType: z.enum(PRODUCT_TYPE_VALUES, { error: 'Pick a product type' }),
    quantity: int().min(1, 'At least 1').max(10_000_000),
    /** Set when the batch comes from a line's production schedule (module 10). */
    batchId: objectIdSchema.nullable().optional(),
    orderCode: z.string().max(40).nullable().optional(),
  })
  .strict();

export const reworkRouteSchema = z
  .object({
    /** The machine that rejects (usually QC). */
    fromId: objectIdSchema,
    /** The machine the reject goes back to: the same one or an earlier one. */
    toId: objectIdSchema,
    maxAttempts: int().min(1).max(SIM_LIMITS.maxReworkAttempts).default(1),
  })
  .strict();

const configFields = {
  /** Where the snapshot came from. */
  line: z.object({ id: objectIdSchema, name: z.string(), version: int().min(1) }).strict(),
  stations: z.array(scenarioStationSchema).min(1, 'A scenario needs at least one machine').max(40),
  arrival: arrivalSchema.default({ kind: 'saturated' }),
  /** Production sequence. Empty: one product with unlimited supply (no changeovers). */
  batches: z.array(batchSchema).max(SIM_LIMITS.maxBatches).default([]),
  rework: z.array(reworkRouteSchema).max(40).default([]),
  breakdowns: z.boolean().default(true),
  /** Minutes at the start of each shift left out of the statistics. */
  warmupMin: num().min(0, 'Cannot be negative').max(600, 'At most 600 min').default(0),
};

/** Structural rules of a config: unique ids and codes, rework routes that go back upstream. */
export function scenarioConfigIssues(config) {
  const issues = [];
  const stations = config.stations ?? [];
  const index = new Map();
  const codes = new Set();
  stations.forEach((s, i) => {
    if (index.has(s.id)) issues.push({ path: ['stations', i, 'id'], message: 'Duplicate machine' });
    index.set(s.id, i);
    const code = String(s.code).toUpperCase();
    if (codes.has(code))
      issues.push({ path: ['stations', i, 'code'], message: `Duplicate code ${s.code}` });
    codes.add(code);
  });
  const froms = new Set();
  (config.rework ?? []).forEach((r, i) => {
    const from = index.get(r.fromId);
    const to = index.get(r.toId);
    const path = ['rework', i];
    if (from === undefined) issues.push({ path: [...path, 'fromId'], message: 'Unknown machine' });
    if (to === undefined) issues.push({ path: [...path, 'toId'], message: 'Unknown machine' });
    if (from !== undefined && to !== undefined && to > from) {
      issues.push({
        path: [...path, 'toId'],
        message: 'Rework goes back to the same or an earlier machine',
      });
    }
    if (froms.has(r.fromId))
      issues.push({ path: [...path, 'fromId'], message: 'One route per machine' });
    froms.add(r.fromId);
  });
  if (config.warmupMin >= SIM_LIMITS.maxShiftMinutes) {
    issues.push({ path: ['warmupMin'], message: 'Warm-up must be shorter than a shift' });
  }
  return issues;
}

const refineConfig = (value, ctx) => {
  for (const { path, message } of scenarioConfigIssues(value)) {
    ctx.addIssue({ code: 'custom', path, message });
  }
};

export const scenarioConfigSchema = z.object(configFields).strict().superRefine(refineConfig);

/**
 * The scenario config of a line (its design as the API returns it): machines in flow order,
 * each with the capacity of the buffer node in front of it (SIM_DEFAULTS.linkBuffer when there
 * is none), and a rework route from every QC inspection back to the machine before it.
 * Returns { config } or { error } when the machines do not form one connected flow.
 */
export function lineToScenarioConfig(line, overrides = {}) {
  const machines = new Map((line.machines ?? []).map((m) => [m.id, m]));
  const buffers = new Map((line.buffers ?? []).map((b) => [b.id, b]));
  const next = new Map((line.layout?.edges ?? []).map((e) => [e.from, e.to]));
  const order = orderFlow(line.layout);

  // Split the flow into chains (consecutive nodes joined by an edge) and keep those with machines.
  const chains = [];
  let chain = [];
  order.forEach((id, i) => {
    if (i > 0 && next.get(order[i - 1]) !== id) {
      chains.push(chain);
      chain = [];
    }
    chain.push(id);
  });
  if (chain.length) chains.push(chain);
  const withMachines = chains.filter((c) => c.some((id) => machines.has(id)));
  if (withMachines.length === 0) return { error: 'The line has no machines yet' };
  if (withMachines.length > 1) {
    return { error: 'Connect all machines of the line into one flow before simulating it' };
  }

  const stations = [];
  let pending = null; // buffer nodes since the last machine
  for (const id of withMachines[0]) {
    const buffer = buffers.get(id);
    if (buffer) {
      pending = {
        capacity: (pending?.capacity ?? 0) + buffer.capacity,
        name: pending?.name ?? buffer.name,
      };
      continue;
    }
    const m = machines.get(id);
    if (!m) continue;
    stations.push({
      id: m.id,
      code: m.code,
      name: m.name,
      type: m.type,
      speed: m.speed,
      cycleTime: { ...m.cycleTime },
      mtbfMin: m.mtbfMin,
      mttrMin: m.mttrMin,
      changeover: {
        sameTypeMin: m.changeover.sameTypeMin,
        crossTypeMin: m.changeover.crossTypeMin,
      },
      rejectRate: m.rejectRate,
      bufferCapacity: Math.min(100_000, pending?.capacity ?? SIM_DEFAULTS.linkBuffer),
      bufferName: pending?.name ?? null,
    });
    pending = null;
  }
  const rework = stations.flatMap((s, i) =>
    s.type === MACHINE_TYPES.QC_INSPECTION && i > 0
      ? [{ fromId: s.id, toId: stations[i - 1].id, maxAttempts: 1 }]
      : [],
  );
  return {
    config: {
      line: { id: line.id, name: line.name, version: line.version },
      stations,
      arrival: { kind: 'saturated' },
      batches: [],
      rework,
      breakdowns: true,
      warmupMin: 0,
      ...overrides,
    },
  };
}

// ---- config diff (scenario compare and version history) ----

const STATION_FIELDS = [
  ['speed', 'speed', (v) => `${v}/min`],
  ['cycleTime', 'cycle time', formatCycleTime],
  ['mtbfMin', 'MTBF', (v) => `${v} min`],
  ['mttrMin', 'MTTR', (v) => `${v} min`],
  ['rejectRate', 'reject rate', (v) => `${Number((v * 100).toFixed(3))}%`],
  ['changeover', 'changeover', (v) => `${v.sameTypeMin} / ${v.crossTypeMin} min`],
  ['bufferCapacity', 'buffer', (v) => `${v} units`],
  ['name', 'name', String],
];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const describeArrival = (a) =>
  a?.kind === 'poisson' ? `random, ${a.ratePerMin}/min` : 'always available';
const describeBatches = (bs) =>
  bs?.length
    ? bs.map((b) => `${b.name} × ${b.quantity.toLocaleString('en-US')}`).join(', ')
    : 'one product, unlimited';

/**
 * Differences between two scenario configs, as readable rows:
 * [{ path, label, before, after }], e.g. { label: 'M02 Filler · speed', before: '50/min', after: '60/min' }.
 */
export function diffScenarioConfigs(a, b) {
  const rows = [];
  const add = (path, label, before, after) => rows.push({ path, label, before, after });
  const aStations = new Map((a?.stations ?? []).map((s) => [s.id, s]));
  const bStations = new Map((b?.stations ?? []).map((s) => [s.id, s]));
  for (const s of b?.stations ?? []) {
    const old = aStations.get(s.id);
    if (!old) {
      add(`stations.${s.id}`, `${s.code} ${s.name}`, 'not in the line', 'added');
      continue;
    }
    for (const [key, label, fmt] of STATION_FIELDS) {
      if (!same(old[key], s[key])) {
        add(
          `stations.${s.id}.${key}`,
          `${s.code} ${s.name} · ${label}`,
          fmt(old[key]),
          fmt(s[key]),
        );
      }
    }
  }
  for (const s of a?.stations ?? []) {
    if (!bStations.has(s.id))
      add(`stations.${s.id}`, `${s.code} ${s.name}`, 'in the line', 'removed');
  }
  if (!same(a?.arrival, b?.arrival)) {
    add('arrival', 'Arrivals', describeArrival(a?.arrival), describeArrival(b?.arrival));
  }
  if (!same(a?.batches, b?.batches)) {
    add('batches', 'Batches', describeBatches(a?.batches), describeBatches(b?.batches));
  }
  if (!same(a?.rework, b?.rework)) {
    const code = (cfg, id) => cfg?.stations?.find((s) => s.id === id)?.code ?? '?';
    const fmt = (cfg) =>
      cfg?.rework?.length
        ? cfg.rework
            .map((r) => `${code(cfg, r.fromId)} → ${code(cfg, r.toId)} ×${r.maxAttempts}`)
            .join(', ')
        : 'none (rejects are scrapped)';
    add('rework', 'Rework routes', fmt(a), fmt(b));
  }
  if (a?.breakdowns !== b?.breakdowns) {
    const fmt = (v) => (v === false ? 'off' : 'on');
    add('breakdowns', 'Breakdowns', fmt(a?.breakdowns), fmt(b?.breakdowns));
  }
  if (a?.warmupMin !== b?.warmupMin) {
    add('warmupMin', 'Warm-up', `${a?.warmupMin ?? 0} min`, `${b?.warmupMin ?? 0} min`);
  }
  return rows;
}

// ---- scenario API ----

const scenarioName = lineNameSchema;
const descriptionSchema = z.string().trim().max(500);

export const createScenarioSchema = z
  .object({
    lineId: objectIdSchema,
    name: scenarioName,
    description: descriptionSchema.default(''),
    /** Omit to snapshot the line as it is now. */
    config: scenarioConfigSchema.optional(),
  })
  .strict();

/** PUT /scenarios/:id. `version` is the version the edit started from; stale -> 409. */
export const updateScenarioSchema = z
  .object({
    version: int().min(1),
    name: scenarioName,
    description: descriptionSchema,
    config: scenarioConfigSchema,
  })
  .strict();

export const cloneScenarioSchema = z
  .object({ name: scenarioName.optional(), description: descriptionSchema.optional() })
  .strict();

export const SCENARIO_SORT_FIELDS = Object.freeze(['name', 'createdAt', 'updatedAt']);
export const scenarioListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(SCENARIO_SORT_FIELDS).default('-updatedAt'),
  lineId: objectIdSchema.optional(),
  plantId: objectIdSchema.optional(),
});

// ---- simulation API ----

export const seedSchema = int().min(0).max(SIM_LIMITS.maxSeed);

export const createSimulationSchema = z
  .object({
    scenarioId: objectIdSchema,
    /** Omit for a random seed; the run stores it, so it can be repeated exactly. */
    seed: seedSchema.optional(),
    replications: int()
      .min(1, 'At least 1')
      .max(SIM_LIMITS.maxReplications, `At most ${SIM_LIMITS.maxReplications}`)
      .default(SIM_DEFAULTS.replications),
    shiftMinutes: int()
      .min(SIM_LIMITS.minShiftMinutes, `At least ${SIM_LIMITS.minShiftMinutes} min`)
      .max(SIM_LIMITS.maxShiftMinutes, `At most ${SIM_LIMITS.maxShiftMinutes} min`)
      .default(SIM_DEFAULTS.shiftMinutes),
    /** Client-chosen key: sending the same key again returns the same run (no double queue). */
    idempotencyKey: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,100}$/, 'Use 8-100 letters, digits, - or _')
      .optional(),
  })
  .strict();

export const SIMULATION_SORT_FIELDS = Object.freeze(['createdAt']);
export const simulationListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(SIMULATION_SORT_FIELDS).default('-createdAt'),
  scenarioId: objectIdSchema.optional(),
  lineId: objectIdSchema.optional(),
  status: z.enum(RUN_STATUS_VALUES).optional(),
  /** Default: scenario runs only (AI verification runs are listed with purpose=verification). */
  purpose: z.enum(['scenario', 'verification']).default('scenario'),
  plantId: objectIdSchema.optional(),
});

/** GET /simulations/:id/events: runEvents of the stored replication (replication 0). */
export const RUN_EVENT_TYPES = Object.freeze([
  'sample',
  'breakdown',
  'repair',
  'changeover',
  'rework',
]);
export const runEventsQuerySchema = z.object({
  type: z.enum(RUN_EVENT_TYPES).optional(),
  machineId: objectIdSchema.optional(),
  fromSec: z.coerce.number().min(0).optional(),
  toSec: z.coerce.number().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(1000),
});

// ---- response shapes ----

const userRefSchema = z.object({ id: objectIdSchema, name: z.string() }).nullable();

export const scenarioSchema = z.object({
  id: objectIdSchema,
  plantId: objectIdSchema,
  lineId: objectIdSchema,
  name: z.string(),
  description: z.string(),
  version: z.number().int(),
  parentId: objectIdSchema.nullable(),
  config: z.object(configFields),
  history: z.array(
    z.object({
      version: z.number().int(),
      at: isoDateSchema,
      by: userRefSchema,
      action: z.enum(['create', 'update', 'clone']),
      changes: z.array(z.string()),
    }),
  ),
  createdBy: userRefSchema,
  updatedBy: userRefSchema,
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const ciSchema = z.object({
  n: z.number().int(),
  mean: z.number().nullable(),
  sd: z.number().nullable(),
  halfWidth: z.number().nullable(),
  lo: z.number().nullable(),
  hi: z.number().nullable(),
});

const machineResultSchema = z.object({
  id: z.string(),
  code: z.string().nullable(),
  name: z.string().nullable(),
  utilisation: ciSchema,
  output: ciSchema,
  rejects: ciSchema,
  avgQueue: ciSchema,
  breakdowns: ciSchema,
  changeovers: ciSchema,
  stateShare: z.record(z.string(), z.number()),
});

export const simulationRunSchema = z.object({
  id: objectIdSchema,
  plantId: objectIdSchema,
  lineId: objectIdSchema,
  scenarioId: objectIdSchema,
  scenarioName: z.string(),
  scenarioVersion: z.number().int(),
  seed: z.number().int(),
  replications: z.number().int(),
  shiftMinutes: z.number().int(),
  status: z.enum(RUN_STATUS_VALUES),
  progress: z.object({ completed: z.number().int(), total: z.number().int() }),
  /** Means of each KPI over the replications. */
  kpis: z.record(z.string(), z.number().nullable()).nullable(),
  /** 95% confidence interval of each KPI. */
  ci: z.record(z.string(), ciSchema).nullable(),
  machines: z.array(machineResultSchema).nullable(),
  perReplication: z
    .array(z.object({ seed: z.number().int(), kpis: z.record(z.string(), z.number()) }))
    .nullable(),
  config: z.object(configFields),
  /** verification: a re-simulation of an AI fix (module 09). */
  purpose: z.enum(['scenario', 'verification']),
  suggestionId: objectIdSchema.nullable(),
  attempt: z.number().int(),
  error: z.string().nullable(),
  createdBy: userRefSchema,
  queuedAt: isoDateSchema,
  startedAt: isoDateSchema.nullable(),
  finishedAt: isoDateSchema.nullable(),
  durationMs: z.number().nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

/** List item: the run without its config, machines and per-replication KPIs. */
export const simulationRunSummarySchema = simulationRunSchema.omit({
  config: true,
  machines: true,
  perReplication: true,
});

export const runEventSchema = z.object({
  t: z.number(),
  type: z.enum(RUN_EVENT_TYPES),
  machineId: z.string(),
  data: z.record(z.string(), z.unknown()),
});

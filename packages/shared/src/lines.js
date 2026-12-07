import { z } from 'zod';
import { isoDateSchema, listQuerySchema, objectIdSchema, sortSchema } from './common.js';

// ---- machines ----

export const MACHINE_TYPES = Object.freeze({
  RINSER: 'rinser',
  FILLER: 'filler',
  CAPPER: 'capper',
  SEALER: 'sealer',
  LABELLER: 'labeller',
  QC_INSPECTION: 'qcInspection',
  PACKER: 'packer',
  PALLETISER: 'palletiser',
  // Solid packaging (biscuits, tablets)
  FEEDER: 'feeder',
  FORMER: 'former',
  OVEN: 'oven',
  COOLER: 'cooler',
  WRAPPER: 'wrapper',
  CARTONER: 'cartoner',
  // Powder filling
  SIFTER: 'sifter',
  BLENDER: 'blender',
  AUGER_FILLER: 'augerFiller',
  CHECKWEIGHER: 'checkweigher',
  CASE_PACKER: 'casePacker',
});
export const MACHINE_TYPE_VALUES = Object.freeze(Object.values(MACHINE_TYPES));

export const MACHINE_TYPE_LABELS = Object.freeze({
  rinser: 'Rinser',
  filler: 'Filler',
  capper: 'Capper',
  sealer: 'Sealer',
  labeller: 'Labeller',
  qcInspection: 'QC Inspection',
  packer: 'Packer',
  palletiser: 'Palletiser',
  feeder: 'Feeder',
  former: 'Former',
  oven: 'Oven / Dryer',
  cooler: 'Cooling',
  wrapper: 'Wrapper',
  cartoner: 'Cartoner',
  sifter: 'Sifter',
  blender: 'Blender',
  augerFiller: 'Auger Filler',
  checkweigher: 'Checkweigher',
  casePacker: 'Case Packer',
});

export const CYCLE_TIME_KINDS = Object.freeze([
  'fixed',
  'normal',
  'lognormal',
  'triangular',
  'uniform',
  'exponential',
]);
export const CYCLE_TIME_LABELS = Object.freeze({
  fixed: 'Fixed',
  normal: 'Normal',
  lognormal: 'Lognormal',
  triangular: 'Triangular',
  uniform: 'Uniform',
  exponential: 'Exponential',
});

const num = (message = 'Enter a number') => z.number({ error: message });
/** Seconds per unit: more than 0, at most one hour. */
const seconds = num().positive('Must be more than 0').max(3600, 'At most 3600 s');

/** Processing time per unit, in seconds (SYNOPSIS 9.1: random processing times). */
export const cycleTimeSchema = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('fixed'), value: seconds }).strict(),
    z
      .object({
        kind: z.literal('normal'),
        mean: seconds,
        sd: num().min(0, 'Cannot be negative').max(3600, 'At most 3600 s'),
      })
      .strict(),
    z
      .object({
        kind: z.literal('lognormal'),
        mean: seconds,
        sd: num().min(0, 'Cannot be negative').max(3600, 'At most 3600 s'),
      })
      .strict(),
    z
      .object({ kind: z.literal('triangular'), min: seconds, mode: seconds, max: seconds })
      .strict()
      .refine((v) => v.min <= v.mode && v.mode <= v.max && v.min < v.max, {
        message: 'Needs min ≤ mode ≤ max, with min < max',
        path: ['mode'],
      }),
    z
      .object({ kind: z.literal('uniform'), min: seconds, max: seconds })
      .strict()
      .refine((v) => v.min < v.max, { message: 'Max must be more than min', path: ['max'] }),
    z.object({ kind: z.literal('exponential'), mean: seconds }).strict(),
  ],
  { error: `Cycle time kind must be one of ${CYCLE_TIME_KINDS.join(', ')}` },
);

/** Mean of a cycle-time distribution, in seconds. */
export function meanCycleSeconds(ct) {
  switch (ct?.kind) {
    case 'fixed':
      return ct.value;
    case 'normal':
    case 'lognormal':
    case 'exponential':
      return ct.mean;
    case 'triangular':
      return (ct.min + ct.mode + ct.max) / 3;
    case 'uniform':
      return (ct.min + ct.max) / 2;
    default:
      return Number.NaN;
  }
}

/** The parameter names of each distribution, in display and CSV order. */
export const CYCLE_TIME_PARAMS = Object.freeze({
  fixed: ['value'],
  normal: ['mean', 'sd'],
  lognormal: ['mean', 'sd'],
  triangular: ['min', 'mode', 'max'],
  uniform: ['min', 'max'],
  exponential: ['mean'],
});

/** {kind:'normal', mean:2.5, sd:0.3} -> "normal(2.5, 0.3)". Also the CSV format. */
export function formatCycleTime(ct) {
  const params = CYCLE_TIME_PARAMS[ct?.kind];
  if (!params) return '—';
  return `${ct.kind}(${params.map((p) => ct[p]).join(', ')})`;
}

/** "normal(2.5, 0.3)" -> {kind:'normal', mean:2.5, sd:0.3}; a bare number means fixed. Unvalidated. */
export function parseCycleTime(text) {
  const s = String(text ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) return { kind: 'fixed', value: Number(s) };
  const match = /^([a-z]+)\s*\(([^)]*)\)$/i.exec(s);
  if (!match) return null;
  const kind = match[1].toLowerCase();
  const params = CYCLE_TIME_PARAMS[kind];
  if (!params) return { kind };
  const values = match[2].split(',').map((v) => (v.trim() === '' ? Number.NaN : Number(v)));
  if (values.length !== params.length) return { kind, arity: values.length };
  return Object.fromEntries([['kind', kind], ...params.map((p, i) => [p, values[i]])]);
}

export const machineCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^M\d{2,3}$/, 'Use M and 2–3 digits, like M01');

const machineFields = {
  code: machineCodeSchema,
  name: z.string().trim().min(1, 'Name is required').max(60),
  type: z.enum(MACHINE_TYPE_VALUES, { error: 'Pick a machine type' }),
  /** Rated speed, units per minute. */
  speed: num().positive('Must be more than 0').max(10_000, 'At most 10000 per minute'),
  cycleTime: cycleTimeSchema,
  /** Mean time between failures, minutes. */
  mtbfMin: num().positive('Must be more than 0').max(1_000_000),
  /** Mean time to repair, minutes. */
  mttrMin: num().positive('Must be more than 0').max(100_000),
  /** Changeover minutes: between two products of the same type, and across types. */
  changeover: z
    .object({
      sameTypeMin: num().min(0, 'Cannot be negative').max(1440, 'At most 1440 min'),
      crossTypeMin: num().min(0, 'Cannot be negative').max(1440, 'At most 1440 min'),
    })
    .strict(),
  /** Fraction of units rejected at this machine, 0 to 1. */
  rejectRate: num().min(0, 'Cannot be negative').max(1, 'At most 100%'),
};

export const machineInputSchema = z.object(machineFields).strict();

/** Sensible starting parameters for each machine type, used by the palette and CSV defaults. */
export const MACHINE_DEFAULTS = Object.freeze({
  rinser: { speed: 60, cycleTime: { kind: 'normal', mean: 1, sd: 0.1 }, mtbfMin: 900, mttrMin: 15 },
  filler: {
    speed: 50,
    cycleTime: { kind: 'normal', mean: 1.2, sd: 0.15 },
    mtbfMin: 600,
    mttrMin: 20,
  },
  capper: {
    speed: 55,
    cycleTime: { kind: 'normal', mean: 1.1, sd: 0.1 },
    mtbfMin: 720,
    mttrMin: 12,
  },
  sealer: {
    speed: 45,
    cycleTime: { kind: 'normal', mean: 1.3, sd: 0.12 },
    mtbfMin: 700,
    mttrMin: 15,
  },
  labeller: {
    speed: 50,
    cycleTime: { kind: 'triangular', min: 1, mode: 1.2, max: 1.6 },
    mtbfMin: 480,
    mttrMin: 18,
  },
  qcInspection: { speed: 55, cycleTime: { kind: 'fixed', value: 1.1 }, mtbfMin: 1440, mttrMin: 10 },
  packer: {
    speed: 40,
    cycleTime: { kind: 'normal', mean: 1.5, sd: 0.2 },
    mtbfMin: 540,
    mttrMin: 25,
  },
  palletiser: {
    speed: 30,
    cycleTime: { kind: 'uniform', min: 1.8, max: 2.4 },
    mtbfMin: 1000,
    mttrMin: 30,
  },
  feeder: {
    speed: 70,
    cycleTime: { kind: 'normal', mean: 1, sd: 0.08 },
    mtbfMin: 1200,
    mttrMin: 10,
  },
  former: { speed: 65, cycleTime: { kind: 'normal', mean: 1, sd: 0.1 }, mtbfMin: 900, mttrMin: 15 },
  oven: { speed: 50, cycleTime: { kind: 'normal', mean: 1, sd: 0.05 }, mtbfMin: 300, mttrMin: 25 },
  cooler: { speed: 60, cycleTime: { kind: 'fixed', value: 1 }, mtbfMin: 1440, mttrMin: 10 },
  wrapper: {
    speed: 60,
    cycleTime: { kind: 'normal', mean: 1, sd: 0.12 },
    mtbfMin: 600,
    mttrMin: 15,
  },
  cartoner: {
    speed: 65,
    cycleTime: { kind: 'normal', mean: 1, sd: 0.1 },
    mtbfMin: 800,
    mttrMin: 20,
  },
  sifter: {
    speed: 45,
    cycleTime: { kind: 'normal', mean: 1, sd: 0.1 },
    mtbfMin: 1000,
    mttrMin: 12,
  },
  blender: {
    speed: 42,
    cycleTime: { kind: 'uniform', min: 0.9, max: 1.1 },
    mtbfMin: 1200,
    mttrMin: 20,
  },
  augerFiller: {
    speed: 38,
    cycleTime: { kind: 'normal', mean: 1, sd: 0.08 },
    mtbfMin: 900,
    mttrMin: 15,
  },
  checkweigher: { speed: 50, cycleTime: { kind: 'fixed', value: 1 }, mtbfMin: 2000, mttrMin: 8 },
  casePacker: {
    speed: 48,
    cycleTime: { kind: 'normal', mean: 1, sd: 0.1 },
    mtbfMin: 700,
    mttrMin: 20,
  },
});

/** A full machine for a type, with defaults filled in. */
export function defaultMachine(type, { code, name } = {}) {
  const d = MACHINE_DEFAULTS[type] ?? MACHINE_DEFAULTS.filler;
  return {
    code,
    name: name ?? MACHINE_TYPE_LABELS[type] ?? 'Machine',
    type,
    speed: d.speed,
    cycleTime: { ...d.cycleTime },
    mtbfMin: d.mtbfMin,
    mttrMin: d.mttrMin,
    changeover: { sameTypeMin: 10, crossTypeMin: 30 },
    rejectRate: type === 'qcInspection' ? 0.02 : 0.005,
  };
}

/** Lowest free code: M01, M02, ... */
export function nextMachineCode(machines) {
  const used = new Set(machines.map((m) => String(m.code).toUpperCase()));
  for (let n = 1; n < 1000; n++) {
    const code = `M${String(n).padStart(2, '0')}`;
    if (!used.has(code)) return code;
  }
  return null;
}

// ---- line layout ----

export const LINE_LIMITS = Object.freeze({ machines: 40, buffers: 30, nodes: 70, edges: 70 });
export const NODE_KINDS = Object.freeze(['machine', 'buffer']);

const coord = num().int('Must be a whole number').min(0).max(20_000);

export const layoutNodeSchema = z
  .object({ id: objectIdSchema, kind: z.enum(NODE_KINDS), x: coord, y: coord })
  .strict();
export const layoutEdgeSchema = z
  .object({ id: objectIdSchema, from: objectIdSchema, to: objectIdSchema })
  .strict();
export const bufferSchema = z
  .object({
    id: objectIdSchema,
    name: z.string().trim().min(1, 'Name is required').max(60),
    capacity: num().int('Must be a whole number').min(1, 'At least 1').max(100_000),
  })
  .strict();
export const designMachineSchema = machineInputSchema.extend({ id: objectIdSchema });

export const lineNameSchema = z.string().trim().min(1, 'Name is required').max(80);
const descriptionSchema = z.string().trim().max(500);

const designFields = {
  name: lineNameSchema,
  description: descriptionSchema,
  layout: z
    .object({
      nodes: z.array(layoutNodeSchema).max(LINE_LIMITS.nodes),
      edges: z.array(layoutEdgeSchema).max(LINE_LIMITS.edges),
    })
    .strict(),
  buffers: z.array(bufferSchema).max(LINE_LIMITS.buffers),
  machines: z.array(designMachineSchema).max(LINE_LIMITS.machines),
};

/**
 * Structural rules of a line design. A line is a flow: every node has at most one incoming and
 * one outgoing connection and there are no loops, so the machines run in a definite order.
 * Disconnected nodes are allowed (a line is often half-built). Returns [{ path, message }].
 */
export function designIssues({ layout, buffers, machines }) {
  const issues = [];
  const add = (path, message) => issues.push({ path, message });
  const nodes = layout?.nodes ?? [];
  const edges = layout?.edges ?? [];

  const dupes = (items, key, path) => {
    const seen = new Set();
    items.forEach((item, i) => {
      const v = String(item[key]).toUpperCase();
      if (seen.has(v)) add([...path, i, key], `Duplicate ${key} ${item[key]}`);
      seen.add(v);
    });
  };
  dupes(nodes, 'id', ['layout', 'nodes']);
  dupes(edges, 'id', ['layout', 'edges']);
  dupes(machines, 'id', ['machines']);
  dupes(buffers, 'id', ['buffers']);
  dupes(machines, 'code', ['machines']);

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const machineIds = new Set(machines.map((m) => m.id));
  const bufferIds = new Set(buffers.map((b) => b.id));
  nodes.forEach((n, i) => {
    const known = n.kind === 'machine' ? machineIds : bufferIds;
    if (!known.has(n.id)) add(['layout', 'nodes', i], `Node ${n.id} has no ${n.kind} definition`);
  });
  machines.forEach((m, i) => {
    if (byId.get(m.id)?.kind !== 'machine') add(['machines', i], `${m.code} is not on the canvas`);
  });
  buffers.forEach((b, i) => {
    if (byId.get(b.id)?.kind !== 'buffer') add(['buffers', i], `${b.name} is not on the canvas`);
  });

  const out = new Map();
  const inc = new Map();
  const pairs = new Set();
  edges.forEach((e, i) => {
    const path = ['layout', 'edges', i];
    if (!byId.has(e.from) || !byId.has(e.to)) return add(path, 'Connection to a missing node');
    if (e.from === e.to) return add(path, 'A node cannot connect to itself');
    const pair = `${e.from}>${e.to}`;
    if (pairs.has(pair)) return add(path, 'Duplicate connection');
    pairs.add(pair);
    if (out.has(e.from)) add(path, 'A node can feed only one next step');
    if (inc.has(e.to)) add(path, 'A node can be fed by only one previous step');
    out.set(e.from, e.to);
    inc.set(e.to, e.from);
  });

  // With out-degree <= 1, a loop is found by walking next pointers.
  const clean = new Set();
  for (const start of out.keys()) {
    const seen = new Set();
    let cur = start;
    while (cur && out.has(cur) && !clean.has(cur)) {
      if (seen.has(cur)) {
        add(['layout', 'edges'], 'Connections form a loop; a line must flow one way');
        return issues;
      }
      seen.add(cur);
      cur = out.get(cur);
    }
    seen.forEach((id) => clean.add(id));
  }
  return issues;
}

function refineDesign(value, ctx) {
  for (const { path, message } of designIssues(value)) {
    ctx.addIssue({ code: 'custom', path, message });
  }
}

/** The whole editable design of a line, as the designer autosaves it. */
export const lineDesignSchema = z.object(designFields).strict().superRefine(refineDesign);

/** PUT /lines/:id. `version` is the version the edit started from; stale -> 409. */
export const saveLineSchema = z
  .object({ version: num().int().min(1), ...designFields })
  .strict()
  .superRefine(refineDesign);

/**
 * Node ids in flow order: each chain from its head (a node nothing feeds), chains ordered by
 * position (left to right, then top to bottom). Shared by the lines list, CSV import and 3D view.
 */
export function orderFlow(layout) {
  const nodes = [...(layout?.nodes ?? [])].sort((a, b) => a.x - b.x || a.y - b.y);
  const next = new Map((layout?.edges ?? []).map((e) => [e.from, e.to]));
  const fed = new Set((layout?.edges ?? []).map((e) => e.to));
  const order = [];
  const placed = new Set();
  const walk = (id) => {
    while (id && !placed.has(id)) {
      placed.add(id);
      order.push(id);
      id = next.get(id);
    }
  };
  nodes.filter((n) => !fed.has(n.id)).forEach((n) => walk(n.id));
  nodes.forEach((n) => walk(n.id)); // anything left (only possible in an invalid, looping design)
  return order;
}

export const createLineSchema = z
  .object({
    name: lineNameSchema,
    description: descriptionSchema.default(''),
    plantId: objectIdSchema.optional(),
  })
  .strict();

export const LINE_SORT_FIELDS = Object.freeze(['name', 'createdAt', 'updatedAt']);
export const lineListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(LINE_SORT_FIELDS).default('name'),
  plantId: objectIdSchema.optional(),
});

export const createMachineSchema = z
  .object({
    lineId: objectIdSchema,
    ...machineFields,
    code: machineCodeSchema.optional(), // next free code when absent
    x: coord.optional(),
    y: coord.optional(),
  })
  .strict();

export const updateMachineSchema = z
  .object(machineFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const MACHINE_SORT_FIELDS = Object.freeze(['code', 'name', 'type', 'updatedAt']);
export const machineListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(MACHINE_SORT_FIELDS).default('code'),
  lineId: objectIdSchema.optional(),
  type: z.enum(MACHINE_TYPE_VALUES).optional(),
  plantId: objectIdSchema.optional(),
});

/** POST /lines/:id/import?mode=validate|commit&version= (body: text/csv). */
export const importQuerySchema = z.object({
  mode: z.enum(['validate', 'commit']).default('validate'),
  version: z.coerce.number().int().min(1).optional(),
});

export const IMPORT_COLUMNS = Object.freeze([
  'code',
  'name',
  'type',
  'speed',
  'cycle_time',
  'mtbf_min',
  'mttr_min',
  'changeover_same_min',
  'changeover_cross_min',
  'reject_rate_pct',
]);
/** Columns that must be present; the rest fall back to the type's defaults. */
export const IMPORT_REQUIRED_COLUMNS = Object.freeze(['code', 'type']);
export const IMPORT_MAX_ROWS = LINE_LIMITS.machines;

// ---- response shapes (OpenAPI and tests) ----

export const machineSchema = machineInputSchema.extend({
  id: objectIdSchema,
  lineId: objectIdSchema,
  plantId: objectIdSchema,
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

const editorSchema = z.object({ id: objectIdSchema, name: z.string() }).nullable();

export const lineSchema = z.object({
  id: objectIdSchema,
  plantId: objectIdSchema,
  name: z.string(),
  description: z.string(),
  version: z.number().int(),
  layout: z.object({ nodes: z.array(layoutNodeSchema), edges: z.array(layoutEdgeSchema) }),
  buffers: z.array(bufferSchema),
  machines: z.array(machineSchema),
  updatedBy: editorSchema,
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const lineSummarySchema = z.object({
  id: objectIdSchema,
  plantId: objectIdSchema,
  name: z.string(),
  description: z.string(),
  version: z.number().int(),
  machineCount: z.number().int(),
  bufferCount: z.number().int(),
  /** Machines in flow order. */
  machines: z.array(
    z.object({ id: objectIdSchema, code: z.string(), name: z.string(), type: z.string() }),
  ),
  updatedBy: editorSchema,
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const importReportSchema = z.object({
  valid: z.boolean(),
  summary: z.object({
    rows: z.number().int(),
    create: z.number().int(),
    update: z.number().int(),
    errors: z.number().int(),
  }),
  rows: z.array(
    z.object({
      row: z.number().int(),
      code: z.string(),
      action: z.enum(['create', 'update', 'error']),
      errors: z.array(z.object({ field: z.string(), message: z.string() })),
    }),
  ),
});

/** GET /lines/overview: one compact row per line for the Command Center. */
export const LINE_OVERVIEW_STATUSES = Object.freeze(['running', 'degraded', 'down']);
export const lineOverviewSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  description: z.string(),
  machineCount: z.number().int(),
  /** down: a machine is down; degraded: a machine is in maintenance; else running. */
  status: z.enum(LINE_OVERVIEW_STATUSES),
  machinesDown: z.array(z.object({ id: objectIdSchema, code: z.string(), name: z.string() })),
  openWorkOrders: z.number().int(),
  /** The latest finished run of the line, or null. */
  run: z
    .object({
      id: objectIdSchema,
      finishedAt: isoDateSchema.nullable(),
      throughputPerHour: z.number().nullable(),
      output: z.number().nullable(),
    })
    .nullable(),
  /** Its primary bottleneck and its main disruption (process if none), or null. */
  bottleneck: z
    .object({
      machineId: objectIdSchema,
      code: z.string(),
      name: z.string(),
      share: z.number().nullable(),
      cause: z.string().nullable(),
    })
    .nullable(),
});

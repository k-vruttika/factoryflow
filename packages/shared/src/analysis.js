import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';

// Cause-attributed bottleneck detection (module 06, SYNOPSIS 9.2) and the real-time events
// (SYNOPSIS 10.4).

/** Bottleneck intervals shorter than this are given to a neighbour (noise filter). */
export const BOTTLENECK_MIN_INTERVAL_SEC = 60;

export const CAUSE_VALUES = Object.freeze(['process', 'rework', 'changeover', 'breakdown']);

export const CAUSE_LABELS = Object.freeze({
  process: 'Normal processing',
  rework: 'Rework load',
  changeover: 'Changeover',
  breakdown: 'Breakdown',
});

/**
 * What a shift record's source points at (polymorphic sourceRef). Machine and Product exist
 * now; batches (module 10), QC inspections (module 15) and work orders (module 16) are added by
 * their modules, which will link shifts to them.
 */
export const SOURCE_MODELS = Object.freeze(['Machine', 'Product']);

export const SHIFT_SORT_FIELDS = Object.freeze(['createdAt', 'sec', 'durationSec']);

/** GET /analysis/shifts */
export const shiftListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(SHIFT_SORT_FIELDS).default('-createdAt'),
  runId: objectIdSchema.optional(),
  lineId: objectIdSchema.optional(),
  /** The machine the bottleneck moved to. */
  machineId: objectIdSchema.optional(),
  cause: z.enum(CAUSE_VALUES).optional(),
  plantId: objectIdSchema.optional(),
});

/** GET /analysis/runs/:id: which run; defaults to the latest finished run of the plant. */
export const runAnalysisParamsSchema = z.object({ id: objectIdSchema });

/** GET /analysis/latest?lineId= */
export const latestAnalysisQuerySchema = z.object({
  lineId: objectIdSchema.optional(),
  plantId: objectIdSchema.optional(),
});

// ---- real time (Socket.IO) ----

export const SOCKET_EVENTS = Object.freeze({
  // server → client
  SIM_PROGRESS: 'sim:progress',
  SIM_STATUS: 'sim:status',
  SIM_TICK: 'sim:tick',
  BOTTLENECK_SHIFT: 'bottleneck:shift',
  BOTTLENECK_DETECTED: 'bottleneck:detected',
  LAYOUT_LOCKED: 'layout:locked',
  LAYOUT_UNLOCKED: 'layout:unlocked',
  LAYOUT_SAVED: 'layout:saved',
  PRESENCE_JOIN: 'presence:join',
  PRESENCE_LEAVE: 'presence:leave',
  // client → server (with an acknowledgement callback)
  LINE_WATCH: 'line:watch',
  LINE_UNWATCH: 'line:unwatch',
  LAYOUT_EDITING: 'layout:editing',
  LAYOUT_RELEASE: 'layout:release',
});

/** A soft layout lock lasts this long after the editor's last change. */
export const LAYOUT_LOCK_TTL_MS = 30_000;

export const lineWatchSchema = z.object({
  lineId: objectIdSchema,
  /** Editors appear in the presence list; viewers of dashboards do not. */
  presence: z.boolean().default(false),
});
export const lineRefSchema = z.object({ lineId: objectIdSchema });

export const roomOf = {
  plant: (id) => `plant:${id}`,
  line: (id) => `line:${id}`,
  user: (id) => `user:${id}`,
};

// ---- wording (shared by the API's shift summaries and the UI) ----

/** Simulated seconds → "02:14:30". */
export function formatSimClock(sec) {
  const s = Math.max(0, Math.round(sec));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** 754 → "12 min 34 s", 45 → "45 s". */
export function formatSimDuration(sec) {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return m ? `${h} h ${m} min` : `${h} h`;
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

const machineLabel = (m) => (m ? [m.code, m.name].filter(Boolean).join(' ') || m.id : 'unknown');

/**
 * The source sentence of a shift: what in the run explains the cause.
 * evidence: from detection; machines: id → { code, name }.
 */
export function describeSource(cause, evidence, machines = new Map()) {
  if (!evidence) {
    return cause === 'process' ? 'Slowest machine at normal processing speed' : null;
  }
  const at = (id) => machineLabel(machines.get(id) ?? { id });
  switch (evidence.type) {
    case 'breakdown':
      return `Breakdown at ${formatSimClock(evidence.t)}, repaired after ${formatSimDuration(evidence.durationSec)}`;
    case 'changeover':
      return `Changeover ${evidence.fromProduct ?? '?'} → ${evidence.toProduct ?? '?'} (${formatSimDuration(evidence.durationSec)})`;
    case 'rework':
      return `${evidence.count} reject${evidence.count === 1 ? '' : 's'} at ${at(evidence.fromMachineId)} sent back for rework`;
    default:
      return null;
  }
}

/**
 * One-line shift record, e.g. "Bottleneck shifted M02 → M03 at 02:14:30. Cause: rework load
 * (62% of M03 active time). Source: 41 rejects at M04 QC sent back for rework."
 */
export function describeShift(shift, machines = new Map()) {
  const from = machines.get(shift.fromId) ?? shift.from;
  const to = machines.get(shift.toId) ?? shift.to;
  const code = (m) => m?.code ?? m?.id ?? '?';
  const pct = Math.round((shift.causeShare ?? 0) * 100);
  const source = describeSource(shift.cause, shift.evidence, machines);
  return (
    `Bottleneck shifted ${code(from)} → ${code(to)} at ${formatSimClock(shift.t ?? shift.sec)}. ` +
    `Cause: ${CAUSE_LABELS[shift.cause].toLowerCase()} (${pct}% of ${code(to)} active time).` +
    (source ? ` Source: ${source}.` : '')
  );
}

// ---- response shapes (OpenAPI) ----

const machineRefSchema = z.object({
  id: z.string(),
  code: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
});
const causeSecondsSchema = z.object(Object.fromEntries(CAUSE_VALUES.map((c) => [c, z.number()])));

export const bottleneckShiftSchema = z.object({
  id: objectIdSchema,
  plantId: objectIdSchema,
  lineId: objectIdSchema,
  runId: objectIdSchema,
  scenarioId: objectIdSchema,
  scenarioName: z.string(),
  seq: z.number().int(),
  /** Simulated seconds from the start of the shift. */
  t: z.number(),
  from: machineRefSchema,
  to: machineRefSchema,
  cause: z.enum(CAUSE_VALUES),
  causeShare: z.number(),
  causes: causeSecondsSchema,
  durationSec: z.number(),
  overlapSec: z.number(),
  evidence: z.record(z.string(), z.unknown()).nullable(),
  source: z
    .object({
      model: z.enum(SOURCE_MODELS),
      id: objectIdSchema.nullable(),
      label: z.string().nullable(),
      record: z.record(z.string(), z.unknown()).optional(),
      exists: z.boolean().nullable(),
    })
    .nullable(),
  summary: z.string(),
  createdAt: z.string().nullable(),
});

export const runBottleneckSchema = z.object({
  replications: z.number().int(),
  primaryId: z.string().nullable(),
  shiftCount: z.number().int(),
  machines: z.array(
    machineRefSchema.extend({
      bottleneckSec: z.number(),
      share: z.number(),
      causes: causeSecondsSchema,
      primaryIn: z.number().int(),
      shareCi: z.record(z.string(), z.unknown()),
    }),
  ),
  intervals: z.array(
    z.object({
      machineId: z.string().nullable(),
      start: z.number(),
      end: z.number(),
      cause: z.enum(CAUSE_VALUES).nullable(),
      causeShare: z.number(),
      causes: causeSecondsSchema,
    }),
  ),
});

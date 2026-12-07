import { z } from 'zod';
import { listQuerySchema, objectIdSchema, sortSchema } from './common.js';

// Maintenance management (module 16) and real-time alerts and notifications (module 17).

export const MACHINE_STATUSES = Object.freeze({
  RUNNING: 'running',
  DOWN: 'down',
  MAINTENANCE: 'maintenance',
});
export const MACHINE_STATUS_VALUES = Object.freeze(Object.values(MACHINE_STATUSES));

export const WORK_ORDER_KINDS = Object.freeze(['breakdown', 'preventive', 'corrective']);
export const WORK_ORDER_PRIORITIES = Object.freeze(['low', 'normal', 'high', 'critical']);

/** The Kanban columns, in order. Cancelled work orders leave the board. */
export const WORK_ORDER_STATUSES = Object.freeze({
  OPEN: 'open',
  ASSIGNED: 'assigned',
  IN_PROGRESS: 'in_progress',
  DONE: 'done',
  CANCELLED: 'cancelled',
});
export const WORK_ORDER_STATUS_VALUES = Object.freeze(Object.values(WORK_ORDER_STATUSES));
export const BOARD_COLUMNS = Object.freeze(['open', 'assigned', 'in_progress', 'done']);
export const WORK_ORDER_STATUS_LABELS = Object.freeze({
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  done: 'Done',
  cancelled: 'Cancelled',
});

/**
 * Allowed moves on the board. Assigned and later need a technician; done needs a resolution.
 * Done and cancelled are final.
 */
export const WORK_ORDER_MOVES = Object.freeze({
  open: ['assigned', 'in_progress', 'cancelled'],
  assigned: ['open', 'in_progress', 'cancelled'],
  in_progress: ['assigned', 'done', 'cancelled'],
  done: [],
  cancelled: [],
});

/** Why a move is not allowed, or null. */
export function moveProblem(from, to, { assigneeId, resolution } = {}) {
  if (from === to) return null;
  if (!WORK_ORDER_MOVES[from]?.includes(to)) {
    return `A work order cannot go from ${WORK_ORDER_STATUS_LABELS[from]} to ${WORK_ORDER_STATUS_LABELS[to]}`;
  }
  if (['assigned', 'in_progress', 'done'].includes(to) && !assigneeId) {
    return 'Assign a technician first';
  }
  if (to === 'done' && !resolution?.trim()) return 'Describe what was done';
  return null;
}

// ---- preventive maintenance ----

/** Preventive maintenance at this share of the MTBF (operating time), the usual rule of thumb. */
export const PM_FACTOR = 0.8;
/** A preventive interval is never shorter than a day. */
export const PM_MIN_DAYS = 1;
/** Operating hours a day when the plant has no shifts defined. */
export const DEFAULT_OPERATING_HOURS = 16;

/** Hours a day the plant runs, from its shifts (HH:MM, overnight shifts wrap). */
export function operatingHoursPerDay(shifts = []) {
  if (!shifts.length) return DEFAULT_OPERATING_HOURS;
  const minutes = (hhmm) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };
  const total = shifts.reduce((a, s) => {
    const d = minutes(s.end) - minutes(s.start);
    return a + (d > 0 ? d : d + 1440);
  }, 0);
  return Math.min(24, total / 60);
}

/**
 * Calendar days between preventive services of a machine: PM_FACTOR × MTBF in operating hours,
 * spread over the plant's operating hours a day, at least PM_MIN_DAYS.
 */
export function pmIntervalDays(mtbfMin, opHoursPerDay = DEFAULT_OPERATING_HOURS) {
  const hours = (PM_FACTOR * mtbfMin) / 60;
  return Math.max(PM_MIN_DAYS, hours / Math.max(1, opHoursPerDay));
}

/** When the next preventive service is due, from the last one (or since the machine exists). */
export function nextPmDue(lastAt, mtbfMin, opHoursPerDay) {
  return new Date(new Date(lastAt).getTime() + pmIntervalDays(mtbfMin, opHoursPerDay) * 86_400_000);
}

// ---- schemas ----

const text = (max) => z.string().trim().max(max);

export const reportBreakdownSchema = z
  .object({ reason: text(300).min(3, 'Say what happened') })
  .strict();

export const createWorkOrderSchema = z
  .object({
    machineId: objectIdSchema,
    kind: z.enum(WORK_ORDER_KINDS).default('corrective'),
    title: text(120).min(3, 'Give it a title'),
    description: text(1000).default(''),
    priority: z.enum(WORK_ORDER_PRIORITIES).default('normal'),
    dueAt: z.coerce.date().nullable().default(null),
    assigneeId: objectIdSchema.nullable().default(null),
  })
  .strict();

export const updateWorkOrderSchema = z
  .object({
    version: z.number().int().min(1),
    title: text(120).min(3).optional(),
    description: text(1000).optional(),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    dueAt: z.coerce.date().nullable().optional(),
  })
  .strict();

/** Drag on the board: a new column, and maybe a technician or the resolution. */
export const moveWorkOrderSchema = z
  .object({
    version: z.number().int().min(1),
    status: z.enum(WORK_ORDER_STATUS_VALUES),
    assigneeId: objectIdSchema.nullable().optional(),
    resolution: text(1000).optional(),
  })
  .strict();

export const WORK_ORDER_SORT_FIELDS = Object.freeze(['createdAt', 'dueAt', 'code']);
export const workOrderListQuerySchema = listQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  sort: sortSchema(WORK_ORDER_SORT_FIELDS).default('-createdAt'),
  status: z.enum(WORK_ORDER_STATUS_VALUES).optional(),
  kind: z.enum(WORK_ORDER_KINDS).optional(),
  assigneeId: objectIdSchema.optional(),
  machineId: objectIdSchema.optional(),
  lineId: objectIdSchema.optional(),
  /** board: open, assigned and in progress, plus done in the last 7 days. */
  board: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  plantId: objectIdSchema.optional(),
});

// ---- notifications (module 17) ----

export const NOTIFICATION_SEVERITIES = Object.freeze(['info', 'warning', 'critical']);
export const NOTIFICATION_TYPES = Object.freeze([
  'breakdown',
  'workorder.assigned',
  'workorder.done',
  'preventive.due',
  'qc.hold',
  'inventory.lowStock',
]);
/** Notifications are deleted this many days after they are created (TTL index). */
export const NOTIFICATION_TTL_DAYS = 30;

/**
 * The alert rules (SYNOPSIS 8.3, module 17): who is told about what, how urgently, and whether
 * by email too. Targets are roles in the event's plant, or the user named by the event.
 */
export const ALERT_RULES = Object.freeze({
  breakdown: { roles: ['maintenanceTech', 'plantManager'], severity: 'critical', email: true },
  'workorder.assigned': { assignee: true, severity: 'warning', email: false },
  'workorder.done': { roles: ['plantManager'], severity: 'info', email: false },
  'preventive.due': { roles: ['maintenanceTech'], severity: 'info', email: false },
  'qc.hold': { roles: ['qcInspector', 'plantManager'], severity: 'critical', email: true },
  'inventory.lowStock': { roles: ['plantManager'], severity: 'warning', email: false },
});

export const notificationListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(['createdAt']).default('-createdAt'),
  unread: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

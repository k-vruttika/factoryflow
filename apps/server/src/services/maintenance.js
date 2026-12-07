import mongoose from 'mongoose';
import {
  MACHINE_STATUSES,
  PERMISSIONS,
  ROLES,
  SOCKET_EVENTS,
  USER_STATUSES,
  WORK_ORDER_STATUSES,
  hasAnyPermission,
  moveProblem,
  nextPmDue,
  operatingHoursPerDay,
  pmIntervalDays,
  roomOf,
} from '@factoryflow/shared';
import { badRequest, conflict, notFound } from '../errors.js';
import { Line, Machine, Plant, User, WorkOrder, toWorkOrderDto } from '../models/index.js';
import { publish, publishToPlant } from '../realtime/bus.js';
import { writeAudit } from './audit.js';
import { notifySoon } from './notify.js';

const OPEN = [
  WORK_ORDER_STATUSES.OPEN,
  WORK_ORDER_STATUSES.ASSIGNED,
  WORK_ORDER_STATUSES.IN_PROGRESS,
];
const DAY = 86_400_000;

/** WO-2026-0001: the next free work order code of a plant this year. */
async function nextCode(plantId, session) {
  const prefix = `WO-${new Date().getUTCFullYear()}-`;
  const last = await WorkOrder.findOne(
    { plantId, code: { $regex: `^${prefix}\\d{4,}$` } },
    { code: 1 },
  )
    .sort({ code: -1 })
    .session(session ?? null)
    .lean();
  const n = last ? Number(last.code.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(4, '0')}`;
}

/** Create a work order, retrying when two take the same code at once. */
async function insertWorkOrder(fields) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await WorkOrder.create({ ...fields, code: await nextCode(fields.plantId) });
    } catch (err) {
      if (err?.code !== 11000 || !String(err.message).includes('code')) throw err;
    }
  }
  throw conflict('Could not allocate a work order code; try again');
}

const announce = (wo) =>
  publishToPlant(wo.plantId, SOCKET_EVENTS.WORKORDER_UPDATED, { workOrder: toWorkOrderDto(wo) });

const announceMachine = (m) =>
  publishToPlant(m.plantId, SOCKET_EVENTS.MACHINE_STATUS, {
    machineId: String(m._id),
    lineId: String(m.lineId),
    status: m.state?.status ?? MACHINE_STATUSES.RUNNING,
    since: m.state?.since ?? null,
  });

/** Anyone on the floor reports a machine down. The change stream opens the work order. */
export async function reportBreakdown(req, machineId, reason) {
  const machine = await Machine.scoped(req.plantScope).findById(machineId).lean();
  if (!machine) throw notFound('Machine not found');
  if (machine.state?.status === MACHINE_STATUSES.DOWN) {
    throw conflict(`${machine.code} ${machine.name} is already reported down`);
  }
  const since = new Date();
  const updated = await Machine.findOneAndUpdate(
    { _id: machine._id, 'state.status': { $ne: MACHINE_STATUSES.DOWN } },
    {
      $set: {
        'state.status': MACHINE_STATUSES.DOWN,
        'state.since': since,
        'state.reason': reason,
        'state.workOrderId': null,
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) throw conflict(`${machine.code} ${machine.name} is already reported down`);
  await writeAudit(req, {
    action: 'machine.down',
    entityType: 'machine',
    entityId: machine._id,
    plantId: machine.plantId,
    summary: `${req.user.email} reported ${machine.code} ${machine.name} down: ${reason}`,
    before: { status: machine.state?.status ?? 'running' },
    after: { status: 'down', reason },
  });
  announceMachine(updated);
  return updated;
}

/**
 * Open the breakdown work order of a machine that went down (called by the change-stream
 * listener, and by the start-up sweep). Idempotent: the unique (kind, openKey) index lets only
 * one open breakdown exist per machine, so a repeated event returns the existing one.
 */
/** "Line B · " for alerts and titles (machine codes repeat across lines); '' if unknown. */
async function linePrefix(lineId) {
  const line = lineId ? await Line.findById(lineId, { name: 1 }).lean() : null;
  return line ? `${line.name} · ` : '';
}

export async function openBreakdownWorkOrder(machine) {
  let wo;
  let created = false;
  const where = await linePrefix(machine.lineId);
  try {
    wo = await insertWorkOrder({
      plantId: machine.plantId,
      kind: 'breakdown',
      machineId: machine._id,
      machineCode: machine.code,
      machineName: machine.name,
      lineId: machine.lineId,
      title: `${where}${machine.code} ${machine.name} is down`,
      description: machine.state?.reason ?? '',
      priority: 'critical',
      status: WORK_ORDER_STATUSES.OPEN,
      source: { kind: 'machine-down', at: machine.state?.since ?? new Date() },
      openKey: String(machine._id),
      history: [
        { at: new Date(), to: WORK_ORDER_STATUSES.OPEN, note: 'Opened when the machine went down' },
      ],
    });
    created = true;
  } catch (err) {
    if (err?.code !== 11000) throw err;
    wo = await WorkOrder.findOne({ kind: 'breakdown', openKey: String(machine._id) });
  }
  await Machine.updateOne(
    { _id: machine._id, 'state.status': MACHINE_STATUSES.DOWN },
    { $set: { 'state.workOrderId': wo._id } },
  );
  if (created) {
    announce(wo);
    notifySoon({
      type: 'breakdown',
      plantId: machine.plantId,
      title: `Breakdown: ${where}${machine.code} ${machine.name}`,
      body: `${wo.code} opened. ${machine.state?.reason ?? ''}`.trim(),
      link: `/maintenance?wo=${wo._id}`,
    });
  }
  return wo;
}

/** A user who can be given work orders: active, same plant, handles maintenance. */
async function checkAssignee(assigneeId, plantId) {
  if (!assigneeId) return null;
  const user = await User.findOne({ _id: assigneeId, status: USER_STATUSES.ACTIVE }).lean();
  const ok =
    user &&
    hasAnyPermission(user.role, [PERMISSIONS.HANDLE_MAINTENANCE]) &&
    (user.role === ROLES.ADMIN || String(user.plantId) === String(plantId));
  if (!ok)
    throw badRequest('Pick a technician of this plant', [
      { path: ['assigneeId'], message: 'Not a technician of this plant' },
    ]);
  return user;
}

/** A manual (corrective or preventive) work order. */
export async function createWorkOrder(req, body) {
  const machine = await Machine.scoped(req.plantScope).findById(body.machineId).lean();
  if (!machine)
    throw badRequest('Unknown machine', [{ path: ['machineId'], message: 'Unknown machine' }]);
  const assignee = await checkAssignee(body.assigneeId, machine.plantId);
  const status = assignee ? WORK_ORDER_STATUSES.ASSIGNED : WORK_ORDER_STATUSES.OPEN;
  const wo = await insertWorkOrder({
    plantId: machine.plantId,
    kind: body.kind,
    machineId: machine._id,
    machineCode: machine.code,
    machineName: machine.name,
    lineId: machine.lineId,
    title: body.title,
    description: body.description,
    priority: body.priority,
    dueAt: body.dueAt,
    assigneeId: assignee?._id ?? null,
    status,
    source: { kind: 'manual', at: new Date() },
    history: [{ at: new Date(), by: req.user.id, to: status }],
    createdBy: req.user.id,
  });
  announce(wo);
  if (assignee) await tellAssignee(wo, assignee);
  return wo;
}

async function tellAssignee(wo, assignee) {
  publish([roomOf.user(String(assignee._id))], SOCKET_EVENTS.WORKORDER_ASSIGNED, {
    workOrder: toWorkOrderDto(wo),
  });
  notifySoon({
    type: 'workorder.assigned',
    plantId: wo.plantId,
    assigneeId: assignee._id,
    title: `${wo.code} assigned to you`,
    body: `${await linePrefix(wo.lineId)}${wo.machineCode} ${wo.machineName}: ${wo.title}`,
    link: `/maintenance?wo=${wo._id}`,
  });
}

/**
 * Move a work order on the board (status, maybe a technician or the resolution) under its
 * version. Machine status follows: in progress puts the machine in maintenance; done (or a
 * cancelled breakdown) brings it back running; a finished breakdown records its downtime and a
 * finished preventive service sets the machine's last service.
 */
export async function moveWorkOrder(req, id, { version, status, assigneeId, resolution }) {
  let wo;
  let newAssignee = null;
  let machineAfter = null;
  await mongoose.connection.transaction(async (session) => {
    newAssignee = null;
    machineAfter = null;
    wo = await WorkOrder.scoped(req.plantScope).findById(id).session(session);
    if (!wo) throw notFound('Work order not found');
    if (wo.version !== version) {
      const current = await WorkOrder.findById(wo._id).populate('assigneeId', 'name').lean();
      throw conflict('This work order was changed by someone else', {
        current: toWorkOrderDto(current),
      });
    }
    const assigneeChanged =
      assigneeId !== undefined && String(assigneeId ?? '') !== String(wo.assigneeId ?? '');
    const nextAssignee = assigneeId !== undefined ? assigneeId : wo.assigneeId;
    // Taking the technician away moves the card back to open.
    const to =
      assigneeChanged && !nextAssignee && status === wo.status && wo.status === 'assigned'
        ? 'open'
        : status;
    const problem = moveProblem(wo.status, to, {
      assigneeId: nextAssignee,
      resolution: resolution ?? wo.resolution,
    });
    if (problem) throw conflict(problem);
    if (assigneeChanged && nextAssignee)
      newAssignee = await checkAssignee(nextAssignee, wo.plantId);

    const now = new Date();
    const from = wo.status;
    wo.assigneeId = nextAssignee ?? null;
    wo.status = to;
    if (resolution !== undefined) wo.resolution = resolution;
    if (to === 'in_progress' && !wo.startedAt) wo.startedAt = now;
    if (to === 'done') {
      wo.doneAt = now;
      if (wo.kind === 'breakdown') {
        wo.downtimeMin = Math.round((now - new Date(wo.source.at ?? wo.createdAt)) / 60_000);
      }
    }
    if (['done', 'cancelled'].includes(to)) wo.openKey = null;
    if (from !== to || assigneeChanged) {
      wo.history.push({
        at: now,
        by: req.user.id,
        from,
        to,
        note: assigneeChanged
          ? newAssignee
            ? `Assigned to ${newAssignee.name}`
            : 'Unassigned'
          : '',
      });
    }
    wo.version += 1;
    await wo.save({ session });

    // The machine follows the work order.
    const set = {};
    if (to === 'in_progress') {
      set['state.status'] = MACHINE_STATUSES.MAINTENANCE;
      set['state.since'] = now;
    }
    if (to === 'done' || (to === 'cancelled' && wo.kind === 'breakdown')) {
      set['state.status'] = MACHINE_STATUSES.RUNNING;
      set['state.since'] = now;
      set['state.reason'] = '';
      set['state.workOrderId'] = null;
    }
    if (to === 'done' && wo.kind === 'preventive') set['state.lastPmAt'] = now;
    if (Object.keys(set).length && from !== to) {
      machineAfter = await Machine.findOneAndUpdate(
        { _id: wo.machineId },
        { $set: set },
        { session, returnDocument: 'after' },
      ).lean();
    }
  });
  const fresh = await WorkOrder.findById(wo._id).populate('assigneeId', 'name').lean();
  announce(fresh);
  if (machineAfter) announceMachine(machineAfter);
  if (newAssignee) await tellAssignee(fresh, newAssignee);
  if (fresh.status === 'done' && fresh.kind === 'breakdown') {
    notifySoon({
      type: 'workorder.done',
      plantId: fresh.plantId,
      title: `${await linePrefix(fresh.lineId)}${fresh.machineCode} ${fresh.machineName} is running again`,
      body: `${fresh.code} done after ${fresh.downtimeMin} min. ${fresh.resolution}`,
      link: `/maintenance?wo=${fresh._id}`,
    });
  }
  return fresh;
}

/**
 * Preventive maintenance (module 16): every machine is due PM_FACTOR × MTBF of operating time
 * after its last service. Due within a day and not already open: a preventive work order is
 * created. Called daily by the job queue and on demand. Returns the work orders created.
 */
export async function planPreventive({ plantId = null, actorId = null } = {}) {
  const plants = await Plant.find(plantId ? { _id: plantId } : {}, { shifts: 1 }).lean();
  const created = [];
  for (const plant of plants) {
    const hours = operatingHoursPerDay(plant.shifts);
    const machines = await Machine.find({ plantId: plant._id }).lean();
    for (const m of machines) {
      const due = nextPmDue(m.state?.lastPmAt ?? m.createdAt, m.mtbfMin, hours);
      if (due.getTime() > Date.now() + DAY) continue;
      try {
        const wo = await insertWorkOrder({
          plantId: plant._id,
          kind: 'preventive',
          machineId: m._id,
          machineCode: m.code,
          machineName: m.name,
          lineId: m.lineId,
          title: `Preventive service of ${m.code} ${m.name}`,
          description: `Every ${pmIntervalDays(m.mtbfMin, hours).toFixed(1)} days (0.8 × MTBF ${m.mtbfMin} min at ${hours} h a day).`,
          priority: 'normal',
          dueAt: due,
          status: WORK_ORDER_STATUSES.OPEN,
          source: { kind: 'preventive', at: new Date() },
          openKey: String(m._id),
          history: [
            {
              at: new Date(),
              by: actorId,
              to: WORK_ORDER_STATUSES.OPEN,
              note: 'Planned from MTBF',
            },
          ],
          createdBy: actorId,
        });
        created.push(wo);
        announce(wo);
      } catch (err) {
        if (err?.code !== 11000) throw err; // an open preventive work order exists already
      }
    }
    const mine = created.filter((w) => String(w.plantId) === String(plant._id));
    if (mine.length) {
      notifySoon({
        type: 'preventive.due',
        plantId: plant._id,
        title: `${mine.length} preventive service${mine.length === 1 ? '' : 's'} due`,
        body: mine.map((w) => `${w.code} ${w.machineCode}`).join(', '),
        link: '/maintenance?tab=preventive',
      });
    }
  }
  return created;
}

/** The preventive plan of a plant: interval, last service and next due date per machine. */
export async function preventiveSchedule(scope) {
  const machines = await Machine.scoped(scope).find({}).sort({ code: 1 }).lean();
  const plants = await Plant.find(
    { _id: { $in: [...new Set(machines.map((m) => String(m.plantId)))] } },
    { shifts: 1 },
  ).lean();
  const hoursOf = new Map(plants.map((p) => [String(p._id), operatingHoursPerDay(p.shifts)]));
  const lines = await Line.find(
    { _id: { $in: [...new Set(machines.map((m) => String(m.lineId)))] } },
    { name: 1 },
  ).lean();
  const lineName = new Map(lines.map((l) => [String(l._id), l.name]));
  const open = await WorkOrder.find(
    { kind: 'preventive', status: { $in: OPEN }, machineId: { $in: machines.map((m) => m._id) } },
    { code: 1, machineId: 1 },
  ).lean();
  const openBy = new Map(open.map((w) => [String(w.machineId), w]));
  return machines.map((m) => {
    const hours = hoursOf.get(String(m.plantId)) ?? 16;
    const last = m.state?.lastPmAt ?? null;
    const due = nextPmDue(last ?? m.createdAt, m.mtbfMin, hours);
    return {
      machine: {
        id: String(m._id),
        code: m.code,
        name: m.name,
        lineId: String(m.lineId),
        lineName: lineName.get(String(m.lineId)) ?? '',
      },
      mtbfMin: m.mtbfMin,
      intervalDays: Math.round(pmIntervalDays(m.mtbfMin, hours) * 10) / 10,
      lastPmAt: last ? new Date(last).toISOString() : null,
      nextDueAt: due.toISOString(),
      overdue: due.getTime() < Date.now(),
      openWorkOrder: openBy.get(String(m._id))
        ? { id: String(openBy.get(String(m._id))._id), code: openBy.get(String(m._id)).code }
        : null,
    };
  });
}

/** Machines with their live status, for the maintenance page. */
export async function machineBoard(scope) {
  const machines = await Machine.scoped(scope).find({}).sort({ code: 1 }).lean();
  const lines = await Line.find(
    { _id: { $in: [...new Set(machines.map((m) => String(m.lineId)))] } },
    { name: 1 },
  ).lean();
  const lineName = new Map(lines.map((l) => [String(l._id), l.name]));
  return machines.map((m) => ({
    id: String(m._id),
    code: m.code,
    name: m.name,
    lineId: String(m.lineId),
    lineName: lineName.get(String(m.lineId)) ?? '',
    status: m.state?.status ?? 'running',
    since: m.state?.since ? new Date(m.state.since).toISOString() : null,
    reason: m.state?.reason ?? '',
    workOrderId: m.state?.workOrderId ? String(m.state.workOrderId) : null,
  }));
}

/** Technicians of the plant and how much open work each has. */
export async function technicians(scope) {
  const plantFilter = scope.all ? {} : { plantId: scope.plantId };
  const users = await User.find(
    { ...plantFilter, role: ROLES.MAINTENANCE_TECH, status: USER_STATUSES.ACTIVE },
    { name: 1, email: 1 },
  )
    .sort({ name: 1 })
    .lean();
  const load = await WorkOrder.aggregate([
    { $match: { assigneeId: { $in: users.map((u) => u._id) }, status: { $in: OPEN } } },
    { $group: { _id: { user: '$assigneeId', status: '$status' }, n: { $sum: 1 } } },
  ]);
  return users.map((u) => {
    const mine = load.filter((l) => String(l._id.user) === String(u._id));
    const of = (s) => mine.find((l) => l._id.status === s)?.n ?? 0;
    return {
      id: String(u._id),
      name: u.name,
      assigned: of('assigned'),
      inProgress: of('in_progress'),
      open: of('assigned') + of('in_progress'),
    };
  });
}

export { OPEN as OPEN_WORK_ORDER_STATUSES };

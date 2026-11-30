import mongoose from 'mongoose';
import { SOCKET_EVENTS, designIssues } from '@factoryflow/shared';
import { badRequest, conflict, notFound } from '../errors.js';
import {
  Line,
  Machine,
  machineFields,
  plainBuffers,
  plainLayout,
  toLineDto,
  toMachineDto,
} from '../models/index.js';
import { publishToLine } from '../realtime/bus.js';
import { diff, writeAudit } from './audit.js';

class StaleVersion extends Error {}

/** JSON with sorted keys, so two equal objects compare equal whatever their key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The editable design of a stored line: what the designer edits and what audit diffs. */
export function designOf(line, machines) {
  return {
    name: line.name,
    description: line.description ?? '',
    layout: plainLayout(line.layout),
    buffers: plainBuffers(line.buffers),
    machines: machines
      .map((m) => ({ id: String(m._id), ...machineFields(m) }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

/** Load a line in the caller's plant scope with its machines, as the API returns it. */
export async function loadLineDto(scope, lineId) {
  const line = await Line.scoped(scope).findById(lineId).populate('updatedBy', 'name').lean();
  if (!line) throw notFound('Line not found');
  const machines = await Machine.find({ lineId: line._id }).sort({ code: 1 }).lean();
  return toLineDto(line, machines, toMachineDto);
}

/**
 * Bring the line's machines in line with `next` (full list with ids): delete, rename, update
 * and insert. Codes are unique per line, so codes that move between machines are first parked
 * on temporary values (bulkWrite does not run the schema's code pattern).
 */
async function syncMachines(line, existing, next, session) {
  const byId = new Map(existing.map((m) => [String(m._id), m]));
  const nextIds = new Set(next.map((m) => m.id));

  const removed = existing.filter((m) => !nextIds.has(String(m._id))).map((m) => m._id);
  if (removed.length) {
    await Machine.deleteMany({ _id: { $in: removed }, lineId: line._id }, { session });
  }

  const added = next.filter((m) => !byId.has(m.id));
  if (added.length) {
    const taken = await Machine.exists({ _id: { $in: added.map((m) => m.id) } }).session(session);
    if (taken) throw badRequest('A machine id in this design belongs to another line');
  }

  const fieldsOf = ({ id: _id, ...rest }) => machineFields(rest);
  const changed = next.filter((m) => {
    const old = byId.get(m.id);
    return old && canonical(machineFields(old)) !== canonical(fieldsOf(m));
  });
  const recoded = changed.filter((m) => byId.get(m.id).code !== m.code);
  if (recoded.length) {
    await Machine.bulkWrite(
      recoded.map((m) => ({
        updateOne: {
          filter: { _id: m.id, lineId: line._id },
          update: { $set: { code: `~${m.id}` } },
        },
      })),
      { session },
    );
  }
  const ops = [
    ...changed.map((m) => ({
      updateOne: { filter: { _id: m.id, lineId: line._id }, update: { $set: fieldsOf(m) } },
    })),
    ...added.map((m) => ({
      insertOne: {
        document: { _id: m.id, plantId: line.plantId, lineId: line._id, ...fieldsOf(m) },
      },
    })),
  ];
  if (ops.length) await Machine.bulkWrite(ops, { session, ordered: true });
  return { added: added.length, removed: removed.length, changed: changed.length };
}

function describeChange(before, next, counts) {
  const parts = [];
  if (before.name !== next.name) parts.push(`renamed to ${next.name}`);
  if (counts.added) parts.push(`+${counts.added} machine(s)`);
  if (counts.removed) parts.push(`-${counts.removed} machine(s)`);
  if (counts.changed) parts.push(`${counts.changed} machine(s) edited`);
  if (canonical(before.buffers) !== canonical(next.buffers)) parts.push('buffers changed');
  if (canonical(before.layout) !== canonical(next.layout)) parts.push('layout changed');
  if (before.description !== next.description) parts.push('description changed');
  return parts.join(', ') || 'no changes';
}

/**
 * The one way to change a line. Runs `build(currentDesign, { line, machines })`, which returns
 * the next design (name, description, layout, buffers, machines with ids), validates it,
 * writes line and machines in one transaction with version + 1, and records an audit entry.
 *
 * `expectedVersion`: the version the client's edit started from. If the line has moved on,
 * nothing is written and the response is a 409 whose details carry the current line.
 * Without it (single-machine routes) the change applies to whatever is current, still
 * incrementing the version so open designers notice.
 */
export async function commitLine(req, lineId, { expectedVersion, build, audit }) {
  let entityId = audit.entityId;
  try {
    await mongoose.connection.transaction(async (session) => {
      const line = await Line.scoped(req.plantScope).findById(lineId).session(session);
      if (!line) throw notFound('Line not found');
      if (expectedVersion !== undefined && line.version !== expectedVersion) {
        throw new StaleVersion();
      }
      const machines = await Machine.find({ lineId: line._id }).session(session).lean();
      const before = designOf(line, machines);
      const next = await build(structuredClone(before), { line, machines });
      const issues = designIssues(next);
      if (issues.length) throw badRequest('The line design is not valid', issues);

      const counts = await syncMachines(line, machines, next.machines, session);
      const updated = await Line.findOneAndUpdate(
        { _id: line._id, version: line.version },
        {
          $set: {
            name: next.name,
            description: next.description,
            layout: next.layout,
            buffers: next.buffers,
            updatedBy: req.user.id,
          },
          $inc: { version: 1 },
        },
        { session, returnDocument: 'after', runValidators: true },
      );
      if (!updated) throw new StaleVersion(); // a concurrent writer won the race

      const nextSorted = {
        ...next,
        machines: [...next.machines].sort((a, b) => a.code.localeCompare(b.code)),
      };
      entityId ??= line._id;
      await writeAudit(
        req,
        {
          action: audit.action,
          entityType: audit.entityType ?? 'line',
          entityId,
          plantId: line.plantId,
          summary: `${req.user.email} ${audit.verb ?? 'updated'} line ${next.name} (v${updated.version}): ${describeChange(before, next, counts)}`,
          ...diff(before, nextSorted),
        },
        { session },
      );
    });
  } catch (err) {
    if (!(err instanceof StaleVersion)) throw err;
    const current = await loadLineDto(req.plantScope, lineId);
    const who = current.updatedBy?.name ?? 'someone else';
    throw conflict(
      `This line was changed by ${who} (now version ${current.version}). Reload it or merge your changes.`,
      { current },
    );
  }
  const saved = await loadLineDto(req.plantScope, lineId);
  // Co-editors see that a newer version exists (Line Designer presence).
  publishToLine(lineId, SOCKET_EVENTS.LAYOUT_SAVED, {
    lineId: String(lineId),
    version: saved.version,
    by: { id: req.user.id, name: req.user.name },
  });
  return saved;
}

/** Grid position to the right of everything on the canvas. */
export function nextFreeSpot(layout, { gap = 200, y = 120 } = {}) {
  const nodes = layout.nodes ?? [];
  if (nodes.length === 0) return { x: 40, y };
  const right = Math.max(...nodes.map((n) => n.x));
  const atRight = nodes.filter((n) => n.x === right);
  return { x: right + gap, y: atRight[0]?.y ?? y };
}

/** The right-most node that feeds nothing yet: where appended machines connect. */
export function flowTail(layout) {
  const feeds = new Set(layout.edges.map((e) => e.from));
  const tails = layout.nodes.filter((n) => !feeds.has(n.id)).sort((a, b) => b.x - a.x || a.y - b.y);
  return tails[0]?.id ?? null;
}

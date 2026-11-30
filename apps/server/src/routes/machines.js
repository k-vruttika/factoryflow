import { Router } from 'express';
import mongoose from 'mongoose';
import {
  PERMISSIONS,
  createMachineSchema,
  idParamsSchema,
  machineListQuerySchema,
  nextMachineCode,
  updateMachineSchema,
} from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Line, Machine, WorkOrder, toMachineDto } from '../models/index.js';
import { commitLine, nextFreeSpot } from '../services/lines.js';

export const MACHINES_MOUNT = '/machines';

const newId = () => new mongoose.Types.ObjectId().toString();
const lineVersion = (line) => ({ id: line.id, version: line.version });

/**
 * Single-machine CRUD. Every change goes through commitLine, so it validates the whole line,
 * bumps the line's version (an open designer then gets a 409 and can merge) and is audited.
 */
export function createMachinesRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canDesign = requireRole(PERMISSIONS.DESIGN_LINES);

  router.get('/', canView, validate({ query: machineListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, lineId, type, plantId } = req.valid.query;
    const filter = {
      ...(lineId && { lineId }),
      ...(type && { type }),
      ...(q && { $or: [{ code: containsRegex(q) }, { name: containsRegex(q) }] }),
    };
    res.json(
      await paginate(Machine.scoped(req.plantScope, { plantId }), {
        filter,
        sort,
        limit,
        cursor,
        map: toMachineDto,
      }),
    );
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    const machine = await Machine.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!machine) throw notFound('Machine not found');
    res.json({ machine: toMachineDto(machine) });
  });

  router.post('/', canDesign, validate({ body: createMachineSchema }), async (req, res) => {
    const { lineId, x, y, ...fields } = req.valid.body;
    const exists = await Line.scoped(req.plantScope).exists({ _id: lineId });
    if (!exists) throw notFound('Line not found');
    const id = newId();
    const line = await commitLine(req, lineId, {
      build: (design) => {
        const spot = x !== undefined && y !== undefined ? { x, y } : nextFreeSpot(design.layout);
        const code = fields.code ?? nextMachineCode(design.machines);
        design.machines.push({ id, ...fields, code });
        design.layout.nodes.push({ id, kind: 'machine', ...spot });
        return design;
      },
      audit: {
        action: 'machine.create',
        entityType: 'machine',
        entityId: id,
        verb: 'added a machine to',
      },
    });
    res
      .status(201)
      .json({ machine: line.machines.find((m) => m.id === id), line: lineVersion(line) });
  });

  router.patch(
    '/:id',
    canDesign,
    validate({ params: idParamsSchema, body: updateMachineSchema }),
    async (req, res) => {
      const { id } = req.valid.params;
      const machine = await Machine.scoped(req.plantScope).findById(id).lean();
      if (!machine) throw notFound('Machine not found');
      const line = await commitLine(req, machine.lineId, {
        build: (design) => {
          const target = design.machines.find((m) => m.id === id);
          if (!target) throw notFound('Machine not found');
          Object.assign(target, req.valid.body);
          return design;
        },
        audit: {
          action: 'machine.update',
          entityType: 'machine',
          entityId: id,
          verb: 'edited a machine on',
        },
      });
      res.json({ machine: line.machines.find((m) => m.id === id), line: lineVersion(line) });
    },
  );

  router.delete('/:id', canDesign, validate({ params: idParamsSchema }), async (req, res) => {
    const { id } = req.valid.params;
    const machine = await Machine.scoped(req.plantScope).findById(id).lean();
    if (!machine) throw notFound('Machine not found');
    const openOrders = await WorkOrder.countDocuments({
      machineId: id,
      status: { $nin: ['done', 'cancelled'] },
    });
    if (openOrders > 0) {
      throw conflict(
        `Close or cancel the ${openOrders} open work order(s) of this machine before removing it`,
        { workOrders: openOrders },
      );
    }
    const line = await commitLine(req, machine.lineId, {
      build: (design) => {
        const { edges } = design.layout;
        const into = edges.find((e) => e.to === id);
        const outOf = edges.find((e) => e.from === id);
        design.machines = design.machines.filter((m) => m.id !== id);
        design.layout.nodes = design.layout.nodes.filter((n) => n.id !== id);
        design.layout.edges = edges.filter((e) => e.from !== id && e.to !== id);
        // Keep the line continuous: the previous step now feeds the next one.
        if (into && outOf) design.layout.edges.push({ id: newId(), from: into.from, to: outOf.to });
        return design;
      },
      audit: {
        action: 'machine.delete',
        entityType: 'machine',
        entityId: id,
        verb: 'removed a machine from',
      },
    });
    res.json({ line: lineVersion(line) });
  });

  return router;
}

import express, { Router } from 'express';
import mongoose from 'mongoose';
import {
  PERMISSIONS,
  createLineSchema,
  idParamsSchema,
  importQuerySchema,
  lineListQuerySchema,
  saveLineSchema,
} from '@factoryflow/shared';
import { ERROR_CODES } from '@factoryflow/shared';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Line, Machine, Scenario, User, toLineSummaryDto } from '../models/index.js';
import { writeAudit } from '../services/audit.js';
import { commitLine, designOf, flowTail, loadLineDto, nextFreeSpot } from '../services/lines.js';
import { lineOverview } from '../services/line-overview.js';
import { applyImport, buildImportReport } from '../services/machine-import.js';

export const LINES_MOUNT = '/lines';
export const CSV_TYPES = ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel'];

export function createLinesRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canDesign = requireRole(PERMISSIONS.DESIGN_LINES);

  router.get('/', canView, validate({ query: lineListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, plantId } = req.valid.query;
    const scoped = Line.scoped(req.plantScope, { plantId });
    const filter = q ? { name: containsRegex(q) } : {};
    const page = await paginate(scoped, { filter, sort, limit, cursor });
    const ids = page.data.map((l) => l._id);
    const [machines, editors] = await Promise.all([
      Machine.find({ lineId: { $in: ids } }, { lineId: 1, code: 1, name: 1, type: 1 }).lean(),
      User.find(
        { _id: { $in: page.data.map((l) => l.updatedBy).filter(Boolean) } },
        { name: 1 },
      ).lean(),
    ]);
    const editorById = new Map(editors.map((u) => [String(u._id), u]));
    res.json({
      data: page.data.map((line) =>
        toLineSummaryDto(
          { ...line, updatedBy: editorById.get(String(line.updatedBy)) ?? null },
          machines.filter((m) => String(m.lineId) === String(line._id)),
        ),
      ),
      nextCursor: page.nextCursor,
    });
  });

  router.get('/overview', canView, async (req, res) => {
    res.json({ data: await lineOverview(req.plantScope) });
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    res.json({ line: await loadLineDto(req.plantScope, req.valid.params.id) });
  });

  router.post('/', canDesign, validate({ body: createLineSchema }), async (req, res) => {
    const { plantId, ...fields } = req.valid.body;
    let line;
    await mongoose.connection.transaction(async (session) => {
      [line] = await Line.create(
        [{ ...fields, plantId: req.plantScope.assign(plantId), updatedBy: req.user.id }],
        { session },
      );
      await writeAudit(
        req,
        {
          action: 'line.create',
          entityType: 'line',
          entityId: line._id,
          plantId: line.plantId,
          summary: `${req.user.email} created line ${line.name}`,
          after: { name: line.name, description: line.description },
        },
        { session },
      );
    });
    res.status(201).json({ line: await loadLineDto(req.plantScope, line._id) });
  });

  // Full save from the Line Designer. `version` must match, or 409 with the current line.
  router.put(
    '/:id',
    canDesign,
    validate({ params: idParamsSchema, body: saveLineSchema }),
    async (req, res) => {
      const { version, ...design } = req.valid.body;
      const line = await commitLine(req, req.valid.params.id, {
        expectedVersion: version,
        build: () => design,
        audit: { action: 'line.update', verb: 'saved' },
      });
      res.json({ line });
    },
  );

  router.delete('/:id', canDesign, validate({ params: idParamsSchema }), async (req, res) => {
    const line = await Line.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!line) throw notFound('Line not found');
    const scenarios = await Scenario.countDocuments({ lineId: line._id });
    if (scenarios > 0) {
      throw conflict(`${scenarios} scenario(s) use this line; delete them first`, { scenarios });
    }
    await mongoose.connection.transaction(async (session) => {
      const machines = await Machine.find({ lineId: line._id }).session(session).lean();
      await Machine.deleteMany({ lineId: line._id }, { session });
      await Line.deleteOne({ _id: line._id }, { session });
      await writeAudit(
        req,
        {
          action: 'line.delete',
          entityType: 'line',
          entityId: line._id,
          plantId: line.plantId,
          summary: `${req.user.email} deleted line ${line.name} and its ${machines.length} machine(s)`,
          before: designOf(line, machines),
        },
        { session },
      );
    });
    res.status(204).end();
  });

  // CSV import of machines. mode=validate (default) only reports; mode=commit saves when every
  // row is valid, and needs the line version the report was made against.
  router.post(
    '/:id/import',
    canDesign,
    express.text({ type: CSV_TYPES, limit: '256kb' }),
    validate({ params: idParamsSchema, query: importQuerySchema }),
    async (req, res) => {
      if (typeof req.body !== 'string') {
        throw new AppError(415, ERROR_CODES.UNSUPPORTED_MEDIA_TYPE, 'Send the CSV as text/csv');
      }
      const { mode, version } = req.valid.query;
      const lineId = req.valid.params.id;
      const current = await loadLineDto(req.plantScope, lineId);
      const { report } = buildImportReport(req.body, current.machines);
      if (mode === 'validate')
        return res.json({ report, line: { id: current.id, version: current.version } });

      if (version === undefined) throw badRequest('Committing an import needs ?version=');
      if (!report.valid) throw badRequest('Fix the rows with errors before importing', report);
      const line = await commitLine(req, lineId, {
        expectedVersion: version,
        // Re-validate against the machines inside the transaction, not the earlier read.
        build: (design) => {
          const again = buildImportReport(req.body, design.machines);
          if (!again.report.valid)
            throw badRequest('Fix the rows with errors before importing', again.report);
          return applyImport(design, again.machines, { nextFreeSpot, flowTail });
        },
        audit: { action: 'line.import', verb: 'imported machines into' },
      });
      res.json({ report, line });
    },
  );

  return router;
}

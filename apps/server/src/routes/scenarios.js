import { Router } from 'express';
import mongoose from 'mongoose';
import {
  ACTIVE_RUN_STATUSES,
  PERMISSIONS,
  cloneScenarioSchema,
  createScenarioSchema,
  idParamsSchema,
  lineToScenarioConfig,
  scenarioListQuerySchema,
  updateScenarioSchema,
} from '@factoryflow/shared';
import { badRequest, conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  BottleneckShift,
  RunEvent,
  SCENARIO_HISTORY_LIMIT,
  Scenario,
  SimulationRun,
  User,
  toScenarioDto,
} from '../models/index.js';
import { writeAudit } from '../services/audit.js';
import { loadLineDto } from '../services/lines.js';
import { describeChanges, freeCloneName, loadScenarioDto } from '../services/scenarios.js';

export const SCENARIOS_MOUNT = '/scenarios';

const auditFields = (s) => ({
  name: s.name,
  description: s.description ?? '',
  version: s.version,
  parentId: s.parentId ? String(s.parentId) : null,
  config: s.config,
});

/**
 * Scenario manager (module 05). Reading needs viewDashboards; changing needs runSimulations
 * (admin, plant manager, operator). Every change is audited.
 */
export function createScenariosRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canRun = requireRole(PERMISSIONS.RUN_SIMULATIONS);

  router.get('/', canView, validate({ query: scenarioListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, lineId, plantId } = req.valid.query;
    const filter = { ...(lineId && { lineId }), ...(q && { name: containsRegex(q) }) };
    const page = await paginate(Scenario.scoped(req.plantScope, { plantId }), {
      filter,
      sort,
      limit,
      cursor,
    });
    const userIds = page.data.flatMap((s) => [
      s.createdBy,
      s.updatedBy,
      ...s.history.map((h) => h.by),
    ]);
    const users = await User.find({ _id: { $in: userIds.filter(Boolean) } }, { name: 1 }).lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    const who = (id) => (id ? (byId.get(String(id)) ?? null) : null);
    res.json({
      data: page.data.map((s) =>
        toScenarioDto({
          ...s,
          createdBy: who(s.createdBy),
          updatedBy: who(s.updatedBy),
          history: s.history.map((h) => ({ ...h, by: who(h.by) })),
        }),
      ),
      nextCursor: page.nextCursor,
    });
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    res.json({ scenario: await loadScenarioDto(req.plantScope, req.valid.params.id) });
  });

  router.post('/', canRun, validate({ body: createScenarioSchema }), async (req, res) => {
    const { lineId, name, description, config: given } = req.valid.body;
    const line = await loadLineDto(req.plantScope, lineId);
    let scenarioConfig = given;
    if (scenarioConfig) {
      if (scenarioConfig.line.id !== line.id) throw badRequest('config.line.id must be the line');
    } else {
      const snap = lineToScenarioConfig(line);
      if (snap.error) throw badRequest(snap.error);
      scenarioConfig = snap.config;
    }
    let scenario;
    await mongoose.connection.transaction(async (session) => {
      [scenario] = await Scenario.create(
        [
          {
            plantId: line.plantId,
            lineId: line.id,
            name,
            description,
            config: scenarioConfig,
            history: [
              {
                version: 1,
                at: new Date(),
                by: req.user.id,
                action: 'create',
                changes: [`Created from ${line.name} v${line.version}`],
              },
            ],
            createdBy: req.user.id,
            updatedBy: req.user.id,
          },
        ],
        { session },
      );
      await writeAudit(
        req,
        {
          action: 'scenario.create',
          entityType: 'scenario',
          entityId: scenario._id,
          plantId: scenario.plantId,
          summary: `${req.user.email} created scenario ${name} from ${line.name}`,
          after: auditFields(scenario),
        },
        { session },
      );
    });
    res.status(201).json({ scenario: await loadScenarioDto(req.plantScope, scenario._id) });
  });

  // Full save. `version` must match, or 409 with the current scenario in details.current.
  router.put(
    '/:id',
    canRun,
    validate({ params: idParamsSchema, body: updateScenarioSchema }),
    async (req, res) => {
      const { version, ...fields } = req.valid.body;
      const id = req.valid.params.id;
      await mongoose.connection.transaction(async (session) => {
        const current = await Scenario.scoped(req.plantScope).findById(id).session(session).lean();
        if (!current) throw notFound('Scenario not found');
        if (current.version !== version) {
          throw conflict('This scenario was changed by someone else', {
            current: await loadScenarioDto(req.plantScope, id),
          });
        }
        if (fields.config.line.id !== String(current.lineId)) {
          throw badRequest('config.line.id cannot change');
        }
        const changes = describeChanges(current, fields);
        const next = version + 1;
        const updated = await Scenario.findOneAndUpdate(
          { _id: id, version },
          {
            $set: { ...fields, updatedBy: req.user.id },
            $inc: { version: 1 },
            $push: {
              history: {
                $each: [
                  { version: next, at: new Date(), by: req.user.id, action: 'update', changes },
                ],
                $slice: -SCENARIO_HISTORY_LIMIT,
              },
            },
          },
          { returnDocument: 'after', session, runValidators: true },
        ).lean();
        if (!updated) {
          throw conflict('This scenario was changed by someone else', {
            current: await loadScenarioDto(req.plantScope, id),
          });
        }
        await writeAudit(
          req,
          {
            action: 'scenario.update',
            entityType: 'scenario',
            entityId: updated._id,
            plantId: updated.plantId,
            summary: `${req.user.email} saved scenario ${updated.name} (v${next}): ${
              changes.length ? changes.slice(0, 3).join('; ') : 'no changes'
            }`,
            before: auditFields(current),
            after: auditFields(updated),
          },
          { session },
        );
      });
      res.json({ scenario: await loadScenarioDto(req.plantScope, id) });
    },
  );

  router.post(
    '/:id/clone',
    canRun,
    validate({ params: idParamsSchema, body: cloneScenarioSchema }),
    async (req, res) => {
      const source = await Scenario.scoped(req.plantScope).findById(req.valid.params.id).lean();
      if (!source) throw notFound('Scenario not found');
      const name = req.valid.body.name ?? (await freeCloneName(source));
      let clone;
      await mongoose.connection.transaction(async (session) => {
        [clone] = await Scenario.create(
          [
            {
              plantId: source.plantId,
              lineId: source.lineId,
              name,
              description: req.valid.body.description ?? source.description,
              config: source.config,
              parentId: source._id,
              history: [
                {
                  version: 1,
                  at: new Date(),
                  by: req.user.id,
                  action: 'clone',
                  changes: [`Cloned from ${source.name} v${source.version}`],
                },
              ],
              createdBy: req.user.id,
              updatedBy: req.user.id,
            },
          ],
          { session },
        );
        await writeAudit(
          req,
          {
            action: 'scenario.clone',
            entityType: 'scenario',
            entityId: clone._id,
            plantId: clone.plantId,
            summary: `${req.user.email} cloned scenario ${source.name} as ${name}`,
            after: auditFields(clone),
          },
          { session },
        );
      });
      res.status(201).json({ scenario: await loadScenarioDto(req.plantScope, clone._id) });
    },
  );

  // Deletes the scenario with its runs. Clones of it move up to its parent.
  router.delete('/:id', canRun, validate({ params: idParamsSchema }), async (req, res) => {
    const scenario = await Scenario.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!scenario) throw notFound('Scenario not found');
    const active = await SimulationRun.exists({
      scenarioId: scenario._id,
      status: { $in: ACTIVE_RUN_STATUSES },
    });
    if (active)
      throw conflict('A run of this scenario is still queued or running; cancel it first');
    const runIds = (await SimulationRun.find({ scenarioId: scenario._id }, { _id: 1 }).lean()).map(
      (r) => r._id,
    );
    await mongoose.connection.transaction(async (session) => {
      await SimulationRun.deleteMany({ scenarioId: scenario._id }, { session });
      await BottleneckShift.deleteMany({ scenarioId: scenario._id }, { session });
      await Scenario.updateMany(
        { parentId: scenario._id },
        { $set: { parentId: scenario.parentId ?? null } },
        { session },
      );
      await Scenario.deleteOne({ _id: scenario._id }, { session });
      await writeAudit(
        req,
        {
          action: 'scenario.delete',
          entityType: 'scenario',
          entityId: scenario._id,
          plantId: scenario.plantId,
          summary: `${req.user.email} deleted scenario ${scenario.name} and its ${runIds.length} run(s)`,
          before: auditFields(scenario),
        },
        { session },
      );
    });
    // Time-series collections cannot be written inside a transaction.
    if (runIds.length) await RunEvent.deleteMany({ 'meta.runId': { $in: runIds } });
    res.status(204).end();
  });

  return router;
}

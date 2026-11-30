import { Router } from 'express';
import {
  PERMISSIONS,
  PREDICTION,
  RUN_STATUSES,
  idParamsSchema,
  predictionModelQuerySchema,
  trainPredictionSchema,
} from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Line, SimulationRun, toModelDto, toPredictionDto } from '../models/index.js';
import { latestModel, predictRun, trainLine, trainingRuns } from '../services/prediction/index.js';

export const PREDICTIONS_MOUNT = '/predictions';

/**
 * Bottleneck prediction (module 07).
 * - GET /predictions/models?lineId= : the line's current model and how many runs it can learn from.
 * - POST /predictions/models : train the line's model now (runSimulations); a nightly job retrains.
 * - GET /predictions/runs/:id : a finished run's per-minute predictions and early-warning alerts.
 */
export function createPredictionsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canRun = requireRole(PERMISSIONS.RUN_SIMULATIONS);

  const ownLine = async (req, lineId) => {
    const line = await Line.scoped(req.plantScope).exists({ _id: lineId });
    if (!line) throw notFound('Line not found');
  };

  router.get(
    '/models',
    canView,
    validate({ query: predictionModelQuerySchema }),
    async (req, res) => {
      const { lineId } = req.valid.query;
      await ownLine(req, lineId);
      const [model, { runs }] = await Promise.all([
        latestModel(req.plantScope, lineId),
        trainingRuns(lineId),
      ]);
      res.json({
        model: model ? toModelDto(model) : null,
        runs: runs.length,
        needed: PREDICTION.minRuns,
        horizonMin: PREDICTION.horizonMin,
      });
    },
  );

  router.post('/models', canRun, validate({ body: trainPredictionSchema }), async (req, res) => {
    const { lineId } = req.valid.body;
    await ownLine(req, lineId);
    const model = await trainLine(lineId, { userId: req.user.id, logger: req.log });
    res.status(201).json({ model: toModelDto(model) });
  });

  router.get('/runs/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    const run = await SimulationRun.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!run) throw notFound('Simulation not found');
    if (run.status !== RUN_STATUSES.SUCCEEDED || !run.bottleneck) {
      throw conflict('Predictions are made for finished runs');
    }
    const model = await latestModel(req.plantScope, run.lineId);
    if (!model) throw notFound('No prediction model for this line yet; train one first');
    const p = await predictRun(run, model);
    res.json({ prediction: toPredictionDto(p, model.stations), model: toModelDto(model) });
  });

  return router;
}

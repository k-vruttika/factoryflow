import { z } from 'zod';
import { objectIdSchema } from './common.js';

// Bottleneck prediction (module 07, SYNOPSIS 9.3): a TensorFlow.js model per line, trained on
// its finished runs, predicts which machine will be the bottleneck HORIZON minutes ahead and
// why, from the last WINDOW minutes of every machine's state, queue and output.

export const PREDICTION = Object.freeze({
  horizonMin: 10,
  windowMin: 10,
  /** Finished runs of a line needed before a model can be trained. */
  minRuns: 3,
  /** An alert needs at least this probability for a machine other than the current bottleneck. */
  alertProbability: 0.5,
  /** The same machine is not alerted again within this many minutes. */
  alertCooldownMin: 10,
});

export const predictionModelQuerySchema = z.object({ lineId: objectIdSchema });
export const trainPredictionSchema = z.object({ lineId: objectIdSchema }).strict();

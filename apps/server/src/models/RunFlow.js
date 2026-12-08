import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * The unit flow of a run's stored replication (replication 0): per-machine counters over time,
 * packing into cases and a capped sample of unit journeys (shared/flow.js). One document per
 * run, written with its results. Older runs have none; their flow is regenerated (a run is
 * deterministic) and stored on first request.
 */
const runFlowSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, ref: 'SimulationRun', required: true },
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    flow: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true, minimize: false },
);

runFlowSchema.index({ runId: 1 }, { unique: true });

export const RunFlow = mongoose.models.RunFlow ?? mongoose.model('RunFlow', runFlowSchema);

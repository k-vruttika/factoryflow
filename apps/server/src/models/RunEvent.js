import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Events of a run's stored replication (replication 0), as a MongoDB time-series collection
 * (SYNOPSIS 10.1). `t` is the event's moment on the clock: the run's queue time plus the
 * simulated seconds (`sec`). The metadata (run, line, machine, type) is what buckets are
 * grouped by. Types: `sample` (one per machine per simulated minute: seconds per state, queue,
 * output) and the incidents `breakdown`, `repair`, `changeover`, `rework`.
 *
 * Only replication 0 is stored: a run is deterministic, so any replication's full trace can be
 * regenerated from the run's config and seed.
 */
const runEventSchema = new Schema(
  {
    t: { type: Date, required: true },
    meta: {
      runId: { type: Schema.Types.ObjectId, required: true },
      lineId: { type: Schema.Types.ObjectId, required: true },
      machineId: { type: String, required: true },
      type: { type: String, required: true },
    },
    sec: { type: Number, required: true },
    data: { type: Schema.Types.Mixed, default: {} },
  },
  {
    timeseries: { timeField: 't', metaField: 'meta', granularity: 'seconds' },
    versionKey: false,
    minimize: false,
  },
);

runEventSchema.index({ 'meta.runId': 1, t: 1 });
runEventSchema.index({ 'meta.lineId': 1, t: 1 }); // SYNOPSIS 10.2: (lineId, t)

export const RunEvent = mongoose.models.RunEvent ?? mongoose.model('RunEvent', runEventSchema);

export const toRunEventDto = (e) => ({
  t: e.sec,
  type: e.meta.type,
  machineId: e.meta.machineId,
  data: e.data ?? {},
});

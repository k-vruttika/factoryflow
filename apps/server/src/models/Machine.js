import mongoose from 'mongoose';
import { MACHINE_STATUS_VALUES, MACHINE_TYPE_VALUES, cycleTimeSchema } from '@factoryflow/shared';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

/**
 * A machine on a line (SYNOPSIS 10.1). plantId is copied from the line so plant scoping works
 * on machines directly. Units: speed in units per minute, cycle time in seconds per unit,
 * MTBF, MTTR and changeover in minutes, reject rate as a fraction.
 */
const machineSchema = new Schema(
  {
    plantId: { type: Schema.Types.ObjectId, ref: 'Plant', required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'Line', required: true },
    code: { type: String, required: true, match: /^M\d{2,3}$/ },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    type: { type: String, enum: MACHINE_TYPE_VALUES, required: true },
    speed: { type: Number, required: true, min: 0 },
    cycleTime: {
      type: Schema.Types.Mixed,
      required: true,
      validate: {
        validator: (v) => cycleTimeSchema.safeParse(v).success,
        message: 'Invalid cycle time distribution',
      },
    },
    mtbfMin: { type: Number, required: true, min: 0 },
    mttrMin: { type: Number, required: true, min: 0 },
    changeover: {
      sameTypeMin: { type: Number, required: true, min: 0 },
      crossTypeMin: { type: Number, required: true, min: 0 },
    },
    rejectRate: { type: Number, required: true, min: 0, max: 1 },
    /**
     * Live status (module 16). Not part of the line design: the designer never sends it and
     * line saves never change it. A change to `down` is picked up by the change-stream listener
     * (services/machine-watch.js), which opens a breakdown work order.
     */
    state: {
      status: { type: String, enum: MACHINE_STATUS_VALUES, default: 'running' },
      since: { type: Date, default: null },
      reason: { type: String, default: '' },
      workOrderId: { type: Schema.Types.ObjectId, ref: 'WorkOrder', default: null },
      /** Last preventive service; the next one is due PM_FACTOR × MTBF later. */
      lastPmAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

machineSchema.index({ lineId: 1, code: 1 }, { unique: true });
machineSchema.index({ lineId: 1, type: 1 }); // SYNOPSIS 10.1
machineSchema.index({ plantId: 1, code: 1 });
machineSchema.plugin(plantScoped);

export const Machine = mongoose.models.Machine ?? mongoose.model('Machine', machineSchema);

/** The editable fields, as stored and compared (used for diffs and audit). */
export const machineFields = (m) => ({
  code: m.code,
  name: m.name,
  type: m.type,
  speed: m.speed,
  cycleTime: { ...m.cycleTime },
  mtbfMin: m.mtbfMin,
  mttrMin: m.mttrMin,
  changeover: { sameTypeMin: m.changeover.sameTypeMin, crossTypeMin: m.changeover.crossTypeMin },
  rejectRate: m.rejectRate,
});

export function toMachineDto(m) {
  return {
    id: String(m._id),
    lineId: String(m.lineId),
    plantId: String(m.plantId),
    ...machineFields(m),
    createdAt: new Date(m.createdAt).toISOString(),
    updatedAt: new Date(m.updatedAt).toISOString(),
  };
}

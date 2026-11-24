import mongoose from 'mongoose';
import { plantScoped } from '../lib/plant-scope.js';

const { Schema } = mongoose;

const shiftSchema = new Schema(
  { name: { type: String, required: true }, start: String, end: String },
  { _id: false },
);

const plantSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 12 },
    location: { type: String, default: '', maxlength: 200 },
    timezone: { type: String, default: 'Asia/Kolkata' },
    shifts: { type: [shiftSchema], default: [] },
  },
  { timestamps: true },
);

plantSchema.index({ code: 1 }, { unique: true });
plantSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
// A plant "belongs" to itself: non-admins may only see the plant whose _id is their plantId.
plantSchema.plugin(plantScoped, { field: '_id' });

export const Plant = mongoose.models.Plant ?? mongoose.model('Plant', plantSchema);

export function toPlantDto(plant) {
  return {
    id: String(plant._id),
    name: plant.name,
    code: plant.code,
    location: plant.location ?? '',
    timezone: plant.timezone,
    shifts: (plant.shifts ?? []).map(({ name, start, end }) => ({ name, start, end })),
    createdAt: new Date(plant.createdAt).toISOString(),
    updatedAt: new Date(plant.updatedAt).toISOString(),
  };
}

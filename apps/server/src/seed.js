import { ROLES, ROLE_LABELS, passwordSchema } from '@factoryflow/shared';
import { Plant, User } from './models/index.js';
import { hashPassword } from './services/passwords.js';

export const DEFAULT_SEED_PASSWORD = 'Factory@2026';

export const SEED_PLANT = {
  name: 'Bengaluru Plant 1',
  code: 'BLR-1',
  location: 'Peenya Industrial Area, Bengaluru',
  timezone: 'Asia/Kolkata',
  shifts: [
    { name: 'A', start: '06:00', end: '14:00' },
    { name: 'B', start: '14:00', end: '22:00' },
    { name: 'C', start: '22:00', end: '06:00' },
  ],
};

export const SEED_USERS = [
  { role: ROLES.ADMIN, email: 'admin@factoryflow.local', name: 'Asha Admin' },
  { role: ROLES.PLANT_MANAGER, email: 'manager@factoryflow.local', name: 'Meera Manager' },
  { role: ROLES.OPERATOR, email: 'operator@factoryflow.local', name: 'Omkar Operator' },
  { role: ROLES.QC_INSPECTOR, email: 'qc@factoryflow.local', name: 'Kavya Inspector' },
  { role: ROLES.MAINTENANCE_TECH, email: 'maintenance@factoryflow.local', name: 'Mohan Tech' },
];

/**
 * Idempotent: upserts the demo plant and one active user per role, and resets their passwords
 * to `password`. Other data is left alone.
 * TODO(later phases): products, lines and a month of history (SYNOPSIS 8.3).
 */
export async function seedDatabase(config, { password = DEFAULT_SEED_PASSWORD } = {}) {
  passwordSchema.parse(password);
  const plant = await Plant.findOneAndUpdate(
    { code: SEED_PLANT.code },
    { $set: SEED_PLANT },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );
  const passwordHash = await hashPassword(config, password);
  const now = new Date();
  const users = [];
  for (const { role, email, name } of SEED_USERS) {
    const user = await User.findOneAndUpdate(
      { email },
      {
        $set: { name, role, plantId: plant._id, status: 'active', passwordHash },
        $setOnInsert: { passwordChangedAt: now, themePreference: 'system' },
      },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
    users.push({ role, roleLabel: ROLE_LABELS[role], email: user.email, name: user.name });
  }
  return { plant: { id: String(plant._id), name: plant.name, code: plant.code }, users, password };
}

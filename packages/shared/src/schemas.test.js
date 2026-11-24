import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPlantSchema,
  inviteSchema,
  loginSchema,
  passwordSchema,
  updateMeSchema,
  updateUserSchema,
  userListQuerySchema,
} from './index.js';

test('login normalises the email', () => {
  const parsed = loginSchema.parse({ email: '  Admin@Example.COM ', password: 'x' });
  assert.equal(parsed.email, 'admin@example.com');
});

test('password policy: length, letter and digit', () => {
  assert.equal(passwordSchema.safeParse('short1').success, false);
  assert.equal(passwordSchema.safeParse('onlyletterslong').success, false);
  assert.equal(passwordSchema.safeParse('1234567890').success, false);
  assert.equal(passwordSchema.safeParse('Factory@2026x').success, true);
  assert.equal(passwordSchema.safeParse(`a1${'x'.repeat(80)}`).success, false);
});

test('invite needs a known role and a plant id', () => {
  const base = { email: 'a@b.co', name: 'A', plantId: '0123456789abcdef01234567' };
  assert.equal(inviteSchema.safeParse({ ...base, role: 'qcInspector' }).success, true);
  assert.equal(inviteSchema.safeParse({ ...base, role: 'root' }).success, false);
  assert.equal(inviteSchema.safeParse({ ...base, role: 'admin', plantId: 'x' }).success, false);
});

test('update schemas reject empty and unknown fields', () => {
  assert.equal(updateUserSchema.safeParse({}).success, false);
  assert.equal(updateUserSchema.safeParse({ passwordHash: 'x' }).success, false);
  assert.equal(updateUserSchema.safeParse({ status: 'invited' }).success, false);
  assert.equal(updateMeSchema.safeParse({ role: 'admin' }).success, false);
  assert.equal(updateMeSchema.safeParse({ themePreference: 'light' }).success, true);
});

test('list query coerces limit and validates sort', () => {
  const parsed = userListQuerySchema.parse({ limit: '10', sort: '-email' });
  assert.equal(parsed.limit, 10);
  assert.equal(parsed.sort, '-email');
  assert.equal(userListQuerySchema.parse({}).sort, 'name');
  assert.equal(userListQuerySchema.safeParse({ sort: 'passwordHash' }).success, false);
  assert.equal(userListQuerySchema.safeParse({ limit: '1000' }).success, false);
});

test('plant code is upper-cased and shifts use HH:MM', () => {
  const plant = createPlantSchema.parse({
    name: 'P',
    code: 'blr-1',
    shifts: [{ name: 'A', start: '06:00', end: '14:00' }],
  });
  assert.equal(plant.code, 'BLR-1');
  assert.equal(plant.timezone, 'Asia/Kolkata');
  const bad = createPlantSchema.safeParse({
    name: 'P',
    code: 'X1',
    shifts: [{ name: 'A', start: '6am', end: '14:00' }],
  });
  assert.equal(bad.success, false);
});

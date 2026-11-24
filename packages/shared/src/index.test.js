import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAUSES, ERROR_CODES, errorResponseSchema, healthResponseSchema } from './index.js';

test('cause enum has the four attributed causes', () => {
  assert.deepEqual(Object.values(CAUSES).sort(), ['breakdown', 'changeover', 'process', 'rework']);
});

test('error response schema accepts the agreed shape', () => {
  const body = { error: { code: ERROR_CODES.NOT_FOUND, message: 'nope', details: null } };
  assert.equal(errorResponseSchema.safeParse(body).success, true);
});

test('health response schema rejects an unknown status', () => {
  const body = { status: 'weird', db: 'connected', uptime: 1, version: '0.1.0' };
  assert.equal(healthResponseSchema.safeParse(body).success, false);
});

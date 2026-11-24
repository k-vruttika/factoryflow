import request from 'supertest';
import { healthResponseSchema } from '@factoryflow/shared';
import { buildTestApp, connectTestDb, disconnectTestDb } from './helpers.js';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

test('GET /api/v1/health reports a connected database', async () => {
  const res = await request(buildTestApp()).get('/api/v1/health');
  expect(res.status).toBe(200);
  expect(healthResponseSchema.parse(res.body)).toMatchObject({ status: 'ok', db: 'connected' });
  expect(res.headers['x-request-id']).toBeTruthy();
});

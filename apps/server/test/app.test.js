import request from 'supertest';
import { errorResponseSchema, healthResponseSchema } from '@factoryflow/shared';
import { buildTestApp } from './helpers.js';

const app = buildTestApp();

test('health returns 503 degraded when the database is not connected', async () => {
  const res = await request(app).get('/api/v1/health');
  expect(res.status).toBe(503);
  expect(healthResponseSchema.parse(res.body)).toMatchObject({
    status: 'degraded',
    db: 'disconnected',
  });
});

test('unknown routes return the agreed 404 error shape', async () => {
  const res = await request(app).get('/api/v1/nope');
  expect(res.status).toBe(404);
  expect(errorResponseSchema.parse(res.body).error.code).toBe('NOT_FOUND');
});

test('malformed JSON returns a 400 validation error', async () => {
  const res = await request(app)
    .post('/api/v1/health')
    .set('Content-Type', 'application/json')
    .send('{bad');
  expect(res.status).toBe(400);
  expect(res.body.error.code).toBe('VALIDATION_ERROR');
});

test('an incoming x-request-id is echoed back', async () => {
  const res = await request(app).get('/api/v1/health').set('x-request-id', 'abc-123');
  expect(res.headers['x-request-id']).toBe('abc-123');
});

test('CORS allows listed origins only', async () => {
  const ok = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
  expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  const bad = await request(app).get('/api/v1/health').set('Origin', 'http://evil.example');
  expect(bad.headers['access-control-allow-origin']).toBeUndefined();
});

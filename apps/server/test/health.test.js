import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { healthResponseSchema } from '@factoryflow/shared';
import { buildTestApp } from './helpers.js';

let replSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

test('GET /api/v1/health reports a connected database', async () => {
  const res = await request(buildTestApp()).get('/api/v1/health');
  expect(res.status).toBe(200);
  expect(healthResponseSchema.parse(res.body)).toMatchObject({ status: 'ok', db: 'connected' });
  expect(res.headers['x-request-id']).toBeTruthy();
});

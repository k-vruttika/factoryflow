import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { createApp } from '../src/app.js';
import { Plant, User } from '../src/models/index.js';
import { REFRESH_COOKIE } from '../src/services/sessions.js';
import { createMailer } from '../src/services/mailer.js';

export const TEST_PASSWORD = 'Correct-horse-42';

export const TEST_ENV = {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://localhost:27017/factoryflow-test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  BCRYPT_ROUNDS: '4',
  AUTH_RATE_LIMIT_MAX: '1000',
  REFRESH_RATE_LIMIT_MAX: '1000',
  API_RATE_LIMIT_MAX: '10000',
  JOB_POLL_INTERVAL: '100ms',
  SIM_WORKERS: '2',
};

export function testConfig(overrides = {}) {
  return loadConfig({ ...TEST_ENV, ...overrides });
}

/** The real mailer with a transport that records each message instead of sending it. */
export function captureMailer(config = testConfig()) {
  const sent = [];
  const mailer = createMailer(config, null, { send: async (message) => sent.push(message) });
  return {
    ...mailer,
    sent,
    last: (kind) => [...sent].reverse().find((m) => !kind || m.kind === kind),
  };
}

export function buildTestContext(envOverrides = {}) {
  const config = testConfig(envOverrides);
  const mailer = captureMailer(config);
  const app = createApp({ config, logger: createLogger(config), mailer });
  // The simulation job queue; tests that run simulations start it with jobs.start(db).
  return { app, config, mailer, jobs: app.locals.jobs };
}

/** Back-compat for the Phase 1-2 tests. */
export const buildTestApp = (envOverrides) => buildTestContext(envOverrides).app;

/** Connect this test file to its own database on the shared replica set. */
export async function connectTestDb() {
  const uri = process.env.TEST_MONGO_URI;
  if (!uri) throw new Error('TEST_MONGO_URI not set: is jest globalSetup configured?');
  await mongoose.connect(uri, { dbName: `ff-test-${randomUUID().slice(0, 8)}` });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

export async function disconnectTestDb() {
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
}

let seq = 0;
export async function createPlant(overrides = {}) {
  seq += 1;
  return Plant.create({ name: `Plant ${seq}`, code: `P-${seq}`, ...overrides });
}

export async function createUser({
  role = 'operator',
  plant,
  password = TEST_PASSWORD,
  ...rest
} = {}) {
  seq += 1;
  const plantDoc = plant ?? (await createPlant());
  return User.create({
    name: `User ${seq}`,
    email: `user${seq}@test.local`,
    role,
    plantId: plantDoc._id,
    status: 'active',
    passwordHash: password ? await bcrypt.hash(password, 4) : null,
    ...rest,
  });
}

/** Value of the refresh cookie from a response, or null. */
export function refreshCookieFrom(res) {
  const header = [].concat(res.headers['set-cookie'] ?? []);
  const line = header.find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  if (!line) return null;
  const value = line.split(';')[0].slice(REFRESH_COOKIE.length + 1);
  return value || null;
}

export const cookieHeader = (value) => `${REFRESH_COOKIE}=${value}`;

/** Sign in through the API. Returns the access token, refresh cookie value and response. */
export async function login(app, user, password = TEST_PASSWORD) {
  const res = await request(app).post('/api/v1/auth/login').send({ email: user.email, password });
  if (res.status !== 200)
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.accessToken, cookie: refreshCookieFrom(res), res };
}

export const bearer = (token) => ({ Authorization: `Bearer ${token}` });

/** Poll `check` until it returns a truthy value (returned), or fail after `timeout` ms. */
export async function waitFor(
  check,
  { timeout = 30_000, interval = 50, label = 'condition' } = {},
) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

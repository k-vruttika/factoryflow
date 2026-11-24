import request from 'supertest';
import { createLogger } from '../src/logger.js';
import { createApp } from '../src/app.js';
import { captureMailer, testConfig } from './helpers.js';

function buildLoggedApp() {
  const lines = [];
  const config = testConfig({ LOG_LEVEL: 'info' });
  const destination = { write: (chunk) => lines.push(JSON.parse(chunk)) };
  return {
    app: createApp({ config, logger: createLogger(config, destination), mailer: captureMailer() }),
    lines,
  };
}

test('each request produces exactly one log line with the agreed fields and no headers', async () => {
  const { app, lines } = buildLoggedApp();
  await request(app)
    .get('/api/v1/health')
    .set('x-request-id', 'req-42')
    .set('Authorization', 'Bearer secret-token');

  expect(lines).toHaveLength(1);
  const [line] = lines;
  expect(line.req).toEqual({ id: 'req-42', method: 'GET', url: '/api/v1/health' });
  expect(line.res).toEqual({ statusCode: 503 });
  expect(typeof line.responseTime).toBe('number');
  expect(line.msg).toMatch(/^GET \/api\/v1\/health 503/);
  expect(JSON.stringify(line)).not.toMatch(/secret-token|headers/i);
});

test('a 404 is logged once at warn level', async () => {
  const { app, lines } = buildLoggedApp();
  await request(app).get('/api/v1/nope');
  expect(lines).toHaveLength(1);
  expect(lines[0].level).toBe(40);
  expect(lines[0].res.statusCode).toBe(404);
});

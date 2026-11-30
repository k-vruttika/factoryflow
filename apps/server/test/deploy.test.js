import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { buildTestContext, testConfig } from './helpers.js';

const THEME = "document.documentElement.dataset.theme='dark';";
let dir;
let app;

beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'ff-client-'));
  writeFileSync(
    path.join(dir, 'index.html'),
    `<!doctype html><html><head><script>${THEME}</script>` +
      '<script type="module" src="/assets/index-abc.js"></script></head><body></body></html>',
  );
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
  writeFileSync(path.join(dir, 'sw.js'), 'self.x=1');
  ({ app } = buildTestContext({ CLIENT_DIST_DIR: dir }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('serving the built client', () => {
  test('client routes get index.html with a strict CSP allowing the inline theme script', async () => {
    const hash = createHash('sha256').update(THEME).digest('base64');
    for (const url of ['/', '/qc-station', '/simulation-runs/runs/abc', '/index.html']) {
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      const csp = res.headers['content-security-policy'];
      expect(csp).toContain(`script-src 'self' 'sha256-${hash}'`);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain("'unsafe-eval'");
    }
  });

  test('hashed assets are cached for a year; the service worker is not cached', async () => {
    const asset = await request(app).get('/assets/index-abc.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const sw = await request(app).get('/sw.js');
    expect(sw.headers['cache-control']).toBe('no-cache');
  });

  test('the API keeps its JSON errors; without a build the API runs alone', async () => {
    const res = await request(app).get('/api/v1/nothing-here');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    const { app: apiOnly } = buildTestContext({ CLIENT_DIST_DIR: path.join(dir, 'missing') });
    expect((await request(apiOnly).get('/qc-station')).status).toBe(404);
  });

  test('deployment config: Sentry DSN must be a URL; production defaults', () => {
    expect(() => testConfig({ SENTRY_DSN: 'not a url' })).toThrow(/SENTRY_DSN/);
    expect(testConfig({ SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1' }).SENTRY_DSN).toMatch(
      /^https:/,
    );
  });
});

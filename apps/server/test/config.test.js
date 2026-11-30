import { ConfigError, loadConfig } from '../src/config.js';
import { parseDuration } from '../src/lib/duration.js';

const base = {
  MONGODB_URI: 'mongodb://localhost/x',
  JWT_ACCESS_SECRET: 'dev-only-secret-0123456789abcdef0123456789',
};

test('fails fast when MONGODB_URI is missing', () => {
  expect(() => loadConfig({ JWT_ACCESS_SECRET: base.JWT_ACCESS_SECRET })).toThrow(ConfigError);
});

test('rejects a non-mongodb URI and a bad port', () => {
  expect(() => loadConfig({ ...base, MONGODB_URI: 'http://x', PORT: '99999' })).toThrow(
    /MONGODB_URI/,
  );
});

test('applies defaults and splits CORS origins', () => {
  const cfg = loadConfig({ ...base, CORS_ORIGINS: 'http://a, http://b' });
  expect(cfg.PORT).toBe(4000);
  expect(cfg.CORS_ORIGINS).toEqual(['http://a', 'http://b']);
});

test('requires a JWT secret of at least 32 characters', () => {
  expect(() => loadConfig({ MONGODB_URI: base.MONGODB_URI })).toThrow(/JWT_ACCESS_SECRET/);
  expect(() => loadConfig({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/32/);
});

test('token lifetimes parse from durations, with safe defaults', () => {
  const cfg = loadConfig(base);
  expect(cfg.ACCESS_TOKEN_TTL).toBe(15 * 60_000);
  expect(cfg.REFRESH_TOKEN_TTL).toBe(7 * 86_400_000);
  expect(cfg.INVITE_TOKEN_TTL).toBe(72 * 3_600_000);
  expect(cfg.RESET_TOKEN_TTL).toBe(3_600_000);
  expect(loadConfig({ ...base, ACCESS_TOKEN_TTL: '5m' }).ACCESS_TOKEN_TTL).toBe(300_000);
  expect(() => loadConfig({ ...base, ACCESS_TOKEN_TTL: 'forever' })).toThrow(/ACCESS_TOKEN_TTL/);
  expect(() => loadConfig({ ...base, ACCESS_TOKEN_TTL: '2d' })).toThrow(/ACCESS_TOKEN_TTL/);
});

test('cookie is secure and docs are off by default in production', () => {
  const dev = loadConfig(base);
  expect(dev.COOKIE_SECURE).toBe(false);
  expect(dev.API_DOCS).toBe(true);
  const prod = loadConfig({
    ...base,
    NODE_ENV: 'production',
    JWT_ACCESS_SECRET: 'q8Zr0vYw3n7LkP2xT9bM4cH6dF1sJ5gA',
    MAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'smtp.example.com',
  });
  expect(prod.COOKIE_SECURE).toBe(true);
  expect(prod.API_DOCS).toBe(false);
});

test('production rejects placeholder secrets and the console mailer', () => {
  expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(
    /JWT_ACCESS_SECRET[\s\S]*MAIL_TRANSPORT|MAIL_TRANSPORT[\s\S]*JWT_ACCESS_SECRET/,
  );
});

test('smtp transport needs a host', () => {
  expect(() => loadConfig({ ...base, MAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_HOST/);
});

test('parseDuration', () => {
  expect(parseDuration('90s')).toBe(90_000);
  expect(parseDuration('1h')).toBe(3_600_000);
  expect(Number.isNaN(parseDuration('1 week'))).toBe(true);
});

test('blank values mean "not set", so .env.example works as copied', () => {
  const config = loadConfig({
    ...base,
    SIM_WORKERS: '',
    SMTP_HOST: '',
    SEED_PASSWORD: '  ',
    JOB_POLL_INTERVAL: '',
  });
  expect(config.SIM_WORKERS).toBeGreaterThanOrEqual(1);
  expect(config.SMTP_HOST).toBeUndefined();
  expect(() => loadConfig({ ...base, MONGODB_URI: '' })).toThrow(ConfigError);
});

import { ConfigError, loadConfig } from '../src/config.js';

test('fails fast when MONGODB_URI is missing', () => {
  expect(() => loadConfig({})).toThrow(ConfigError);
});

test('rejects a non-mongodb URI and a bad port', () => {
  expect(() => loadConfig({ MONGODB_URI: 'http://x', PORT: '99999' })).toThrow(/MONGODB_URI/);
});

test('applies defaults and splits CORS origins', () => {
  const cfg = loadConfig({
    MONGODB_URI: 'mongodb://localhost/x',
    CORS_ORIGINS: 'http://a, http://b',
  });
  expect(cfg.PORT).toBe(4000);
  expect(cfg.CORS_ORIGINS).toEqual(['http://a', 'http://b']);
});

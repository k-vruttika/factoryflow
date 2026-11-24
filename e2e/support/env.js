// Settings shared by playwright.config.js, the database reset and the tests.
// E2E runs on its own ports and its own database, so it never touches `npm run dev` or Atlas.

export const E2E_API_PORT = 4100;
export const E2E_CLIENT_PORT = 5174;
export const E2E_BASE_URL = `http://localhost:${E2E_CLIENT_PORT}`;
export const E2E_API_URL = `http://localhost:${E2E_API_PORT}/api/v1`;

/** The local Docker Mongo (docker compose up mongo), database factoryflow_e2e. */
export const E2E_MONGODB_URI =
  process.env.E2E_MONGODB_URI ??
  'mongodb://localhost:27017/factoryflow_e2e?replicaSet=rs0&directConnection=true';

export const SEED_PASSWORD = 'Factory@2026';

/**
 * Environment for the API server and the seed. Every value the run depends on is set here,
 * because the server also loads apps/server/.env (dotenv never overrides a variable that is set).
 */
export const E2E_SERVER_ENV = {
  NODE_ENV: 'development',
  PORT: String(E2E_API_PORT),
  MONGODB_URI: E2E_MONGODB_URI,
  CORS_ORIGINS: E2E_BASE_URL,
  APP_URL: E2E_BASE_URL,
  LOG_LEVEL: 'error', // expected 401s (signed-out session restores) would flood the output
  JWT_ACCESS_SECRET: 'e2e-only-secret-0123456789abcdef0123456789',
  ACCESS_TOKEN_TTL: '15m',
  REFRESH_TOKEN_TTL: '7d',
  BCRYPT_ROUNDS: '4',
  COOKIE_SECURE: 'false',
  TRUST_PROXY: '0',
  MAIL_TRANSPORT: 'console',
  API_DOCS: 'true',
  // Many sign-ins from one IP in a few seconds: lift the limits for the run.
  AUTH_RATE_LIMIT_MAX: '10000',
  REFRESH_RATE_LIMIT_MAX: '10000',
  API_RATE_LIMIT_MAX: '100000',
  SEED_PASSWORD,
};

export const SEEDED_USERS = {
  admin: { email: 'admin@factoryflow.local', name: 'Asha Admin', home: '/admin/users' },
  plantManager: { email: 'manager@factoryflow.local', name: 'Meera Manager', home: '/' },
  operator: {
    email: 'operator@factoryflow.local',
    name: 'Omkar Operator',
    home: '/simulation-runs',
  },
  qcInspector: { email: 'qc@factoryflow.local', name: 'Kavya Inspector', home: '/qc-station' },
  maintenanceTech: {
    email: 'maintenance@factoryflow.local',
    name: 'Mohan Tech',
    home: '/maintenance',
  },
};

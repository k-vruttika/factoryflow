// Drops the e2e database so every run starts from a fresh seed. Run by playwright.config.js
// before the seed and the API server start. Refuses anything that is not a local *_e2e database.
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { E2E_MONGODB_URI } from './env.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// mongoose is a dependency of the server workspace; resolve it from there.
const require = createRequire(path.join(root, 'apps', 'server', 'package.json'));
const mongoose = require('mongoose');

const uri = new URL(E2E_MONGODB_URI);
const dbName = uri.pathname.replace(/^\//, '');
const local = ['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname);
if (!local || !dbName.endsWith('_e2e')) {
  console.error(
    `Refusing to reset ${uri.hostname}/${dbName}: e2e only drops a local *_e2e database.`,
  );
  process.exit(1);
}

try {
  await mongoose.connect(E2E_MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  console.log(`[e2e] dropped ${dbName} on ${uri.host}`);
} catch (err) {
  console.error(`[e2e] cannot reach MongoDB at ${uri.host}: ${err.message}`);
  console.error('[e2e] start it with: docker compose up -d mongo');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}

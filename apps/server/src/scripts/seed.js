// npm run seed  (from the repo root or apps/server). Works the same on Windows and Ubuntu.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { ConfigError, loadConfig } from '../config.js';
import { seedDatabase } from '../seed.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '..', '.env'), quiet: true });

let config;
try {
  config = loadConfig();
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(err.message);
  console.error('Copy apps/server/.env.example to apps/server/.env and fill it in.');
  process.exit(1);
}

if (config.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
  console.error(
    'Refusing to seed with NODE_ENV=production. Set SEED_ALLOW_PRODUCTION=true to force.',
  );
  process.exit(1);
}

try {
  await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  await mongoose.connection.syncIndexes();
  const r = await seedDatabase(config, { password: process.env.SEED_PASSWORD || undefined });
  const { plant, users, password } = r;

  const width = Math.max(...users.map((u) => u.roleLabel.length));
  console.log(`\nSeeded plant: ${plant.name} (${plant.code}, id ${plant.id})\n`);
  console.log('Users (all active):');
  for (const u of users) console.log(`  ${u.roleLabel.padEnd(width)}  ${u.email}`);
  console.log('\nLines:');
  for (const l of r.lines) console.log(`  ${l.name}  ${l.machines} machines  (${l.status})`);
  console.log('Products:');
  for (const p of r.products) console.log(`  ${p.type.padEnd(6)}  ${p.sku.padEnd(8)}  ${p.name}`);
  console.log(`Scenarios: ${r.scenarios.map((s) => s.name).join(', ')}`);
  console.log(
    `Added now: ${r.runs} baseline runs, ${r.orders} orders, ${r.inspections} QC inspections, ` +
      `${r.workOrders} breakdown work orders, ${r.productionLogs} shift logs, ${r.reports} reports`,
  );
  console.log(`Inventory: ${r.inventory.items} packaging items (${r.inventory.created} new)`);
  console.log(`\nDev password for every seeded user: ${password}\n`);
  for (const w of r.warnings ?? []) console.warn(`Warning: ${w}`);
} catch (err) {
  console.error(`Seeding failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}

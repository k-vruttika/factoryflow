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
  const { plant, users, password, line, products, scenario, inventory, orders, productionLogs } =
    await seedDatabase(config, {
      password: process.env.SEED_PASSWORD || undefined,
    });

  const width = Math.max(...users.map((u) => u.roleLabel.length));
  console.log(`\nSeeded plant: ${plant.name} (${plant.code}, id ${plant.id})\n`);
  console.log('Users (all active):');
  for (const u of users) console.log(`  ${u.roleLabel.padEnd(width)}  ${u.email}`);
  console.log(`\nLine: ${line.name} (${line.machines} machines, id ${line.id})`);
  console.log('Products:');
  for (const p of products) console.log(`  ${p.type.padEnd(6)}  ${p.sku.padEnd(8)}  ${p.name}`);
  console.log(`Scenario: ${scenario.name} (id ${scenario.id})`);
  console.log(
    `Inventory: ${inventory.items} packaging items (${inventory.created} new); orders added: ${orders}`,
  );
  console.log(
    `Production history: ${productionLogs ? `${productionLogs} shift logs added` : 'already there'}`,
  );
  console.log(`\nDev password for every seeded user: ${password}\n`);
} catch (err) {
  console.error(`Seeding failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}

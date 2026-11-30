import mongoose from 'mongoose';
import {
  ROLES,
  ROLE_LABELS,
  addDays,
  dayToDate,
  defaultMachine,
  idealRateOf,
  lineToScenarioConfig,
  localDay,
  passwordSchema,
  shiftWindow,
} from '@factoryflow/shared';
import {
  InventoryItem,
  Line,
  Machine,
  PRODUCT_MODELS,
  Plant,
  Product,
  ProductionLog,
  ProductionOrder,
  Scenario,
  StockMovement,
  User,
  toLineDto,
  toMachineDto,
} from './models/index.js';
import { hashPassword } from './services/passwords.js';

export const DEFAULT_SEED_PASSWORD = 'Factory@2026';

export const SEED_PLANT = {
  name: 'Bengaluru Plant 1',
  code: 'BLR-1',
  location: 'Peenya Industrial Area, Bengaluru',
  timezone: 'Asia/Kolkata',
  shifts: [
    { name: 'A', start: '06:00', end: '14:00' },
    { name: 'B', start: '14:00', end: '22:00' },
    { name: 'C', start: '22:00', end: '06:00' },
  ],
};

export const SEED_USERS = [
  { role: ROLES.ADMIN, email: 'admin@factoryflow.local', name: 'Asha Admin' },
  { role: ROLES.PLANT_MANAGER, email: 'manager@factoryflow.local', name: 'Meera Manager' },
  { role: ROLES.OPERATOR, email: 'operator@factoryflow.local', name: 'Omkar Operator' },
  { role: ROLES.QC_INSPECTOR, email: 'qc@factoryflow.local', name: 'Kavya Inspector' },
  { role: ROLES.MAINTENANCE_TECH, email: 'maintenance@factoryflow.local', name: 'Mohan Tech' },
];

/** Line A (SYNOPSIS 9.4 example line): rinse, fill, label, inspect, pack. */
export const SEED_LINE = {
  name: 'Line A',
  description: 'Bottling line for 500 ml juice. Demo data from npm run seed.',
  machines: [
    ['M01', 'Rinser', 'rinser'],
    ['M02', 'Filler', 'filler'],
    ['M03', 'Labeller', 'labeller'],
    ['M04', 'QC Inspection', 'qcInspection'],
    ['M05', 'Packer', 'packer'],
  ],
  // A buffer between the filler and the labeller, so the demo shows both node kinds.
  bufferAfter: 'M02',
  buffer: { name: 'Accumulation table', capacity: 60 },
};

export const SEED_PRODUCTS = [
  {
    type: 'liquid',
    name: 'Mango Juice 500 ml',
    sku: 'MJ-500',
    container: 'pet-bottle',
    material: 'PET plastic',
    pricePaise: 4500,
    description: 'Alphonso mango juice in a cylindrical PET bottle.',
    shelfLifeDays: 180,
    fill: { volumeMl: 500 },
    qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
  },
  {
    type: 'solid',
    name: 'Butter Biscuits 12-pack',
    sku: 'BB-12',
    container: 'box',
    material: 'Folding carton',
    pricePaise: 3000,
    description: 'Twelve butter biscuits in a printed carton.',
    shelfLifeDays: 270,
    fill: { unitsPerPack: 12, targetWeightG: 200 },
    qcLimits: { weightMinG: 196, weightMaxG: 206, checkBatchCode: true, checkExpiry: true },
  },
  {
    type: 'powder',
    name: 'Detergent Powder 1 kg',
    sku: 'DP-1000',
    container: 'pouch',
    material: 'Laminated LDPE',
    pricePaise: 12000,
    description: 'Front-load detergent in a stand-up pouch.',
    shelfLifeDays: 730,
    fill: { netWeightG: 1000 },
    qcLimits: { weightMinG: 995, weightMaxG: 1015, sealCheck: true, printCheck: true },
  },
];

/** One baseline scenario of Line A: the line as designed, running Mango Juice all shift. */
export const SEED_SCENARIO = {
  name: 'Line A baseline',
  description: 'Line A as designed, one batch of Mango Juice 500 ml. Demo data from npm run seed.',
  productSku: 'MJ-500',
  quantity: 50_000,
};

const oid = () => new mongoose.Types.ObjectId();

/** Create Line A once. If it exists it is left as it is, so the seed never undoes edits. */
async function seedLine(plant, editorId) {
  const existing = await Line.findOne({ plantId: plant._id, name: SEED_LINE.name });
  if (existing) return existing;
  const machines = SEED_LINE.machines.map(([code, name, type]) => ({
    _id: oid(),
    ...defaultMachine(type, { code, name }),
  }));
  const bufferId = oid().toString();
  const order = [];
  for (const m of machines) {
    order.push({ id: String(m._id), kind: 'machine' });
    if (m.code === SEED_LINE.bufferAfter) order.push({ id: bufferId, kind: 'buffer' });
  }
  const nodes = order.map((n, i) => ({ ...n, x: 40 + i * 200, y: 120 }));
  const edges = nodes
    .slice(1)
    .map((n, i) => ({ id: oid().toString(), from: nodes[i].id, to: n.id }));
  await mongoose.connection.transaction(async (session) => {
    const [line] = await Line.create(
      [
        {
          plantId: plant._id,
          name: SEED_LINE.name,
          description: SEED_LINE.description,
          layout: { nodes, edges },
          buffers: [{ id: bufferId, ...SEED_LINE.buffer }],
          updatedBy: editorId,
        },
      ],
      { session },
    );
    await Machine.insertMany(
      machines.map((m) => ({ ...m, plantId: plant._id, lineId: line._id })),
      { session },
    );
  });
  return Line.findOne({ plantId: plant._id, name: SEED_LINE.name });
}

/** Upsert one product of each type by SKU (discriminator models keep the type). */
async function seedProducts(plant) {
  const out = [];
  for (const { type, ...fields } of SEED_PRODUCTS) {
    const product = await PRODUCT_MODELS[type].findOneAndUpdate(
      { plantId: plant._id, sku: fields.sku },
      { $set: { ...fields, plantId: plant._id } },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
    out.push({ type, sku: product.sku, name: product.name });
  }
  return out;
}

/**
 * Packaging for the three products (module 11): what each finished unit uses. Upserted by SKU;
 * opening stock is written to the ledger only when the item is new. Detergent pouches start
 * low, so the reorder list has something on it.
 */
export const SEED_INVENTORY = [
  {
    sku: 'PET-500',
    name: 'PET bottle 500 ml',
    category: 'bottle',
    stock: 60000,
    reorderLevel: 15000,
    reorderQty: 40000,
    unitCostPaise: 350,
    supplier: 'Polypack Industries',
    uses: [['MJ-500', 1]],
  },
  {
    sku: 'CAP-28',
    name: 'Cap 28 mm',
    category: 'cap',
    stock: 70000,
    reorderLevel: 15000,
    reorderQty: 50000,
    unitCostPaise: 40,
    supplier: 'Polypack Industries',
    uses: [['MJ-500', 1]],
  },
  {
    sku: 'LBL-MJ',
    name: 'Label, Mango Juice',
    category: 'label',
    stock: 45000,
    reorderLevel: 10000,
    reorderQty: 30000,
    unitCostPaise: 25,
    supplier: 'PrintWorks',
    uses: [['MJ-500', 1]],
  },
  {
    sku: 'BOX-24',
    name: 'Carton, 24 bottles',
    category: 'box',
    stock: 2500,
    reorderLevel: 600,
    reorderQty: 2000,
    unitCostPaise: 1800,
    supplier: 'Corrugated Co',
    uses: [['MJ-500', 1 / 24]],
  },
  {
    sku: 'WRP-BB',
    name: 'Biscuit wrapper',
    category: 'film',
    stock: 30000,
    reorderLevel: 8000,
    reorderQty: 25000,
    unitCostPaise: 60,
    supplier: 'FlexiFilm',
    uses: [['BB-12', 1]],
  },
  {
    sku: 'BOX-BB',
    name: 'Box, 12-pack biscuits',
    category: 'box',
    stock: 25000,
    reorderLevel: 6000,
    reorderQty: 20000,
    unitCostPaise: 900,
    supplier: 'Corrugated Co',
    uses: [['BB-12', 1]],
  },
  {
    sku: 'PCH-1KG',
    name: 'Pouch 1 kg',
    category: 'pouch',
    stock: 4000,
    reorderLevel: 5000,
    reorderQty: 20000,
    unitCostPaise: 450,
    supplier: 'FlexiFilm',
    uses: [['DP-1000', 1]],
  },
];

async function seedInventory(plant, byUser) {
  const products = await Product.find({ plantId: plant._id }, { sku: 1 }).lean();
  const idOf = new Map(products.map((x) => [x.sku, x._id]));
  let created = 0;
  for (const { uses, stock, ...fields } of SEED_INVENTORY) {
    const usage = uses
      .filter(([sku]) => idOf.has(sku))
      .map(([sku, perUnit]) => ({ productId: idOf.get(sku), perUnit }));
    const before = await InventoryItem.findOne(
      { plantId: plant._id, sku: fields.sku },
      { _id: 1 },
    ).lean();
    const item = await InventoryItem.findOneAndUpdate(
      { plantId: plant._id, sku: fields.sku },
      { $set: { ...fields, usage, plantId: plant._id }, $setOnInsert: { stock, reserved: 0 } },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
    if (!before) {
      created += 1;
      await StockMovement.create({
        plantId: plant._id,
        itemId: item._id,
        type: 'receipt',
        quantity: stock,
        stockAfter: stock,
        reservedAfter: 0,
        note: 'Opening stock (seed)',
        by: byUser,
      });
    }
  }
  return { items: SEED_INVENTORY.length, created };
}

/** A few draft orders (module 10), only when the plant has none yet. */
async function seedOrders(plant, byUser) {
  if (await ProductionOrder.exists({ plantId: plant._id })) return 0;
  const products = await Product.find({ plantId: plant._id }).lean();
  const bySku = new Map(products.map((x) => [x.sku, x]));
  const year = new Date().getUTCFullYear();
  const day = 86_400_000;
  const plan = [
    ['MJ-500', 6000, 2, 'high'],
    ['BB-12', 4000, 3, 'normal'],
    ['MJ-500', 5000, 4, 'normal'],
    ['DP-1000', 3000, 5, 'normal'],
    ['BB-12', 3500, 6, 'low'],
  ];
  let n = 0;
  for (const [sku, quantity, inDays, priority] of plan) {
    const product = bySku.get(sku);
    if (!product) continue;
    n += 1;
    await ProductionOrder.create({
      plantId: plant._id,
      code: `PO-${year}-${String(n).padStart(4, '0')}`,
      productId: product._id,
      productName: product.name,
      productSku: product.sku,
      productType: product.type,
      quantity,
      dueDate: new Date(Date.now() + inDays * day),
      priority,
      createdBy: byUser,
    });
  }
  return n;
}

/** Days of shift production history the seed writes (SYNOPSIS 8.3: a month of history). */
export const SEED_HISTORY_DAYS = 30;

/** Small seeded PRNG (mulberry32): the same history on every machine and every reseed. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How rejects split by failed check, per product type (label position leads on juice). */
const REJECT_MIX = {
  liquid: [
    ['labelOffsetMm', 0.46],
    ['fillMl', 0.3],
    ['seal', 0.15],
    ['barcode', 0.09],
  ],
  solid: [
    ['weightG', 0.5],
    ['batchCode', 0.2],
    ['expiry', 0.15],
    ['barcode', 0.15],
  ],
  powder: [
    ['weightG', 0.45],
    ['seal', 0.3],
    ['print', 0.15],
    ['barcode', 0.1],
  ],
};

/**
 * A month of shift production logs for Line A (module 12), once per plant. Mostly juice with a
 * product switch every few days (changeover), minor stops every shift, random breakdowns and
 * one long filler breakdown, the night shift a little slower, and the last week improving.
 */
async function seedProductionHistory(plant, line, byUser) {
  if (await ProductionLog.exists({ plantId: plant._id })) return 0;
  const machines = await Machine.find({ lineId: line._id }, { speed: 1 }).lean();
  const ideal = idealRateOf(machines);
  const products = await Product.find({ plantId: plant._id }).lean();
  const bySku = new Map(products.map((x) => [x.sku, x]));
  const plan = ['MJ-500', 'MJ-500', 'MJ-500', 'MJ-500', 'BB-12', 'MJ-500', 'DP-1000'];
  const rand = prng(20261130);
  const between = (lo, hi) => lo + rand() * (hi - lo);
  const now = new Date();
  const today = localDay(now, plant.timezone);
  const docs = [];
  let previousSku = null;
  for (let ago = SEED_HISTORY_DAYS; ago >= 1; ago--) {
    const day = addDays(today, -ago);
    const sku = plan[Math.floor((SEED_HISTORY_DAYS - ago) / 4) % plan.length];
    const product = bySku.get(sku);
    for (const shift of plant.shifts) {
      const w = shiftWindow(day, shift, plant.timezone);
      if (w.end > now) continue;
      const downtime = [{ reason: 'minorStop', minutes: Math.round(between(8, 24)), note: '' }];
      if (sku !== previousSku && previousSku !== null) {
        downtime.push({
          reason: 'changeover',
          minutes: Math.round(between(25, 40)),
          note: `Changeover to ${product?.name ?? sku}`,
        });
      }
      previousSku = sku;
      if (ago === 9 && shift.name === 'B') {
        downtime.push({ reason: 'breakdown', minutes: 95, note: 'M02 Filler: nozzle jammed' });
      } else if (rand() < 0.14) {
        downtime.push({
          reason: 'breakdown',
          minutes: Math.round(between(18, 60)),
          note: rand() < 0.5 ? 'M03 Labeller: label jam' : 'M02 Filler: valve leak',
        });
      }
      if (rand() < 0.06) {
        downtime.push({
          reason: 'material',
          minutes: Math.round(between(10, 25)),
          note: 'Waiting for bottles',
        });
      }
      const downtimeMin = downtime.reduce((a, d) => a + d.minutes, 0);
      const runMin = Math.max(0, w.plannedMin - downtimeMin);
      const night = shift.name === 'C' ? 0.04 : 0;
      const better = ago <= 7 ? 0.025 : 0;
      const perf = Math.min(0.98, between(0.87, 0.93) - night + better);
      const totalCount = Math.round(ideal * runMin * perf);
      const quality = Math.min(0.997, between(0.978, 0.992) - night / 4 + better / 5);
      const goodCount = Math.round(totalCount * quality);
      const bad = totalCount - goodCount;
      const mix = REJECT_MIX[product?.type ?? 'liquid'];
      let left = bad;
      const rejects = mix
        .map(([reason, share], k) => {
          const count = k === mix.length - 1 ? left : Math.round(bad * share);
          left -= count;
          return { reason, count };
        })
        .filter((r) => r.count > 0);
      docs.push({
        plantId: plant._id,
        lineId: line._id,
        lineName: line.name,
        day,
        date: dayToDate(day),
        shift: shift.name,
        start: w.start,
        end: w.end,
        productId: product?._id ?? null,
        productName: product?.name ?? null,
        plannedMin: w.plannedMin,
        idealRatePerMin: ideal,
        downtime,
        totalCount,
        goodCount,
        rejects,
        source: 'seed',
        createdBy: byUser,
        updatedBy: byUser,
        notes: ago === 9 && shift.name === 'B' ? 'Filler down 95 min, nozzle replaced' : '',
      });
    }
  }
  // create() (not insertMany) so the derived OEE fields are computed on save.
  await ProductionLog.create(docs);
  return docs.length;
}

/** Create the baseline scenario of Line A once, from the line as it is now. */
async function seedScenario(plant, line, editorId) {
  const existing = await Scenario.findOne({
    plantId: plant._id,
    lineId: line._id,
    name: SEED_SCENARIO.name,
  });
  if (existing) return existing;
  const machines = await Machine.find({ lineId: line._id }).sort({ code: 1 }).lean();
  const product = await PRODUCT_MODELS.liquid
    .findOne({ plantId: plant._id, sku: SEED_SCENARIO.productSku })
    .lean();
  const lineDto = toLineDto(line.toObject(), machines, toMachineDto);
  const { config, error } = lineToScenarioConfig(lineDto, {
    batches: product
      ? [
          {
            productId: String(product._id),
            name: product.name,
            productType: 'liquid',
            quantity: SEED_SCENARIO.quantity,
          },
        ]
      : [],
  });
  if (error) throw new Error(`Cannot build the ${SEED_SCENARIO.name} scenario: ${error}`);
  return Scenario.create({
    plantId: plant._id,
    lineId: line._id,
    name: SEED_SCENARIO.name,
    description: SEED_SCENARIO.description,
    config,
    history: [
      {
        version: 1,
        at: new Date(),
        by: editorId,
        action: 'create',
        changes: [`Created from ${line.name} v${line.version}`],
      },
    ],
    createdBy: editorId,
    updatedBy: editorId,
  });
}

/**
 * Idempotent: upserts the demo plant and one active user per role, and resets their passwords
 * to `password`, creates Line A if missing, upserts the three demo products and creates the
 * Line A baseline scenario if missing.
 * Other data is left alone.
 * Also a few draft orders, the packaging stock and a month of shift production logs.
 */
export async function seedDatabase(config, { password = DEFAULT_SEED_PASSWORD } = {}) {
  passwordSchema.parse(password);
  const plant = await Plant.findOneAndUpdate(
    { code: SEED_PLANT.code },
    { $set: SEED_PLANT },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );
  const passwordHash = await hashPassword(config, password);
  const now = new Date();
  const users = [];
  for (const { role, email, name } of SEED_USERS) {
    const user = await User.findOneAndUpdate(
      { email },
      {
        $set: { name, role, plantId: plant._id, status: 'active', passwordHash },
        $setOnInsert: { passwordChangedAt: now, themePreference: 'system' },
      },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
    users.push({ role, roleLabel: ROLE_LABELS[role], email: user.email, name: user.name });
  }
  const manager = await User.findOne({ email: 'manager@factoryflow.local' }, { _id: 1 }).lean();
  const line = await seedLine(plant, manager?._id ?? null);
  const products = await seedProducts(plant);
  const scenario = await seedScenario(plant, line, manager?._id ?? null);
  const inventory = await seedInventory(plant, manager?._id ?? null);
  const orders = await seedOrders(plant, manager?._id ?? null);
  const productionLogs = await seedProductionHistory(plant, line, manager?._id ?? null);
  return {
    plant: { id: String(plant._id), name: plant.name, code: plant.code },
    users,
    password,
    line: { id: String(line._id), name: line.name, machines: SEED_LINE.machines.length },
    products,
    scenario: { id: String(scenario._id), name: scenario.name },
    inventory,
    orders,
    productionLogs,
  };
}

import mongoose from 'mongoose';
import {
  ROLES,
  ROLE_LABELS,
  addDays,
  checksFor,
  dayToDate,
  defaultMachine,
  idealRateOf,
  lineToScenarioConfig,
  localDay,
  passwordSchema,
  shiftWindow,
} from '@factoryflow/shared';
import { computeRun } from './jobs/sim-compute.js';
import { createPlantScope } from './lib/plant-scope.js';
import {
  Batch,
  InventoryItem,
  Line,
  Machine,
  PRODUCT_MODELS,
  Plant,
  Product,
  ProductionLog,
  ProductionOrder,
  QcInspection,
  Report,
  Scenario,
  SimulationRun,
  StockMovement,
  User,
  WorkOrder,
  jobKeyOf,
  toLineDto,
  toMachineDto,
} from './models/index.js';
import { writeAudit } from './services/audit.js';
import { reserveOrder } from './services/inventory.js';
import { moveWorkOrder, openBreakdownWorkOrder } from './services/maintenance.js';
import { settleNotifications } from './services/notify.js';
import { hashPassword } from './services/passwords.js';
import { nextOrderCode, scheduleOrder } from './services/planning.js';
import { recordInspection } from './services/qc.js';
import { generateReport } from './services/reports.js';
import { storeRunResult, withPackSizes } from './services/simulations.js';
import { SEED_LINES, SEED_LINE_BATCHES, SEED_LINE_PRODUCTS } from './seed-lines.js';

export { SEED_LINES } from './seed-lines.js';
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
    type: 'liquid',
    name: 'Mineral Water 1 L',
    sku: 'MW-1000',
    container: 'pet-bottle',
    material: 'PET plastic',
    pricePaise: 2000,
    description: 'Packaged drinking water in a 1 litre PET bottle.',
    shelfLifeDays: 365,
    fill: { volumeMl: 1000 },
    qcLimits: { fillMinMl: 990, fillMaxMl: 1015, labelOffsetMaxMm: 2, barcodeRequired: true },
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
    type: 'solid',
    name: 'Vitamin C Tablets 30s',
    sku: 'VT-30',
    container: 'box',
    material: 'Folding carton',
    pricePaise: 15000,
    description: 'Thirty chewable vitamin C tablets in a blister carton.',
    shelfLifeDays: 730,
    fill: { unitsPerPack: 30, targetWeightG: 60 },
    qcLimits: { weightMinG: 58, weightMaxG: 63, checkBatchCode: true, checkExpiry: true },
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
  {
    type: 'powder',
    name: 'Wheat Flour 1 kg',
    sku: 'WF-1000',
    container: 'pouch',
    material: 'Paper laminate',
    pricePaise: 6500,
    description: 'Whole wheat flour in a printed paper pouch.',
    shelfLifeDays: 180,
    fill: { netWeightG: 1000 },
    qcLimits: { weightMinG: 995, weightMaxG: 1015, sealCheck: true, printCheck: false },
  },
];

const oid = () => new mongoose.Types.ObjectId();

/** A request as the services expect it, acting as a seeded user. */
const actAs = (user, plant) => ({
  user: { id: String(user._id), role: user.role, plantId: String(plant._id), name: user.name },
  plantScope: createPlantScope({ role: user.role, plantId: plant._id }),
  id: 'seed',
  ip: null,
});

/** Layout of a line: machines in order, a buffer node after the machines that have one. */
function layoutOf(def, idOf) {
  const buffers = [];
  const order = [];
  for (const mdef of def.machines) {
    order.push({ id: String(idOf(mdef.code)), kind: 'machine' });
    const b = def.buffers.find((x) => x.after === mdef.code);
    if (b) {
      const id = oid().toString();
      buffers.push({ id, name: b.name, capacity: b.capacity });
      order.push({ id, kind: 'buffer' });
    }
  }
  const nodes = order.map((n, i) => ({ ...n, x: 40 + i * 170, y: 120 }));
  const edges = nodes
    .slice(1)
    .map((n, i) => ({ id: oid().toString(), from: nodes[i].id, to: n.id }));
  return { layout: { nodes, edges }, buffers };
}

const machineFieldsOf = (mdef) => ({
  ...defaultMachine(mdef.type, { code: mdef.code, name: mdef.name }),
  ...mdef,
});

async function createLine(plant, def, req) {
  const machines = def.machines.map((mdef) => ({ _id: oid(), ...machineFieldsOf(mdef) }));
  const idOf = (code) => machines.find((x) => x.code === code)._id;
  const { layout, buffers } = layoutOf(def, idOf);
  let line;
  await mongoose.connection.transaction(async (session) => {
    [line] = await Line.create(
      [
        {
          plantId: plant._id,
          name: def.name,
          description: def.description,
          layout,
          buffers,
          updatedBy: req.user.id,
        },
      ],
      { session },
    );
    await Machine.insertMany(
      machines.map((x) => ({ ...x, plantId: plant._id, lineId: line._id })),
      { session },
    );
    await writeAudit(
      req,
      {
        action: 'line.create',
        entityType: 'line',
        entityId: line._id,
        plantId: plant._id,
        summary: `Created ${def.name} with ${machines.length} machines (seed)`,
        after: { name: def.name, machines: machines.map((x) => `${x.code} ${x.name}`) },
      },
      { session },
    );
  });
  return line;
}

/**
 * Line A from before the three lines had five machines. Upgrade it in place: add the Capper,
 * set the machines to the Line A profile (rework at QC) and rebuild the layout with its
 * buffers. Existing line and machine ids stay, so old runs, logs and work orders still link.
 */
async function upgradeLine(line, def, req) {
  const machines = await Machine.find({ lineId: line._id }).lean();
  const byCode = new Map(machines.map((x) => [x.code, x]));
  if (def.machines.every((mdef) => byCode.has(mdef.code))) return false;
  const ids = new Map(machines.map((x) => [x.code, x._id]));
  const added = def.machines.filter((mdef) => !byCode.has(mdef.code));
  for (const mdef of added) ids.set(mdef.code, oid());
  const { layout, buffers } = layoutOf(def, (code) => ids.get(code));
  await mongoose.connection.transaction(async (session) => {
    for (const mdef of def.machines) {
      const fields = machineFieldsOf(mdef);
      if (byCode.has(mdef.code)) {
        const { code: _c, ...rest } = fields;
        await Machine.updateOne({ _id: ids.get(mdef.code) }, { $set: rest }, { session });
      } else {
        await Machine.create(
          [{ _id: ids.get(mdef.code), ...fields, plantId: line.plantId, lineId: line._id }],
          { session },
        );
      }
    }
    await Line.updateOne(
      { _id: line._id },
      {
        $set: { layout, buffers, description: def.description, updatedBy: req.user.id },
        $inc: { version: 1 },
      },
      { session },
    );
    await writeAudit(
      req,
      {
        action: 'line.update',
        entityType: 'line',
        entityId: line._id,
        plantId: line.plantId,
        summary: `Upgraded ${def.name}: added ${added.map((x) => `${x.code} ${x.name}`).join(', ')} (seed)`,
        before: { machines: machines.map((x) => `${x.code} ${x.name}`) },
        after: { machines: def.machines.map((x) => `${x.code} ${x.name}`) },
      },
      { session },
    );
  });
  return true;
}

/** The three lines: created when missing; an older Line A is upgraded in place. */
async function seedLines(plant, req) {
  const out = [];
  for (const def of SEED_LINES) {
    let line = await Line.findOne({ plantId: plant._id, name: def.name });
    let status = 'kept';
    if (!line) {
      line = await createLine(plant, def, req);
      status = 'created';
    } else if (await upgradeLine(line, def, req)) {
      status = 'upgraded';
    }
    out.push({ def, line: await Line.findById(line._id), status });
  }
  return out;
}

/** Upsert the six demo products by SKU (discriminator models keep the type), each on its line. */
async function seedProducts(plant, lines) {
  const out = [];
  for (const { type, ...fields } of SEED_PRODUCTS) {
    const own = lines.filter(({ def }) => SEED_LINE_PRODUCTS[def.key].includes(fields.sku));
    const lineIds = own.map(({ line }) => line._id);
    // Packed in the line's case size (A 12, B 24, C 6).
    const packSize = own[0]?.def.packSize ?? null;
    const product = await PRODUCT_MODELS[type].findOneAndUpdate(
      { plantId: plant._id, sku: fields.sku },
      {
        $set: { ...fields, packSize, plantId: plant._id },
        $addToSet: { lineIds: { $each: lineIds } },
      },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
    out.push({ type, sku: product.sku, name: product.name });
  }
  return out;
}

/**
 * Packaging per product (module 11, the BOM): what each finished unit uses. Upserted by SKU;
 * opening stock is written to the ledger only when the item is new. Pouches start low, so the
 * reorder list has something on it.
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
    sku: 'PET-1000',
    name: 'PET bottle 1 L',
    category: 'bottle',
    stock: 50000,
    reorderLevel: 12000,
    reorderQty: 40000,
    unitCostPaise: 520,
    supplier: 'Polypack Industries',
    uses: [['MW-1000', 1]],
  },
  {
    sku: 'CAP-28',
    name: 'Cap 28 mm',
    category: 'cap',
    stock: 140000,
    reorderLevel: 30000,
    reorderQty: 100000,
    unitCostPaise: 40,
    supplier: 'Polypack Industries',
    uses: [
      ['MJ-500', 1],
      ['MW-1000', 1],
    ],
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
    sku: 'LBL-MW',
    name: 'Label, Mineral Water',
    category: 'label',
    stock: 40000,
    reorderLevel: 10000,
    reorderQty: 30000,
    unitCostPaise: 20,
    supplier: 'PrintWorks',
    uses: [['MW-1000', 1]],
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
    uses: [],
  },
  {
    sku: 'CASE-12',
    name: 'Shipper case, 12 bottles',
    category: 'box',
    stock: 6000,
    reorderLevel: 1500,
    reorderQty: 5000,
    unitCostPaise: 1400,
    supplier: 'Corrugated Co',
    uses: [
      ['MJ-500', 1 / 12],
      ['MW-1000', 1 / 12],
    ],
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
    sku: 'BLS-VT',
    name: 'Blister carton, vitamin C',
    category: 'box',
    stock: 20000,
    reorderLevel: 5000,
    reorderQty: 15000,
    unitCostPaise: 700,
    supplier: 'PharmaPack',
    uses: [['VT-30', 1]],
  },
  {
    sku: 'CTN-24',
    name: 'Shipper carton, 24 packs',
    category: 'box',
    stock: 3000,
    reorderLevel: 800,
    reorderQty: 2500,
    unitCostPaise: 2200,
    supplier: 'Corrugated Co',
    uses: [
      ['BB-12', 1 / 24],
      ['VT-30', 1 / 24],
    ],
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
  {
    sku: 'PCH-WF',
    name: 'Paper pouch 1 kg, flour',
    category: 'pouch',
    stock: 12000,
    reorderLevel: 4000,
    reorderQty: 15000,
    unitCostPaise: 300,
    supplier: 'PaperPak',
    uses: [['WF-1000', 1]],
  },
  {
    sku: 'CASE-6',
    name: 'Shipper case, 6 pouches',
    category: 'box',
    stock: 3000,
    reorderLevel: 800,
    reorderQty: 2500,
    unitCostPaise: 1100,
    supplier: 'Corrugated Co',
    uses: [
      ['DP-1000', 1 / 6],
      ['WF-1000', 1 / 6],
    ],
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

async function lineDtoOf(line) {
  const machines = await Machine.find({ lineId: line._id }).lean();
  return toLineDto(line.toObject ? line.toObject() : line, machines, toMachineDto);
}

/**
 * The baseline scenario of each line, from the line as it is now. A Line A baseline from before
 * the Capper keeps its 5 machines; the 6-machine one is added beside it.
 */
async function seedScenarios(plant, lines, req, warnings = []) {
  const out = [];
  const products = await Product.find({ plantId: plant._id }).lean();
  const bySku = new Map(products.map((x) => [x.sku, x]));
  for (const { def, line } of lines) {
    const dto = await lineDtoOf(line);
    let name = `${def.name} baseline`;
    const existing = await Scenario.findOne({ plantId: plant._id, lineId: line._id, name }).lean();
    if (existing && existing.config.stations.length === dto.machines.length) {
      out.push({ def, line, scenario: existing });
      continue;
    }
    if (existing) name = `${def.name} baseline (${dto.machines.length} machines)`;
    const again = await Scenario.findOne({ plantId: plant._id, lineId: line._id, name }).lean();
    if (again) {
      out.push({ def, line, scenario: again });
      continue;
    }
    const batches = SEED_LINE_BATCHES[def.key]
      .map(([sku, quantity]) => [bySku.get(sku), quantity])
      .filter(([product]) => product)
      .map(([product, quantity]) => ({
        productId: String(product._id),
        name: product.name,
        productType: product.type,
        quantity,
      }));
    const { config, error } = lineToScenarioConfig(dto, { batches });
    if (error) {
      // The line was edited (Line Designer) into a shape that cannot be simulated yet, e.g. a
      // machine not connected. Keep its earlier baseline if there is one; never fail the seed.
      warnings.push(
        `${line.name}: no new baseline (${error}).` +
          (existing ? ` Kept "${existing.name}".` : ' Its baseline run is skipped.'),
      );
      if (existing) out.push({ def, line, scenario: existing });
      continue;
    }
    const scenario = await Scenario.create({
      plantId: plant._id,
      lineId: line._id,
      name,
      description: `${def.name} as designed, with its usual products. Demo data from npm run seed.`,
      config,
      history: [
        {
          version: 1,
          at: new Date(),
          by: req.user.id,
          action: 'create',
          changes: [`Created from ${line.name} v${line.version}`],
        },
      ],
      createdBy: req.user.id,
      updatedBy: req.user.id,
    });
    await writeAudit(req, {
      action: 'scenario.create',
      entityType: 'scenario',
      entityId: scenario._id,
      plantId: plant._id,
      summary: `Created scenario ${name} (seed)`,
      after: { name, lineId: String(line._id) },
    });
    out.push({ def, line, scenario: scenario.toObject() });
  }
  return out;
}

/** One finished baseline run per baseline scenario, simulated here (fixed seed). */
async function seedRuns(plant, scenarios, req) {
  let created = 0;
  for (const [i, { scenario }] of scenarios.entries()) {
    const idempotencyKey = `seed-baseline-${scenario._id}`;
    if (await SimulationRun.exists({ plantId: plant._id, idempotencyKey })) continue;
    const _id = oid();
    const run = {
      _id,
      plantId: plant._id,
      lineId: scenario.lineId,
      scenarioId: scenario._id,
      scenarioName: scenario.name,
      scenarioVersion: scenario.version ?? 1,
      config: scenario.config,
      seed: 101 + i,
      replications: 5,
      shiftMinutes: 480,
      status: 'running',
      progress: { completed: 0, total: 5 },
      attempt: 1,
      jobKey: jobKeyOf(_id, 1),
      idempotencyKey,
      createdBy: req.user.id,
      queuedAt: new Date(),
      startedAt: new Date(),
    };
    await SimulationRun.create(run);
    const started = Date.now();
    const result = computeRun({ ...run, config: await withPackSizes(run.config) });
    await storeRunResult(run, result, { startedAt: started });
    created += 1;
  }
  return created;
}

/** Orders per line: two scheduled (the first with its packaging reserved), one draft. */
const ORDER_PLAN = {
  A: [
    ['MJ-500', 6000, 2, 'high', 'reserve'],
    ['MW-1000', 8000, 4, 'normal', 'schedule'],
    ['MJ-500', 5000, 6, 'low', 'draft'],
  ],
  B: [
    ['BB-12', 4000, 3, 'normal', 'reserve'],
    ['VT-30', 3000, 5, 'normal', 'schedule'],
    ['BB-12', 3500, 7, 'low', 'draft'],
  ],
  C: [
    ['DP-1000', 3000, 3, 'high', 'reserve'],
    ['WF-1000', 2500, 5, 'normal', 'schedule'],
    ['DP-1000', 2000, 8, 'low', 'draft'],
  ],
};

async function seedOrders(plant, lines, req) {
  let created = 0;
  const products = await Product.find({ plantId: plant._id }).lean();
  const bySku = new Map(products.map((x) => [x.sku, x]));
  for (const { def, line } of lines) {
    const marker = `Demo order for ${def.name} (seed)`;
    if (await ProductionOrder.exists({ plantId: plant._id, notes: marker })) continue;
    for (const [sku, quantity, inDays, priority, step] of ORDER_PLAN[def.key]) {
      const product = bySku.get(sku);
      if (!product) continue;
      const order = await ProductionOrder.create({
        plantId: plant._id,
        code: await nextOrderCode(plant._id),
        productId: product._id,
        productName: product.name,
        productSku: product.sku,
        productType: product.type,
        quantity,
        dueDate: new Date(Date.now() + inDays * 86_400_000),
        priority,
        notes: marker,
        createdBy: req.user.id,
      });
      created += 1;
      if (step === 'draft') continue;
      await scheduleOrder(req, order._id, line._id);
      if (step === 'reserve') {
        await reserveOrder(req, order._id).catch(() => {}); // short of stock: stays unreserved
      }
    }
  }
  return created;
}

/** Valid or failing values for a product's QC checks. */
function valuesFor(product, fail) {
  const limits = product.qcLimits ?? {};
  const values = {};
  for (const c of checksFor(product)) {
    if (c.kind === 'flag') {
      values[c.key] = true;
      continue;
    }
    const min = c.min ? limits[c.min] : 0;
    const max = c.max ? limits[c.max] : min * 2;
    values[c.key] = fail ? (c.min ? min - 2 : max + 1.5) : Number(((min + max) / 2).toFixed(1));
  }
  // A failing unit fails on its first measured check (label position on bottles).
  if (fail && product.type === 'liquid') {
    values.fillMl = Number(((limits.fillMinMl + limits.fillMaxMl) / 2).toFixed(1));
    values.labelOffsetMm = limits.labelOffsetMaxMm + 1.5;
  }
  return values;
}

/** Reject share of each line's first batch at QC (Line A rejects enough to go on hold). */
const QC_FAILS = { A: 0.16, B: 0.01, C: 0.015 };

async function seedQc(plant, lines, qcUser) {
  const req = actAs(qcUser, plant);
  let created = 0;
  for (const [n, { def, line }] of lines.entries()) {
    if (await QcInspection.exists({ lineId: line._id })) continue;
    const batch = await Batch.findOne({ lineId: line._id, status: 'planned' })
      .sort({ sequence: 1 })
      .lean();
    if (!batch) continue;
    const product = await Product.findById(batch.productId).lean();
    const rand = prng(7700 + n);
    const now = Date.now();
    for (let i = 1; i <= 30; i++) {
      const fail = rand() < QC_FAILS[def.key];
      const unitId = `U-${String(i).padStart(4, '0')}`;
      const at = new Date(now - (40 - i) * 60_000);
      await recordInspection(req, {
        clientId: uuidOf(n * 1000 + i * 2),
        batchId: String(batch._id),
        unitId,
        values: valuesFor(product, fail),
        inspectedAt: at,
        notes: '',
      });
      created += 1;
      // A reworked unit comes back and passes.
      if (fail) {
        await recordInspection(req, {
          clientId: uuidOf(n * 1000 + i * 2 + 1),
          batchId: String(batch._id),
          unitId,
          values: valuesFor(product, false),
          inspectedAt: new Date(at.getTime() + 5 * 60_000),
          notes: 'Re-inspected after rework',
        });
        created += 1;
      }
    }
  }
  return created;
}

const uuidOf = (n) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** Per line: the typical breakdown as a work order (Line A and B fixed, Line C being fixed). */
const BREAKDOWNS = {
  A: ['M03', 'Label roll jammed, labels skewing', 35, 'Cleared the jam, replaced the label roll'],
  B: [
    'M03',
    'Oven burner tripped, temperature dropping',
    55,
    'Replaced the burner thermocouple; oven back to temperature',
  ],
  C: ['M03', 'Auger screw slipping, pouches underweight', 25, null],
};

async function seedMaintenance(plant, lines, managerReq, tech) {
  let created = 0;
  for (const { def, line } of lines) {
    if (await WorkOrder.exists({ lineId: line._id, kind: 'breakdown' })) continue;
    const [code, reason, minutesAgo, resolution] = BREAKDOWNS[def.key];
    const since = new Date(Date.now() - minutesAgo * 60_000);
    const machine = await Machine.findOneAndUpdate(
      { lineId: line._id, code },
      { $set: { 'state.status': 'down', 'state.since': since, 'state.reason': reason } },
      { returnDocument: 'after' },
    ).lean();
    if (!machine) continue;
    await openBreakdownWorkOrder(machine);
    const wo = await WorkOrder.findOneAndUpdate(
      { machineId: machine._id, kind: 'breakdown', openKey: String(machine._id) },
      { $set: { 'source.at': since } },
      { returnDocument: 'after' },
    ).lean();
    if (!wo) continue;
    created += 1;
    let version = wo.version;
    const move = async (status, extra = {}) => {
      const r = await moveWorkOrder(managerReq, wo._id, { version, status, ...extra });
      version = r.version ?? version + 1;
    };
    await move('assigned', { assigneeId: String(tech._id) });
    await move('in_progress');
    if (resolution) await move('done', { resolution });
  }
  return created;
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
 * Each line's usual losses: Line A loses quality to rework at QC, Line B loses time to Oven
 * breakdowns, Line C to Auger Filler changeovers between powder products.
 */
const HISTORY_PROFILE = {
  A: {
    seed: 20261130,
    breakdownP: 0.1,
    breakdown: [15, 45],
    breakdownNote: 'M03 Labeller: label jam',
    changeoversPerShift: 0,
    quality: [0.955, 0.975],
    switchEveryDays: 5,
  },
  B: {
    seed: 20261201,
    breakdownP: 0.5,
    breakdown: [25, 70],
    breakdownNote: 'M03 Oven: burner trip',
    changeoversPerShift: 0,
    quality: [0.985, 0.995],
    switchEveryDays: 6,
  },
  C: {
    seed: 20261202,
    breakdownP: 0.08,
    breakdown: [15, 35],
    breakdownNote: 'M03 Auger Filler: screw slip',
    changeoversPerShift: 2,
    quality: [0.978, 0.99],
    switchEveryDays: 1,
  },
};

/** A month of shift production logs for each line (module 12), once per line. */
async function seedProductionHistory(plant, lines, byUser) {
  const products = await Product.find({ plantId: plant._id }).lean();
  const bySku = new Map(products.map((x) => [x.sku, x]));
  const now = new Date();
  const today = localDay(now, plant.timezone);
  let total = 0;
  for (const { def, line } of lines) {
    if (await ProductionLog.exists({ lineId: line._id })) continue;
    const p = HISTORY_PROFILE[def.key];
    const machines = await Machine.find({ lineId: line._id }, { speed: 1 }).lean();
    const ideal = idealRateOf(machines);
    const skus = SEED_LINE_PRODUCTS[def.key];
    const rand = prng(p.seed);
    const between = (lo, hi) => lo + rand() * (hi - lo);
    const docs = [];
    let previousSku = null;
    for (let ago = SEED_HISTORY_DAYS; ago >= 1; ago--) {
      const day = addDays(today, -ago);
      const sku = skus[Math.floor((SEED_HISTORY_DAYS - ago) / p.switchEveryDays) % skus.length];
      const product = bySku.get(sku);
      for (const shift of plant.shifts) {
        const w = shiftWindow(day, shift, plant.timezone);
        if (w.end > now) continue;
        const downtime = [{ reason: 'minorStop', minutes: Math.round(between(8, 24)), note: '' }];
        for (let k = 0; k < p.changeoversPerShift; k++) {
          downtime.push({
            reason: 'changeover',
            minutes: Math.round(between(30, 45)),
            note: 'M03 Auger Filler: product change',
          });
        }
        if (sku !== previousSku && previousSku !== null) {
          downtime.push({
            reason: 'changeover',
            minutes: Math.round(between(25, 40)),
            note: `Changeover to ${product?.name ?? sku}`,
          });
        }
        previousSku = sku;
        if (rand() < p.breakdownP) {
          downtime.push({
            reason: 'breakdown',
            minutes: Math.round(between(...p.breakdown)),
            note: p.breakdownNote,
          });
        }
        if (rand() < 0.06) {
          downtime.push({ reason: 'material', minutes: Math.round(between(10, 25)), note: '' });
        }
        const downtimeMin = downtime.reduce((a, d) => a + d.minutes, 0);
        const runMin = Math.max(0, w.plannedMin - downtimeMin);
        const night = shift.name === 'C' ? 0.04 : 0;
        const better = ago <= 7 ? 0.025 : 0;
        const perf = Math.min(0.98, between(0.87, 0.93) - night + better);
        const totalCount = Math.round(ideal * runMin * perf);
        const quality = Math.min(0.997, between(...p.quality) - night / 4 + better / 5);
        const goodCount = Math.round(totalCount * quality);
        const bad = totalCount - goodCount;
        const mix = REJECT_MIX[product?.type ?? def.productType];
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
          notes: '',
        });
      }
    }
    // create() (not insertMany) so the derived OEE fields are computed on save.
    await ProductionLog.create(docs);
    total += docs.length;
  }
  return total;
}

/** Last week's OEE report (PDF) per line, once. */
async function seedReports(plant, lines, manager) {
  const scope = createPlantScope({ role: ROLES.PLANT_MANAGER, plantId: plant._id });
  const today = localDay(new Date(), plant.timezone);
  let created = 0;
  for (const { line } of lines) {
    if (await Report.exists({ lineId: line._id })) continue;
    await generateReport(
      scope,
      {
        type: 'oee',
        format: 'pdf',
        from: addDays(today, -7),
        to: addDays(today, -1),
        lineId: String(line._id),
      },
      { actorId: manager._id },
    );
    created += 1;
  }
  return created;
}

/**
 * Idempotent and deterministic: upserts the demo plant and one active user per role (resetting
 * their passwords), the three lines (an older Line A is upgraded in place), six products and
 * their packaging, then per line, once each: a baseline scenario and finished run, orders and
 * batches, QC inspections, a breakdown work order, a month of shift production logs and an OEE
 * report. Notifications and audit entries come from the services doing that work.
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
  const userOf = (email) => User.findOne({ email }).lean();
  const manager = await userOf('manager@factoryflow.local');
  const qcUser = await userOf('qc@factoryflow.local');
  const tech = await userOf('maintenance@factoryflow.local');
  const req = actAs(manager, plant);

  const lines = await seedLines(plant, req);
  const products = await seedProducts(plant, lines);
  const inventory = await seedInventory(plant, manager._id);
  const warnings = [];
  const scenarios = await seedScenarios(plant, lines, req, warnings);
  const runs = await seedRuns(plant, scenarios, req);
  const orders = await seedOrders(plant, lines, req);
  const inspections = await seedQc(plant, lines, qcUser);
  const workOrders = await seedMaintenance(plant, lines, req, tech);
  const productionLogs = await seedProductionHistory(plant, lines, manager._id);
  const reports = await seedReports(plant, lines, manager);
  await settleNotifications();
  return {
    plant: { id: String(plant._id), name: plant.name, code: plant.code },
    users,
    password,
    lines: lines.map(({ def, line, status }) => ({
      id: String(line._id),
      name: line.name,
      machines: def.machines.length,
      status,
    })),
    products,
    scenarios: scenarios.map(({ scenario }) => ({ id: String(scenario._id), name: scenario.name })),
    runs,
    inventory,
    orders,
    inspections,
    workOrders,
    productionLogs,
    reports,
    warnings,
  };
}

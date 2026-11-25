import mongoose from 'mongoose';
import {
  ROLES,
  ROLE_LABELS,
  defaultMachine,
  lineToScenarioConfig,
  passwordSchema,
} from '@factoryflow/shared';
import {
  Line,
  Machine,
  PRODUCT_MODELS,
  Plant,
  Scenario,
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
 * TODO(Phase 10+): production orders and a month of history (SYNOPSIS 8.3).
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
  return {
    plant: { id: String(plant._id), name: plant.name, code: plant.code },
    users,
    password,
    line: { id: String(line._id), name: line.name, machines: SEED_LINE.machines.length },
    products,
    scenario: { id: String(scenario._id), name: scenario.name },
  };
}

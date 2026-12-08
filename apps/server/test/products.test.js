import mongoose from 'mongoose';
import request from 'supertest';
import { listResponseSchema, packSizeOf, productSchema } from '@factoryflow/shared';
import { AuditLog, PRODUCT_MODELS, Product } from '../src/models/index.js';
import { IMAGE_BUCKET } from '../src/routes/products.js';
import {
  bearer,
  buildTestContext,
  connectTestDb,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
} from './helpers.js';

const { app } = buildTestContext();

let plantA;
let plantB;
const tokens = {};

beforeAll(async () => {
  await connectTestDb();
  plantA = await createPlant();
  plantB = await createPlant();
  for (const [key, role, plant] of [
    ['admin', 'admin', plantA],
    ['managerA', 'plantManager', plantA],
    ['qcA', 'qcInspector', plantA],
    ['managerB', 'plantManager', plantB],
  ]) {
    const user = await createUser({ role, plant });
    tokens[key] = (await login(app, user)).token;
  }
});
afterAll(disconnectTestDb);

const as = (who) => {
  const t = bearer(tokens[who]);
  return {
    get: (url) => request(app).get(url).set(t),
    post: (url, body) => request(app).post(url).set(t).send(body),
    put: (url, body) => request(app).put(url).set(t).send(body),
    delete: (url) => request(app).delete(url).set(t),
    image: (url, type, bytes) => request(app).put(url).set(t).set('Content-Type', type).send(bytes),
  };
};

let skuSeq = 0;
const sku = (p) => `${p}-${++skuSeq}`;

const liquid = () => ({
  type: 'liquid',
  name: 'Mango Juice',
  sku: sku('MJ'),
  container: 'pet-bottle',
  material: 'PET plastic',
  pricePaise: 4500,
  fill: { volumeMl: 500 },
  qcLimits: { fillMinMl: 495, fillMaxMl: 510, labelOffsetMaxMm: 2, barcodeRequired: true },
});
const solid = () => ({
  type: 'solid',
  name: 'Butter Biscuits',
  sku: sku('BB'),
  container: 'box',
  material: 'Carton',
  pricePaise: 3000,
  fill: { unitsPerPack: 12, targetWeightG: 200 },
  qcLimits: { weightMinG: 196, weightMaxG: 206, checkBatchCode: true, checkExpiry: true },
});
const powder = () => ({
  type: 'powder',
  name: 'Detergent',
  sku: sku('DP'),
  container: 'hdpe-jar',
  material: 'HDPE',
  pricePaise: 12050,
  fill: { netWeightG: 1000 },
  qcLimits: { weightMinG: 995, weightMaxG: 1015, sealCheck: true, printCheck: false },
});

// Tiny files whose first bytes are real image signatures.
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);

const gridFsCount = () =>
  mongoose.connection.db.collection(`${IMAGE_BUCKET}.files`).countDocuments();

describe('discriminator models', () => {
  test('each type validates its own container, fill and QC fields', async () => {
    const base = { plantId: plantA._id };
    await expect(
      PRODUCT_MODELS.liquid.create({ ...base, ...liquid(), container: 'box' }),
    ).rejects.toThrow(/container/);
    await expect(
      PRODUCT_MODELS.solid.create({ ...base, ...solid(), fill: { unitsPerPack: 12 } }),
    ).rejects.toThrow(/targetWeightG/);
    await expect(
      PRODUCT_MODELS.powder.create({ ...base, ...powder(), fill: { netWeightG: 2000 } }),
    ).rejects.toThrow(/QC limits/);
    await expect(
      PRODUCT_MODELS.liquid.create({ ...base, ...liquid(), pricePaise: 45.5 }),
    ).rejects.toThrow(/paise/);
  });

  test('one collection, typed documents, fields of other types are dropped', async () => {
    const doc = await PRODUCT_MODELS.solid.create({
      plantId: plantA._id,
      ...solid(),
      fill: { unitsPerPack: 6, targetWeightG: 200, volumeMl: 500 },
    });
    expect(doc.fill.method).toBe('count');
    const raw = await mongoose.connection.db.collection('products').findOne({ _id: doc._id });
    expect(raw.type).toBe('solid');
    expect(raw.fill.volumeMl).toBeUndefined();
    const found = await Product.findById(doc._id);
    expect(found).toBeInstanceOf(PRODUCT_MODELS.solid);
  });
});

describe('products API', () => {
  test('creates one product of each type with its fill method', async () => {
    for (const body of [liquid(), solid(), powder()]) {
      const res = await as('managerA').post('/api/v1/products', body);
      expect(res.status).toBe(201);
      const p = productSchema.parse(res.body.product);
      expect(p).toMatchObject({ type: body.type, pricePaise: body.pricePaise, image: null });
      expect(p.fill.method).toBe({ liquid: 'volume', solid: 'count', powder: 'weight' }[body.type]);
      expect(p.plantId).toBe(String(plantA._id));
      expect(await AuditLog.countDocuments({ action: 'product.create', entityId: p.id })).toBe(1);
    }
  });

  test('pack size: set per product, else the type default (liquid 12, solid 24, powder 6)', async () => {
    const own = await as('managerA').post('/api/v1/products', { ...liquid(), packSize: 20 });
    expect(own.status).toBe(201);
    expect(own.body.product.packSize).toBe(20);
    const plain = await as('managerA').post('/api/v1/products', solid());
    expect(plain.body.product.packSize).toBeNull(); // stored as "use the default"
    expect(packSizeOf(plain.body.product)).toBe(24);
    expect(packSizeOf({ type: 'powder' })).toBe(6);
    for (const bad of [0, 1001, 2.5]) {
      const res = await as('managerA').post('/api/v1/products', { ...powder(), packSize: bad });
      expect(res.status).toBe(400);
    }
  });

  test('rejects fields that do not belong to the type', async () => {
    const wrongContainer = await as('managerA').post('/api/v1/products', {
      ...solid(),
      container: 'pouch',
    });
    expect(wrongContainer.status).toBe(400);
    expect(wrongContainer.body.error.details[0].path).toEqual(['container']);

    const wrongFill = await as('managerA').post('/api/v1/products', {
      ...liquid(),
      fill: { netWeightG: 5 },
    });
    expect(wrongFill.status).toBe(400);

    const outside = await as('managerA').post('/api/v1/products', {
      ...powder(),
      qcLimits: { ...powder().qcLimits, weightMaxG: 999 },
    });
    expect(outside.status).toBe(400);
    expect(outside.body.error.details[0].path).toEqual(['qcLimits', 'weightMaxG']);

    const rupees = await as('managerA').post('/api/v1/products', { ...liquid(), pricePaise: 45.5 });
    expect(rupees.status).toBe(400);
  });

  test('SKU is unique per plant, not across plants', async () => {
    const body = liquid();
    expect((await as('managerA').post('/api/v1/products', body)).status).toBe(201);
    expect((await as('managerA').post('/api/v1/products', body)).status).toBe(409);
    expect((await as('managerB').post('/api/v1/products', body)).status).toBe(201);
  });

  test('PUT replaces fields with an audit diff; the type cannot change', async () => {
    const { product } = (await as('managerA').post('/api/v1/products', liquid())).body;
    const { id: _id, plantId: _p, image: _i, createdAt: _c, updatedAt: _u, ...fields } = product;
    const { method: _m, ...fill } = fields.fill;
    const res = await as('managerA').put(`/api/v1/products/${product.id}`, {
      ...fields,
      fill,
      pricePaise: 4999,
      container: 'glass-bottle',
    });
    expect(res.status).toBe(200);
    expect(res.body.product).toMatchObject({ pricePaise: 4999, container: 'glass-bottle' });
    const audit = await AuditLog.findOne({ action: 'product.update', entityId: product.id }).lean();
    expect(audit.before).toEqual({ pricePaise: 4500, container: 'pet-bottle' });
    expect(audit.after).toEqual({ pricePaise: 4999, container: 'glass-bottle' });

    const retype = await as('managerA').put(`/api/v1/products/${product.id}`, solid());
    expect(retype.status).toBe(400);
    expect(retype.body.error.message).toMatch(/cannot change type/);
  });

  test('list filters by type and searches, sorted and paginated', async () => {
    const res = await as('managerA').get('/api/v1/products?type=powder&sort=-pricePaise');
    expect(res.status).toBe(200);
    const page = listResponseSchema(productSchema).parse(res.body);
    expect(page.data.length).toBeGreaterThan(0);
    expect(page.data.every((p) => p.type === 'powder')).toBe(true);

    const search = await as('managerA').get('/api/v1/products?q=biscuit');
    expect(search.body.data.every((p) => /biscuit/i.test(p.name))).toBe(true);

    const first = await as('managerA').get('/api/v1/products?limit=2');
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await as('managerA').get(
      `/api/v1/products?limit=2&cursor=${first.body.nextCursor}`,
    );
    expect(second.status).toBe(200);
    expect(second.body.data[0].id).not.toBe(first.body.data[0].id);
  });

  test('a QC inspector can read products but not edit them', async () => {
    expect((await as('qcA').get('/api/v1/products')).status).toBe(200);
    expect((await as('qcA').post('/api/v1/products', liquid())).status).toBe(403);
  });

  test('delete removes the product, its image and writes audit', async () => {
    const { product } = (await as('managerA').post('/api/v1/products', powder())).body;
    await as('managerA').image(`/api/v1/products/${product.id}/image`, 'image/png', PNG);
    const files = await gridFsCount();
    expect((await as('managerA').delete(`/api/v1/products/${product.id}`)).status).toBe(204);
    expect(await Product.exists({ _id: product.id })).toBeNull();
    expect(await gridFsCount()).toBe(files - 1);
    expect(await AuditLog.countDocuments({ action: 'product.delete', entityId: product.id })).toBe(
      1,
    );
  });
});

describe('product image (GridFS)', () => {
  test('upload, download, cache validation, replace and remove', async () => {
    const { product } = (await as('managerA').post('/api/v1/products', liquid())).body;
    const url = `/api/v1/products/${product.id}/image`;
    expect((await as('managerA').get(url)).status).toBe(404);

    const up = await as('managerA').image(url, 'image/png', PNG);
    expect(up.status).toBe(200);
    expect(up.body.product.image).toMatchObject({ contentType: 'image/png', size: PNG.length });

    const down = await as('qcA')
      .get(url)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(down.status).toBe(200);
    expect(down.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(down.body, PNG)).toBe(0);
    const etag = down.headers.etag;
    const cached = await request(app).get(url).set(bearer(tokens.qcA)).set('If-None-Match', etag);
    expect(cached.status).toBe(304);

    const before = await gridFsCount();
    const replaced = await as('managerA').image(url, 'image/jpeg', JPEG);
    expect(replaced.status).toBe(200);
    expect(replaced.body.product.image.id).not.toBe(up.body.product.image.id);
    expect(await gridFsCount()).toBe(before); // the old file is gone

    const removed = await as('managerA').delete(url);
    expect(removed.body.product.image).toBeNull();
    expect(await gridFsCount()).toBe(before - 1);
    expect(
      await AuditLog.countDocuments({
        entityId: product.id,
        action: { $in: ['product.imageUpload', 'product.imageDelete'] },
      }),
    ).toBe(3);
  });

  test('refuses other types, lying content types and oversized files', async () => {
    const { product } = (await as('managerA').post('/api/v1/products', solid())).body;
    const url = `/api/v1/products/${product.id}/image`;
    const svg = await as('managerA').image(url, 'image/svg+xml', Buffer.from('<svg/>'));
    expect(svg.status).toBe(415);
    const lying = await as('managerA').image(url, 'image/png', JPEG);
    expect(lying.status).toBe(400);
    const huge = await as('managerA').image(
      url,
      'image/png',
      Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]),
    );
    expect(huge.status).toBe(413);
    expect((await as('qcA').image(url, 'image/png', PNG)).status).toBe(403);
  });
});

describe('plant scoping', () => {
  test('plant B cannot see or touch plant A’s products or images', async () => {
    const { product } = (await as('managerA').post('/api/v1/products', liquid())).body;
    await as('managerA').image(`/api/v1/products/${product.id}/image`, 'image/png', PNG);
    const b = as('managerB');
    const list = await b.get('/api/v1/products?limit=100');
    expect(list.body.data.every((p) => p.plantId === String(plantB._id))).toBe(true);
    expect((await b.get(`/api/v1/products?plantId=${plantA._id}`)).status).toBe(403);
    expect((await b.get(`/api/v1/products/${product.id}`)).status).toBe(404);
    expect((await b.put(`/api/v1/products/${product.id}`, liquid())).status).toBe(404);
    expect((await b.delete(`/api/v1/products/${product.id}`)).status).toBe(404);
    expect((await b.get(`/api/v1/products/${product.id}/image`)).status).toBe(404);
    expect((await b.image(`/api/v1/products/${product.id}/image`, 'image/png', PNG)).status).toBe(
      404,
    );
    expect((await b.delete(`/api/v1/products/${product.id}/image`)).status).toBe(404);
    expect(
      (await as('managerA').get(`/api/v1/products/${product.id}`)).body.product.image,
    ).not.toBeNull();
  });

  test('admins see all plants and can create in another', async () => {
    const res = await as('admin').post('/api/v1/products', {
      ...powder(),
      plantId: String(plantB._id),
    });
    expect(res.status).toBe(201);
    expect(res.body.product.plantId).toBe(String(plantB._id));
    const all = await as('admin').get('/api/v1/products?limit=100');
    expect(new Set(all.body.data.map((p) => p.plantId)).size).toBe(2);
    expect(
      (await as('managerA').post('/api/v1/products', { ...powder(), plantId: String(plantB._id) }))
        .status,
    ).toBe(403);
  });
});

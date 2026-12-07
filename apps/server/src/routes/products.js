import express, { Router } from 'express';
import mongoose from 'mongoose';
import {
  ERROR_CODES,
  PERMISSIONS,
  PRODUCT_IMAGE_MAX_BYTES,
  PRODUCT_IMAGE_TYPES,
  createProductSchema,
  idParamsSchema,
  productListQuerySchema,
  updateProductSchema,
} from '@factoryflow/shared';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { deleteFile, openFile, putFile, sniffImageType } from '../lib/gridfs.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  Line,
  PRODUCT_MODELS,
  Product,
  ProductionOrder,
  productFields,
  toProductDto,
} from '../models/index.js';
import { diff, writeAudit } from '../services/audit.js';

export const PRODUCTS_MOUNT = '/products';
export const IMAGE_BUCKET = 'productImages';

/**
 * Product profiles (module 14). Everyone can read; editing uses the "design lines and machine
 * configuration" permission (admin, plant manager), as products are line configuration.
 */
export function createProductsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canEdit = requireRole(PERMISSIONS.DESIGN_LINES);

  const findOwn = async (req, { lean = false } = {}) => {
    const query = Product.scoped(req.plantScope).findById(req.valid.params.id);
    const product = await (lean ? query.lean() : query);
    if (!product) throw notFound('Product not found');
    return product;
  };

  const audited = (req, product, action, summary, change, session) =>
    writeAudit(
      req,
      {
        action,
        entityType: 'product',
        entityId: product._id,
        plantId: product.plantId,
        summary: `${req.user.email} ${summary} ${product.sku}`,
        ...change,
      },
      { session },
    );

  /** Every line id must be a line of the product's plant. */
  async function checkLines(req, lineIds, plantId) {
    if (!lineIds?.length) return;
    const found = await Line.countDocuments({ _id: { $in: lineIds }, plantId });
    if (found !== new Set(lineIds.map(String)).size) {
      throw badRequest('Unknown line', [
        { path: ['lineIds'], message: 'Choose lines of this plant' },
      ]);
    }
  }

  router.get('/', canView, validate({ query: productListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q, type, container, lineId, plantId } = req.valid.query;
    const filter = {
      ...(type && { type }),
      ...(lineId && { lineIds: lineId }),
      ...(container && { container }),
      ...(q && { $or: [{ name: containsRegex(q) }, { sku: containsRegex(q) }] }),
    };
    res.json(
      await paginate(Product.scoped(req.plantScope, { plantId }), {
        filter,
        sort,
        limit,
        cursor,
        map: toProductDto,
      }),
    );
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    res.json({ product: toProductDto(await findOwn(req, { lean: true })) });
  });

  router.post('/', canEdit, validate({ body: createProductSchema }), async (req, res) => {
    const { plantId, ...fields } = req.valid.body;
    await checkLines(req, fields.lineIds, req.plantScope.assign(plantId));
    let product;
    await mongoose.connection.transaction(async (session) => {
      [product] = await PRODUCT_MODELS[fields.type].create(
        [{ ...fields, plantId: req.plantScope.assign(plantId) }],
        { session },
      );
      await audited(
        req,
        product,
        'product.create',
        'created product',
        { after: productFields(product) },
        session,
      );
    });
    res.status(201).json({ product: toProductDto(product) });
  });

  // Replaces the editable fields. The type is fixed: a different type is a different product.
  router.put(
    '/:id',
    canEdit,
    validate({ params: idParamsSchema, body: updateProductSchema }),
    async (req, res) => {
      const product = await findOwn(req);
      const next = req.valid.body;
      if (next.type !== product.type) {
        throw badRequest('A product cannot change type; create a new product instead', [
          { path: ['type'], message: `This product is ${product.type}` },
        ]);
      }
      await checkLines(req, next.lineIds, product.plantId);
      if (next.lineIds === undefined) delete next.lineIds;
      const before = productFields(product);
      product.set({ ...next, fill: { method: product.fill.method, ...next.fill } });
      const change = diff(before, productFields(product));
      if (Object.keys(change.after).length > 0) {
        await mongoose.connection.transaction(async (session) => {
          await product.save({ session });
          await audited(
            req,
            product,
            'product.update',
            `updated (${Object.keys(change.after).join(', ')})`,
            change,
            session,
          );
        });
      }
      res.json({ product: toProductDto(product) });
    },
  );

  router.delete('/:id', canEdit, validate({ params: idParamsSchema }), async (req, res) => {
    const product = await findOwn(req);
    const orders = await ProductionOrder.countDocuments({ productId: product._id });
    if (orders > 0) {
      throw conflict(
        `${orders} production order(s) use this product; it cannot be deleted while they exist`,
        { orders },
      );
    }
    await mongoose.connection.transaction(async (session) => {
      await Product.deleteOne({ _id: product._id }, { session });
      await audited(
        req,
        product,
        'product.delete',
        'deleted product',
        { before: productFields(product) },
        session,
      );
    });
    await deleteFile(IMAGE_BUCKET, product.image?.id);
    res.status(204).end();
  });

  // ---- image (GridFS) ----

  router.put(
    '/:id/image',
    canEdit,
    express.raw({ type: () => true, limit: PRODUCT_IMAGE_MAX_BYTES }),
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const claimed = (req.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!PRODUCT_IMAGE_TYPES.includes(claimed)) {
        throw new AppError(
          415,
          ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
          `Upload a PNG, JPEG or WebP image (got ${claimed || 'no content type'})`,
        );
      }
      const actual = sniffImageType(req.body);
      if (actual !== claimed) {
        throw badRequest(
          `The file is not a valid ${claimed.replace('image/', '').toUpperCase()} image`,
        );
      }
      const product = await findOwn(req);
      const fileId = await putFile(IMAGE_BUCKET, req.body, {
        filename: `${product.sku}.${actual.split('/')[1]}`,
        contentType: actual,
        metadata: { productId: product._id, plantId: product.plantId, uploadedBy: req.user.id },
      });
      const old = product.image?.id;
      try {
        await mongoose.connection.transaction(async (session) => {
          product.image = {
            id: fileId,
            contentType: actual,
            size: req.body.length,
            uploadedAt: new Date(),
          };
          await product.save({ session });
          await audited(
            req,
            product,
            'product.imageUpload',
            `uploaded an image (${actual}, ${req.body.length} bytes) for`,
            { before: { imageId: old ? String(old) : null }, after: { imageId: String(fileId) } },
            session,
          );
        });
      } catch (err) {
        await deleteFile(IMAGE_BUCKET, fileId);
        throw err;
      }
      await deleteFile(IMAGE_BUCKET, old);
      res.json({ product: toProductDto(product) });
    },
  );

  router.get('/:id/image', canView, validate({ params: idParamsSchema }), async (req, res) => {
    const product = await findOwn(req, { lean: true });
    if (!product.image) throw notFound('This product has no image');
    const etag = `"${product.image.id}"`;
    res.set({ 'Cache-Control': 'private, no-cache', ETag: etag });
    if (req.get('if-none-match') === etag) return res.status(304).end();
    res.set({
      'Content-Type': product.image.contentType,
      'Content-Length': String(product.image.size),
      'X-Content-Type-Options': 'nosniff',
    });
    const stream = openFile(IMAGE_BUCKET, product.image.id);
    stream.on('error', (err) => {
      req.log?.error({ err }, 'Product image stream failed');
      if (!res.headersSent)
        res.status(404).json({
          error: { code: ERROR_CODES.NOT_FOUND, message: 'Image file missing', details: null },
        });
      else res.destroy(err);
    });
    stream.pipe(res);
  });

  router.delete('/:id/image', canEdit, validate({ params: idParamsSchema }), async (req, res) => {
    const product = await findOwn(req);
    const old = product.image?.id;
    if (old) {
      await mongoose.connection.transaction(async (session) => {
        product.image = null;
        await product.save({ session });
        await audited(
          req,
          product,
          'product.imageDelete',
          'removed the image of',
          { before: { imageId: String(old) }, after: { imageId: null } },
          session,
        );
      });
      await deleteFile(IMAGE_BUCKET, old);
    }
    res.json({ product: toProductDto(product) });
  });

  return router;
}

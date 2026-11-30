import { Router } from 'express';
import mongoose from 'mongoose';
import {
  PERMISSIONS,
  createPlantSchema,
  idParamsSchema,
  plantListQuerySchema,
  updatePlantSchema,
} from '@factoryflow/shared';
import { conflict, notFound } from '../errors.js';
import { containsRegex, paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  InventoryItem,
  Line,
  Plant,
  Product,
  ProductionOrder,
  User,
  WorkOrder,
  toPlantDto,
} from '../models/index.js';
import { diff, writeAudit } from '../services/audit.js';

export const PLANTS_MOUNT = '/plants';

const snapshot = (p) => ({
  name: p.name,
  code: p.code,
  location: p.location,
  timezone: p.timezone,
  shifts: (p.shifts ?? []).map(({ name, start, end }) => ({ name, start, end })),
});

export function createPlantsRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canManage = requireRole(PERMISSIONS.MANAGE_USERS);

  // Everyone can read plants, but the scope means non-admins only ever see their own.
  router.get('/', canView, validate({ query: plantListQuerySchema }), async (req, res) => {
    const { cursor, limit, sort, q } = req.valid.query;
    const filter = q ? { $or: [{ name: containsRegex(q) }, { code: containsRegex(q) }] } : {};
    res.json(
      await paginate(Plant.scoped(req.plantScope), {
        filter,
        sort,
        limit,
        cursor,
        map: toPlantDto,
      }),
    );
  });

  router.get('/:id', canView, validate({ params: idParamsSchema }), async (req, res) => {
    // 404 rather than 403 for another plant, so ids of other plants are not confirmed.
    const plant = await Plant.scoped(req.plantScope).findById(req.valid.params.id).lean();
    if (!plant) throw notFound('Plant not found');
    res.json({ plant: toPlantDto(plant) });
  });

  router.post('/', canManage, validate({ body: createPlantSchema }), async (req, res) => {
    let plant;
    await mongoose.connection.transaction(async (session) => {
      [plant] = await Plant.create([req.valid.body], { session });
      await writeAudit(
        req,
        {
          action: 'plant.create',
          entityType: 'plant',
          entityId: plant._id,
          plantId: plant._id,
          summary: `${req.user.email} created plant ${plant.code}`,
          after: snapshot(plant),
        },
        { session },
      );
    });
    res.status(201).json({ plant: toPlantDto(plant) });
  });

  router.patch(
    '/:id',
    canManage,
    validate({ params: idParamsSchema, body: updatePlantSchema }),
    async (req, res) => {
      const plant = await Plant.scoped(req.plantScope).findById(req.valid.params.id);
      if (!plant) throw notFound('Plant not found');
      const before = snapshot(plant);
      Object.assign(plant, req.valid.body);
      const changed = diff(before, snapshot(plant));
      if (Object.keys(changed.after).length > 0) {
        await mongoose.connection.transaction(async (session) => {
          await plant.save({ session });
          await writeAudit(
            req,
            {
              action: 'plant.update',
              entityType: 'plant',
              entityId: plant._id,
              plantId: plant._id,
              summary: `${req.user.email} updated plant ${plant.code}: ${Object.keys(changed.after).join(', ')}`,
              ...changed,
            },
            { session },
          );
        });
      }
      res.json({ plant: toPlantDto(plant) });
    },
  );

  router.delete('/:id', canManage, validate({ params: idParamsSchema }), async (req, res) => {
    const plant = await Plant.scoped(req.plantScope).findById(req.valid.params.id);
    if (!plant) throw notFound('Plant not found');
    const users = await User.scoped(req.plantScope, { plantId: plant._id }).countDocuments({});
    if (users > 0) {
      throw conflict(`Move or deactivate the ${users} user(s) of this plant before deleting it`, {
        users,
      });
    }
    const [lines, products] = await Promise.all([
      Line.countDocuments({ plantId: plant._id }),
      Product.countDocuments({ plantId: plant._id }),
    ]);
    if (lines + products > 0) {
      throw conflict(`Delete the ${lines} line(s) and ${products} product(s) of this plant first`, {
        lines,
        products,
      });
    }
    const [orders, items, workOrders] = await Promise.all([
      ProductionOrder.countDocuments({ plantId: plant._id }),
      InventoryItem.countDocuments({ plantId: plant._id }),
      WorkOrder.countDocuments({ plantId: plant._id }),
    ]);
    if (orders + items + workOrders > 0) {
      throw conflict(
        `This plant still has ${orders} order(s), ${items} inventory item(s) and ${workOrders} work order(s)`,
        { orders, inventoryItems: items, workOrders },
      );
    }
    await mongoose.connection.transaction(async (session) => {
      await Plant.deleteOne({ _id: plant._id }, { session });
      await writeAudit(
        req,
        {
          action: 'plant.delete',
          entityType: 'plant',
          entityId: plant._id,
          plantId: plant._id,
          summary: `${req.user.email} deleted plant ${plant.code}`,
          before: snapshot(plant),
        },
        { session },
      );
    });
    res.status(204).end();
  });

  return router;
}

import { Router } from 'express';
import { PERMISSIONS as P, hasPermission, searchQuerySchema } from '@factoryflow/shared';
import { containsRegex } from '../lib/pagination.js';
import { plantScope, requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Batch, Machine, Product, ProductionOrder, Scenario, WorkOrder } from '../models/index.js';

export const SEARCH_MOUNT = '/search';
const PER_TYPE = 5;

/**
 * GET /search?q= : the command palette's record search (SYNOPSIS 10.3). Machines, batches,
 * orders, products, scenarios and work orders in the caller's plant scope, each type only for
 * roles that can open its page, at most five of each, with the page to open.
 */
export function createSearchRouter({ config }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);

  const sources = [
    {
      type: 'machine',
      permission: P.VIEW_DASHBOARDS,
      find: (scope, re) =>
        Machine.scoped(scope).find(
          { $or: [{ code: re }, { name: re }] },
          { code: 1, name: 1, lineId: 1 },
        ),
      map: (m) => ({
        label: `${m.code} ${m.name}`,
        detail: 'Machine',
        path: `/line-designer/${m.lineId}`,
      }),
    },
    {
      type: 'batch',
      permission: P.VIEW_DASHBOARDS,
      find: (scope, re) =>
        Batch.scoped(scope).find(
          { $or: [{ code: re }, { productName: re }] },
          { code: 1, productName: 1 },
        ),
      map: (b) => ({ label: b.code, detail: `Batch · ${b.productName}`, path: `/trace/${b._id}` }),
    },
    {
      type: 'order',
      permission: P.MANAGE_ORDERS,
      find: (scope, re) =>
        ProductionOrder.scoped(scope).find(
          { $or: [{ code: re }, { productName: re }] },
          { code: 1, productName: 1 },
        ),
      map: (o) => ({
        label: o.code,
        detail: `Order · ${o.productName}`,
        path: '/orders-schedule?tab=orders',
      }),
    },
    {
      type: 'product',
      permission: P.VIEW_DASHBOARDS,
      find: (scope, re) =>
        Product.scoped(scope).find({ $or: [{ name: re }, { sku: re }] }, { name: 1, sku: 1 }),
      map: (p) => ({
        label: p.name,
        detail: `Product${p.sku ? ` · ${p.sku}` : ''}`,
        path: `/products/${p._id}`,
      }),
    },
    {
      type: 'scenario',
      permission: P.RUN_SIMULATIONS,
      find: (scope, re) => Scenario.scoped(scope).find({ name: re }, { name: 1 }),
      map: (s) => ({
        label: s.name,
        detail: 'Scenario',
        path: `/simulation-runs/scenarios/${s._id}`,
      }),
    },
    {
      type: 'workOrder',
      permission: P.HANDLE_MAINTENANCE,
      find: (scope, re) =>
        WorkOrder.scoped(scope).find(
          { $or: [{ code: re }, { title: re }, { machineCode: re }] },
          { code: 1, title: 1 },
        ),
      map: (w) => ({
        label: `${w.code} ${w.title}`,
        detail: 'Work order',
        path: `/maintenance?wo=${w._id}`,
      }),
    },
  ];

  router.get('/', validate({ query: searchQuerySchema }), async (req, res) => {
    const re = containsRegex(req.valid.query.q);
    const allowed = sources.filter((s) => hasPermission(req.user.role, s.permission));
    const groups = await Promise.all(
      allowed.map(async (s) => {
        const docs = await s
          .find(req.plantScope, re)
          .sort({ updatedAt: -1 })
          .limit(PER_TYPE)
          .lean();
        return docs.map((d) => ({ type: s.type, id: String(d._id), ...s.map(d) }));
      }),
    );
    res.json({ data: groups.flat() });
  });

  return router;
}

import { SOCKET_EVENTS, dayToDate, idealRateOf, shiftWindow } from '@factoryflow/shared';
import { badRequest, conflict, notFound } from '../errors.js';
import {
  Batch,
  Line,
  Machine,
  Plant,
  Product,
  ProductionLog,
  QcInspection,
  WorkOrder,
  toProductionLogDto,
} from '../models/index.js';
import { publishToPlant } from '../realtime/bus.js';
import { diff, writeAudit } from './audit.js';

const MIN = 60_000;

/** The line, its plant, the shift's window and the line's ideal rate. */
async function shiftContext(scope, { lineId, day, shift, plantId }) {
  const line = await Line.scoped(scope, { plantId }).findById(lineId).lean();
  if (!line) throw notFound('Line not found');
  const plant = await Plant.findById(line.plantId).lean();
  const def = (plant?.shifts ?? []).find((s) => s.name === shift);
  if (!def) {
    const names = (plant?.shifts ?? []).map((s) => s.name).join(', ') || 'none';
    throw badRequest('Unknown shift', [
      { path: ['shift'], message: `The plant's shifts are ${names}` },
    ]);
  }
  const window = shiftWindow(day, def, plant.timezone);
  const machines = await Machine.find({ lineId: line._id }, { speed: 1 }).lean();
  return { line, plant, window, idealRatePerMin: idealRateOf(machines) };
}

/**
 * What the records already say about a shift, so the operator only types the counts:
 * breakdown downtime from work orders on the line's machines (the overlap with the shift),
 * QC rejects by failed check, and the product of the batch that ran.
 */
export async function productionDraft(scope, query) {
  const { line, window, idealRatePerMin } = await shiftContext(scope, query);
  const { start, end } = window;
  const now = new Date();

  const breakdowns = await WorkOrder.find({
    lineId: line._id,
    kind: 'breakdown',
    status: { $ne: 'cancelled' },
    'source.at': { $lt: end },
    $or: [{ doneAt: null }, { doneAt: { $gt: start } }],
  })
    .sort({ 'source.at': 1 })
    .lean();
  const downtime = breakdowns
    .map((wo) => {
      const from = Math.max(new Date(wo.source?.at ?? wo.createdAt).getTime(), start.getTime());
      const to = Math.min(new Date(wo.doneAt ?? now).getTime(), end.getTime());
      return {
        reason: 'breakdown',
        minutes: Math.round((to - from) / MIN),
        note: `${wo.code} ${wo.machineCode ?? ''}`.trim(),
        workOrderId: String(wo._id),
      };
    })
    .filter((d) => d.minutes >= 1);

  const inspections = await QcInspection.find(
    { lineId: line._id, inspectedAt: { $gte: start, $lt: end } },
    { result: 1, failed: 1, productId: 1 },
  ).lean();
  const counts = new Map();
  for (const i of inspections)
    for (const f of i.failed ?? []) counts.set(f, (counts.get(f) ?? 0) + 1);
  const rejects = [...counts].map(([reason, count]) => ({ reason, count }));

  const batch = await Batch.findOne({
    lineId: line._id,
    status: { $ne: 'cancelled' },
    start: { $lt: end },
    end: { $gt: start },
  })
    .sort({ start: 1 })
    .lean();
  const productId = batch?.productId ?? inspections[0]?.productId ?? null;
  const product = productId ? await Product.findById(productId, { name: 1 }).lean() : null;

  const existing = await ProductionLog.findOne({
    lineId: line._id,
    day: query.day,
    shift: query.shift,
  }).lean();

  return {
    lineId: String(line._id),
    lineName: line.name,
    day: query.day,
    shift: query.shift,
    start: start.toISOString(),
    end: end.toISOString(),
    plannedMin: window.plannedMin,
    idealRatePerMin,
    productId: product ? String(product._id) : null,
    productName: product?.name ?? null,
    downtime,
    rejects,
    qc: {
      inspected: inspections.length,
      rework: inspections.filter((i) => i.result === 'rework').length,
      scrap: inspections.filter((i) => i.result === 'scrap').length,
    },
    existing: existing ? toProductionLogDto(existing) : null,
  };
}

function checkDowntime(downtime, plannedMin) {
  const total = downtime.reduce((a, d) => a + d.minutes, 0);
  if (total > plannedMin) {
    throw badRequest('Downtime is longer than the shift', [
      { path: ['downtime'], message: `${total} min of downtime in a ${plannedMin} min shift` },
    ]);
  }
}

async function productOf(scope, productId) {
  if (!productId) return { productId: null, productName: null };
  const p = await Product.scoped(scope).findById(productId, { name: 1 }).lean();
  if (!p) {
    throw badRequest('Unknown product', [{ path: ['productId'], message: 'Product not found' }]);
  }
  return { productId: p._id, productName: p.name };
}

const auditView = (l) => ({
  productName: l.productName ?? null,
  totalCount: l.totalCount,
  goodCount: l.goodCount,
  downtime: (l.downtime ?? []).map((d) => `${d.reason} ${d.minutes} min`),
  rejects: (l.rejects ?? []).map((r) => `${r.reason} ${r.count}`),
  notes: l.notes ?? '',
});

const pct = (x) => `${(x * 100).toFixed(1)}%`;

const announce = (log) =>
  publishToPlant(log.plantId, SOCKET_EVENTS.PRODUCTION_LOGGED, { log: toProductionLogDto(log) });

/** Record a shift's output (module 12). One log per line, day and shift (409 if taken). */
export async function createProductionLog(req, body) {
  const { line, window, idealRatePerMin } = await shiftContext(req.plantScope, body);
  if (window.start > new Date()) {
    throw badRequest('This shift has not started yet', [
      { path: ['day'], message: 'Pick a shift that has started' },
    ]);
  }
  checkDowntime(body.downtime, window.plannedMin);
  const product = await productOf(req.plantScope, body.productId);
  let log;
  try {
    log = await ProductionLog.create({
      plantId: line.plantId,
      lineId: line._id,
      lineName: line.name,
      day: body.day,
      date: dayToDate(body.day),
      shift: body.shift,
      start: window.start,
      end: window.end,
      ...product,
      plannedMin: window.plannedMin,
      idealRatePerMin,
      downtime: body.downtime,
      totalCount: body.totalCount,
      goodCount: body.goodCount,
      rejects: body.rejects,
      notes: body.notes,
      source: 'manual',
      createdBy: req.user.id,
      updatedBy: req.user.id,
    });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const current = await ProductionLog.findOne({
      lineId: line._id,
      day: body.day,
      shift: body.shift,
    }).lean();
    throw conflict(`Shift ${body.shift} of ${body.day} on ${line.name} is already logged`, {
      current: current ? toProductionLogDto(current) : null,
    });
  }
  await writeAudit(req, {
    action: 'production.log',
    entityType: 'productionLog',
    entityId: log._id,
    plantId: log.plantId,
    summary: `Logged ${line.name} shift ${body.shift} of ${body.day}: ${body.totalCount} made, OEE ${pct(log.oee)}`,
    after: auditView(log),
  });
  announce(log);
  return toProductionLogDto(log);
}

/** Correct a logged shift. Carries the version; a stale one is a 409 with the current log. */
export async function updateProductionLog(req, id, body) {
  const log = await ProductionLog.scoped(req.plantScope).findById(id);
  if (!log) throw notFound('Production log not found');
  if (log.version !== body.version) {
    throw conflict('Someone else changed this shift log; review their version', {
      current: toProductionLogDto(log.toObject()),
    });
  }
  checkDowntime(body.downtime, log.plannedMin);
  const before = auditView(log);
  Object.assign(log, await productOf(req.plantScope, body.productId), {
    downtime: body.downtime,
    totalCount: body.totalCount,
    goodCount: body.goodCount,
    rejects: body.rejects,
    notes: body.notes,
    updatedBy: req.user.id,
    version: log.version + 1,
  });
  await log.save();
  const changes = diff(before, auditView(log));
  await writeAudit(req, {
    action: 'production.update',
    entityType: 'productionLog',
    entityId: log._id,
    plantId: log.plantId,
    summary: `Corrected ${log.lineName} shift ${log.shift} of ${log.day}: OEE ${pct(log.oee)}`,
    ...changes,
  });
  announce(log);
  return toProductionLogDto(log.toObject());
}

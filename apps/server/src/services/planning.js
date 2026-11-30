import mongoose from 'mongoose';
import {
  ORDER_STATUSES,
  RESERVATION_STATUSES,
  RUN_STATUSES,
  SIM_LIMITS,
  SOCKET_EVENTS,
  lineChangeover,
  lineToScenarioConfig,
  moveItem,
  planTimeline,
  sequenceForChangeovers,
} from '@factoryflow/shared';
import { badRequest, conflict, notFound } from '../errors.js';
import {
  Batch,
  Product,
  ProductionOrder,
  Scenario,
  Schedule,
  SimulationRun,
  toBatchDto,
} from '../models/index.js';
import { publishToPlant } from '../realtime/bus.js';
import { writeAudit } from './audit.js';
import { releaseOrder } from './inventory.js';
import { loadLineDto } from './lines.js';
import { createRun } from './simulations.js';

const HOUR = 3_600_000;
const nextHour = () => new Date(Math.ceil(Date.now() / HOUR) * HOUR);

/** PO-2026-0001: the next free order code of a plant this year. */
export async function nextOrderCode(plantId, now = new Date()) {
  const prefix = `PO-${now.getUTCFullYear()}-`;
  const last = await ProductionOrder.findOne(
    { plantId, code: { $regex: `^${prefix}\\d{4,}$` } },
    { code: 1 },
  )
    .sort({ code: -1 })
    .lean();
  const n = last ? Number(last.code.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(4, '0')}`;
}

/**
 * Units per hour the line can make: the mean throughput of its latest finished steady-state
 * run (unlimited supply, no batches), else the speed of its slowest machine. Runs of batch
 * sequences (a simulated schedule) are left out: their throughput includes changeovers and
 * the idle time after the last batch, so planning with it would stretch every next plan.
 */
export async function lineCapacity(line) {
  const run = await SimulationRun.findOne(
    {
      lineId: line.id ?? line._id,
      status: RUN_STATUSES.SUCCEEDED,
      'config.batches.0': { $exists: false },
    },
    { kpis: 1, finishedAt: 1 },
  )
    .sort({ finishedAt: -1 })
    .lean();
  if (run?.kpis?.throughputPerHour > 0) {
    return { ratePerHour: run.kpis.throughputPerHour, source: 'run', runId: String(run._id) };
  }
  const speeds = (line.machines ?? []).map((m) => m.speed).filter((s) => s > 0);
  return {
    ratePerHour: speeds.length ? Math.min(...speeds) * 60 : 0,
    source: 'design',
    runId: null,
  };
}

const asPlanItem = (b) => ({
  id: String(b._id),
  productId: String(b.productId),
  productType: b.productType,
  quantity: b.quantity,
  dueDate: b.dueDate,
});

async function ensureSchedule(line, session) {
  return Schedule.findOneAndUpdate(
    { lineId: line.id },
    { $setOnInsert: { plantId: line.plantId, lineId: line.id, startAt: nextHour(), version: 1 } },
    { upsert: true, returnDocument: 'after', session },
  ).lean();
}

/**
 * A line's schedule with every batch timed: sequence, changeovers between products, start and
 * end from the line's capacity, late batches, and totals.
 */
export async function loadSchedule(scope, lineId, { session } = {}) {
  const line = await loadLineDto(scope, lineId);
  const schedule = (await Schedule.findOne({ lineId })
    .session(session ?? null)
    .lean()) ?? {
    version: 0,
    startAt: nextHour(),
  };
  const batches = await Batch.find({ lineId, status: 'planned' })
    .sort({ sequence: 1 })
    .session(session ?? null)
    .lean();
  const capacity = await lineCapacity(line);
  const changeover = lineChangeover(line.machines);
  const plan = planTimeline(batches.map(asPlanItem), {
    start: schedule.startAt,
    ratePerHour: capacity.ratePerHour,
    line: { changeover },
  });
  const timed = batches.map((b, i) => ({
    ...b,
    start: plan.batches[i].start,
    end: plan.batches[i].end,
    changeoverMin: plan.batches[i].changeoverMin,
  }));
  return {
    line,
    schedule,
    batches: timed,
    dto: {
      lineId: line.id,
      lineName: line.name,
      version: schedule.version,
      startAt: new Date(schedule.startAt).toISOString(),
      ratePerHour: capacity.ratePerHour,
      rateSource: capacity.source,
      changeover,
      batches: timed.map(toBatchDto),
      changeoverMin: plan.changeoverMin,
      end: plan.end,
      lateCount: plan.lateCount,
    },
  };
}

/** Write sequence and times of the batches in this order. */
async function persist(batches, plan, session) {
  if (batches.length === 0) return;
  await Batch.bulkWrite(
    batches.map((b, i) => ({
      updateOne: {
        filter: { _id: b._id ?? b.id },
        update: {
          $set: {
            sequence: i,
            start: plan.batches[i].start,
            end: plan.batches[i].end,
            changeoverMin: plan.batches[i].changeoverMin,
          },
        },
      },
    })),
    { session },
  );
}

/**
 * Change a line's schedule under its version: `reorder(batches)` returns the new order. A
 * stale version is a 409 carrying the current schedule.
 */
async function changeSchedule(req, lineId, version, reorder, audit) {
  let result;
  await mongoose.connection.transaction(async (session) => {
    const { line, schedule, batches } = await loadSchedule(req.plantScope, lineId, { session });
    if (schedule.version !== version) {
      const current = await loadSchedule(req.plantScope, lineId);
      throw conflict('The schedule was changed by someone else; reload it', {
        current: current.dto,
      });
    }
    const ordered = reorder(batches);
    const capacity = await lineCapacity(line);
    const plan = planTimeline(ordered.map(asPlanItem), {
      start: schedule.startAt,
      ratePerHour: capacity.ratePerHour,
      line: { changeover: lineChangeover(line.machines) },
    });
    await persist(ordered, plan, session);
    await Schedule.updateOne(
      { lineId, version },
      { $inc: { version: 1 }, $set: { updatedBy: req.user.id } },
      { session },
    );
    await writeAudit(
      req,
      {
        action: 'schedule.update',
        entityType: 'schedule',
        entityId: schedule._id,
        plantId: line.plantId,
        summary: `${req.user.email} ${audit} on ${line.name}`,
        before: { sequence: batches.map((b) => b.code) },
        after: { sequence: ordered.map((b) => b.code) },
      },
      { session },
    );
    result = line;
  });
  const fresh = await loadSchedule(req.plantScope, lineId);
  publishToPlant(result.plantId, SOCKET_EVENTS.SCHEDULE_UPDATED, {
    lineId,
    version: fresh.dto.version,
    by: { id: req.user.id, name: req.user.name },
  });
  return fresh.dto;
}

export const moveBatch = (req, lineId, { version, batchId, toIndex }) =>
  changeSchedule(
    req,
    lineId,
    version,
    (batches) => {
      const from = batches.findIndex((b) => String(b._id) === batchId);
      if (from < 0) throw notFound('Batch not on this schedule');
      return moveItem(batches, from, toIndex);
    },
    'moved a batch',
  );

/** Re-sequence a line to cut changeover time without making more orders late. */
export async function resequence(req, lineId, { version }) {
  const before = await loadSchedule(req.plantScope, lineId);
  const opts = {
    start: before.schedule.startAt,
    ratePerHour: before.dto.ratePerHour,
    line: { changeover: before.dto.changeover },
  };
  const dto = await changeSchedule(
    req,
    lineId,
    version,
    (batches) => {
      const order = sequenceForChangeovers(batches.map(asPlanItem), opts).map((x) => x.id);
      return order.map((id) => batches.find((b) => String(b._id) === id));
    },
    're-sequenced the schedule',
  );
  return {
    schedule: dto,
    before: { changeoverMin: before.dto.changeoverMin, lateCount: before.dto.lateCount },
  };
}

/** Put a draft order on a line: one batch, appended to the line's schedule. */
export async function scheduleOrder(req, orderId, lineId) {
  let order;
  await mongoose.connection.transaction(async (session) => {
    order = await ProductionOrder.scoped(req.plantScope).findById(orderId).session(session);
    if (!order) throw notFound('Order not found');
    if (order.status !== ORDER_STATUSES.DRAFT) {
      throw conflict(`Only a draft order can be scheduled (this one is ${order.status})`);
    }
    const line = await loadLineDto(req.plantScope, lineId);
    if (String(line.plantId) !== String(order.plantId)) {
      throw badRequest('The line is in another plant');
    }
    await ensureSchedule(line, session);
    const count = await Batch.countDocuments({ lineId, status: 'planned' }).session(session);
    if (count >= SIM_LIMITS.maxBatches) {
      throw conflict(`A line schedule holds at most ${SIM_LIMITS.maxBatches} batches`);
    }
    await Batch.create(
      [
        {
          plantId: order.plantId,
          orderId: order._id,
          lineId,
          code: `${order.code}/1`,
          productId: order.productId,
          productName: order.productName,
          productType: order.productType,
          quantity: order.quantity,
          dueDate: order.dueDate,
          sequence: count,
        },
      ],
      { session },
    );
    order.status = ORDER_STATUSES.SCHEDULED;
    order.lineId = lineId;
    order.version += 1;
    await order.save({ session });
    await Schedule.updateOne({ lineId }, { $inc: { version: 1 } }, { session });
    await writeAudit(
      req,
      {
        action: 'order.schedule',
        entityType: 'order',
        entityId: order._id,
        plantId: order.plantId,
        summary: `${req.user.email} scheduled ${order.code} on ${line.name}`,
        after: { status: order.status, lineId },
      },
      { session },
    );
  });
  await retime(req, lineId);
  return ProductionOrder.findById(orderId).lean();
}

/** Take an order off its line (back to draft) or cancel it; reserved packaging is released. */
export async function unscheduleOrder(req, orderId, { cancel = false } = {}) {
  let lineId = null;
  await mongoose.connection.transaction(async (session) => {
    const order = await ProductionOrder.scoped(req.plantScope).findById(orderId).session(session);
    if (!order) throw notFound('Order not found');
    if (order.status === ORDER_STATUSES.COMPLETED || order.status === ORDER_STATUSES.CANCELLED) {
      throw conflict(`The order is already ${order.status}`);
    }
    if (!cancel && order.status !== ORDER_STATUSES.SCHEDULED) {
      throw conflict('The order is not scheduled');
    }
    if (order.reservation.status === RESERVATION_STATUSES.RESERVED) {
      await releaseOrder(req, order._id, { session });
    }
    const fresh = await ProductionOrder.findById(order._id).session(session);
    lineId = fresh.lineId;
    await Batch.deleteMany({ orderId: fresh._id, status: 'planned' }, { session });
    if (lineId) await Schedule.updateOne({ lineId }, { $inc: { version: 1 } }, { session });
    fresh.status = cancel ? ORDER_STATUSES.CANCELLED : ORDER_STATUSES.DRAFT;
    fresh.lineId = null;
    fresh.version += 1;
    await fresh.save({ session });
    await writeAudit(
      req,
      {
        action: cancel ? 'order.cancel' : 'order.unschedule',
        entityType: 'order',
        entityId: fresh._id,
        plantId: fresh.plantId,
        summary: `${req.user.email} ${cancel ? 'cancelled' : 'unscheduled'} ${fresh.code}`,
        after: { status: fresh.status },
      },
      { session },
    );
  });
  if (lineId) await retime(req, String(lineId));
  return ProductionOrder.findById(orderId).lean();
}

/** Recompute times after batches were added or removed, and tell the plant. */
async function retime(req, lineId) {
  const { line, batches, schedule } = await loadSchedule(req.plantScope, lineId);
  if (batches.length)
    await Batch.bulkWrite(
      batches.map((b, i) => ({
        updateOne: {
          filter: { _id: b._id },
          update: {
            $set: { sequence: i, start: b.start, end: b.end, changeoverMin: b.changeoverMin },
          },
        },
      })),
    );
  publishToPlant(line.plantId, SOCKET_EVENTS.SCHEDULE_UPDATED, {
    lineId,
    version: schedule.version,
    by: { id: req.user.id, name: req.user.name },
  });
}

/**
 * Simulate a line's schedule: the line's "Production schedule" scenario gets the schedule's
 * batches (in order, linked to their batch records) and a run is queued. Changeover shifts of
 * that run point at the batch behind them.
 */
export async function simulateSchedule(req, lineId, { replications, seed }, jobs) {
  const { line, batches, dto } = await loadSchedule(req.plantScope, lineId);
  if (batches.length === 0) throw conflict('The schedule has no batches to simulate');
  const snap = lineToScenarioConfig(line);
  if (snap.error) throw badRequest(snap.error);
  const config = {
    ...snap.config,
    batches: batches.map((b) => ({
      productId: String(b.productId),
      name: `${b.code} ${b.productName}`.slice(0, 80),
      productType: b.productType,
      quantity: b.quantity,
      batchId: String(b._id),
      orderCode: b.code.split('/')[0],
    })),
  };
  const minutes = Math.ceil((new Date(dto.end) - new Date(dto.startAt)) / 60_000);
  const shiftMinutes = Math.min(SIM_LIMITS.maxShiftMinutes, Math.max(60, minutes + 30));
  const name = `Production schedule · ${line.name}`;

  let scenario = await Scenario.findOne({ lineId, name }).lean();
  const change = {
    version: (scenario?.version ?? 0) + 1,
    at: new Date(),
    by: req.user.id,
    action: scenario ? 'update' : 'create',
    changes: [`Schedule v${dto.version}: ${batches.length} batch(es)`],
  };
  if (scenario) {
    scenario = await Scenario.findOneAndUpdate(
      { _id: scenario._id },
      {
        $set: { config, updatedBy: req.user.id },
        $inc: { version: 1 },
        $push: { history: { $each: [change], $slice: -50 } },
      },
      { returnDocument: 'after' },
    ).lean();
  } else {
    [scenario] = await Scenario.create([
      {
        plantId: line.plantId,
        lineId,
        name,
        description: 'Kept in step with the line schedule (Orders and Schedule).',
        config,
        history: [change],
        createdBy: req.user.id,
        updatedBy: req.user.id,
      },
    ]);
  }
  const { run } = await createRun(
    req,
    { scenarioId: String(scenario._id), seed, replications, shiftMinutes },
    jobs,
  );
  return { runId: String(run._id), scenarioId: String(scenario._id), shiftMinutes };
}

/** Product snapshot for a new order (name, SKU, type), plant-scoped. */
export async function productForOrder(req, productId, plantId) {
  const product = await Product.scoped(req.plantScope).findById(productId).lean();
  if (!product)
    throw badRequest('Unknown product', [{ path: ['productId'], message: 'Unknown product' }]);
  if (plantId && String(product.plantId) !== String(plantId)) {
    throw badRequest('The product is in another plant');
  }
  return product;
}

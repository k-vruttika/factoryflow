import mongoose from 'mongoose';
import {
  QC_REJECT_LIMIT,
  QC_REJECT_MIN,
  QC_REJECT_WINDOW,
  QC_RESULTS,
  SOCKET_EVENTS,
  decideResult,
  evaluateUnit,
  rejectRate,
} from '@factoryflow/shared';
import { AppError, conflict, notFound } from '../errors.js';
import {
  Batch,
  Line,
  Product,
  QcInspection,
  toBatchDto,
  toInspectionDto,
} from '../models/index.js';
import { publishToPlant } from '../realtime/bus.js';
import { notifySoon } from './notify.js';

const INC = {
  [QC_RESULTS.PASS]: 'qc.passed',
  [QC_RESULTS.REWORK]: 'qc.reworked',
  [QC_RESULTS.SCRAP]: 'qc.scrapped',
};

/** Reject rate of a batch's latest inspections. */
export async function batchRejectRate(batchId) {
  const latest = await QcInspection.find({ batchId }, { result: 1 })
    .sort({ inspectedAt: -1, _id: -1 })
    .limit(QC_REJECT_WINDOW)
    .lean();
  return rejectRate(latest.map((i) => i.result));
}

/**
 * After an inspection: put the batch on QC hold when its reject rate goes above the limit
 * (SYNOPSIS 9.5: the line pauses and the QC inspector and plant manager are told), and tell the
 * plant about the inspection.
 */
async function afterInspection(batch, inspection) {
  const rate = await batchRejectRate(batch._id);
  let held = false;
  if (batch.qc.inspected >= QC_REJECT_MIN && rate > QC_REJECT_LIMIT && !batch.qc.hold) {
    const res = await Batch.updateOne(
      { _id: batch._id, 'qc.hold': { $ne: true } },
      { $set: { 'qc.hold': true, 'qc.holdAt': new Date(), 'qc.holdRate': rate } },
    );
    held = res.modifiedCount === 1;
  }
  const fresh = await Batch.findById(batch._id).lean();
  const payload = {
    batchId: String(batch._id),
    batchCode: batch.code,
    lineId: String(batch.lineId),
    rate,
    limit: QC_REJECT_LIMIT,
    qc: toBatchDto(fresh).qc,
  };
  publishToPlant(batch.plantId, SOCKET_EVENTS.QC_INSPECTION, {
    ...payload,
    inspection: toInspectionDto(inspection),
  });
  if (held) {
    publishToPlant(batch.plantId, SOCKET_EVENTS.QC_REJECT_RATE, { ...payload, hold: true });
    // The QC inspectors and plant managers of the plant, in-app and by email (module 17).
    const line = await Line.findById(batch.lineId, { name: 1 }).lean();
    notifySoon({
      type: 'qc.hold',
      plantId: batch.plantId,
      title: `QC hold on ${batch.code}${line ? ` (${line.name})` : ''}`,
      body: `Reject rate ${(rate * 100).toFixed(1)}% is above the ${(QC_REJECT_LIMIT * 100).toFixed(0)}% limit.`,
      link: `/trace/${batch._id}`,
    });
  }
  return { batch: fresh, rate };
}

/**
 * Record one inspection. The result is decided here from the product's QC limits and the
 * unit's history: pass, rework on the first fail, scrap on the second (its value is logged as
 * the scrap cost). Inspection and batch counters are written in one transaction.
 * Returns { status: 'created' | 'duplicate', inspection, batch, rate }.
 */
export async function recordInspection(req, input, { source = 'online' } = {}) {
  const { clientId, batchId, unitId, values, inspectedAt, notes } = input;
  let created = null;
  let batch = null;
  try {
    await mongoose.connection.transaction(async (session) => {
      created = null;
      batch = await Batch.scoped(req.plantScope).findById(batchId).session(session).lean();
      if (!batch) throw notFound('Batch not found');
      const same = await QcInspection.findOne({ plantId: batch.plantId, clientId })
        .session(session)
        .lean();
      if (same) {
        created = { duplicate: same };
        return;
      }
      if (batch.status === 'cancelled') throw conflict('This batch was cancelled');
      const product = await Product.findById(batch.productId).session(session).lean();
      if (!product) throw conflict('The product of this batch no longer exists');

      const history = await QcInspection.find({ batchId, unitId })
        .sort({ attempt: 1 })
        .session(session)
        .lean();
      const last = history.at(-1);
      if (last?.result === QC_RESULTS.PASS) throw conflict(`Unit ${unitId} has already passed`);
      if (last?.result === QC_RESULTS.SCRAP) throw conflict(`Unit ${unitId} was scrapped`);
      const fails = history.filter((h) => h.result === QC_RESULTS.REWORK).length;

      const { checks, ok, failed } = evaluateUnit(product, values);
      const result = decideResult(ok, fails);
      const costPaise = result === QC_RESULTS.SCRAP ? (product.pricePaise ?? 0) : 0;
      [created] = await QcInspection.create(
        [
          {
            plantId: batch.plantId,
            clientId,
            batchId,
            batchCode: batch.code,
            orderId: batch.orderId,
            lineId: batch.lineId,
            productId: batch.productId,
            productType: batch.productType,
            unitId,
            attempt: history.length + 1,
            checks,
            failed,
            result,
            costPaise,
            notes,
            inspectedAt,
            inspectorId: req.user.id,
            source,
          },
        ],
        { session },
      );
      // Count a unit as inspected once; its rework and scrap are counted per result.
      await Batch.updateOne(
        { _id: batch._id },
        {
          $inc: {
            'qc.inspected': history.length === 0 ? 1 : 0,
            [INC[result]]: 1,
            'qc.scrapCostPaise': costPaise,
          },
        },
        { session },
      );
    });
  } catch (err) {
    // Two stations raced on the same unit and attempt: the unique index refused the second.
    if (err?.code === 11000) {
      const same = await QcInspection.findOne({ clientId, batchId }).lean();
      if (same)
        return {
          status: 'duplicate',
          inspection: same,
          batch: await Batch.findById(batchId).lean(),
        };
      throw conflict(`Unit ${unitId} was just inspected at another station; reload`);
    }
    throw err;
  }
  if (created?.duplicate) {
    return { status: 'duplicate', inspection: created.duplicate, batch };
  }
  const fresh = await Batch.findById(batchId).lean();
  // The inspector's name travels with the live event and the response.
  const inspection = {
    ...created.toObject(),
    inspectorId: { _id: req.user.id, name: req.user.name },
  };
  const { batch: after, rate } = await afterInspection(fresh, inspection);
  return { status: 'created', inspection, batch: after, rate };
}

/**
 * Sync an offline queue: inspections in the order they were made, each on its own, so one
 * refused unit does not block the rest. Replays are reported as duplicates.
 */
export async function syncInspections(req, inspections) {
  const ordered = [...inspections].sort((a, b) => a.inspectedAt - b.inspectedAt);
  const results = [];
  for (const input of ordered) {
    try {
      const r = await recordInspection(req, input, { source: 'sync' });
      results.push({
        clientId: input.clientId,
        status: r.status,
        inspection: toInspectionDto(r.inspection),
      });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ clientId: input.clientId, status: 'rejected', error: err.message });
    }
  }
  return results;
}

/** Lift a batch's QC hold (the cause was dealt with). */
export async function releaseHold(req, batchId) {
  const batch = await Batch.scoped(req.plantScope).findById(batchId).lean();
  if (!batch) throw notFound('Batch not found');
  if (!batch.qc?.hold) throw conflict('This batch is not on hold');
  await Batch.updateOne({ _id: batch._id }, { $set: { 'qc.hold': false } });
  const fresh = await Batch.findById(batch._id).lean();
  publishToPlant(batch.plantId, SOCKET_EVENTS.QC_REJECT_RATE, {
    batchId: String(batch._id),
    batchCode: batch.code,
    lineId: String(batch.lineId),
    rate: await batchRejectRate(batch._id),
    limit: QC_REJECT_LIMIT,
    qc: toBatchDto(fresh).qc,
    hold: false,
  });
  return fresh;
}

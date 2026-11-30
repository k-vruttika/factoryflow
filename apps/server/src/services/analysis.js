import mongoose from 'mongoose';
import { SOCKET_EVENTS, describeShift } from '@factoryflow/shared';
import { BottleneckShift, QcInspection, WorkOrder, toShiftDto } from '../models/index.js';
import { publishToPlant } from '../realtime/bus.js';

/** Live events for the first shifts only; clients reload the full list after `detected`. */
const MAX_LIVE_SHIFTS = 50;
const SHIFT_CHUNK = 1000;

const isObjectId = (id) => typeof id === 'string' && mongoose.isValidObjectId(id);
const round = (v) => Math.round(v * 1000) / 1000;
const roundCauses = (c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, round(v)]));

/** Station id → { id, code, name } of a run's config. */
export const machinesOf = (config) =>
  new Map((config?.stations ?? []).map((s) => [s.id, { id: s.id, code: s.code, name: s.name }]));

/** The record behind a shift (polymorphic sourceRef). */
function sourceOf(shift, config, machines) {
  const ev = shift.evidence;
  const machineRef = (id) => ({
    model: 'Machine',
    id: isObjectId(id) ? id : null,
    label: [machines.get(id)?.code, machines.get(id)?.name].filter(Boolean).join(' ') || id,
  });
  if (shift.cause === 'changeover' && ev?.type === 'changeover') {
    const batch = config?.batches?.[ev.toBatch];
    // A batch from a line's production schedule links to the batch record itself.
    if (batch && isObjectId(batch.batchId)) {
      return {
        model: 'Batch',
        id: batch.batchId,
        label: `Batch ${batch.name}`,
      };
    }
    if (batch) {
      return {
        model: 'Product',
        id: isObjectId(batch.productId) ? batch.productId : null,
        label: `Batch ${ev.toBatch + 1}: ${batch.name}`,
      };
    }
  }
  if (shift.cause === 'rework' && ev?.type === 'rework') return machineRef(ev.fromMachineId);
  // Breakdown and normal processing: the bottleneck machine itself.
  return machineRef(shift.toId);
}

/** bottleneckShifts documents of a run from the detection of its stored replication. */
export function buildShiftDocs(run, bottleneck) {
  const machines = machinesOf(run.config);
  const ref = (id) => machines.get(id) ?? { id, code: null, name: null };
  return (bottleneck?.shifts ?? []).map((s, i) => ({
    plantId: run.plantId,
    lineId: run.lineId,
    runId: run._id,
    scenarioId: run.scenarioId,
    scenarioName: run.scenarioName,
    seq: i + 1,
    sec: round(s.t),
    from: ref(s.fromId),
    to: ref(s.toId),
    cause: s.cause,
    causeShare: round(s.causeShare),
    causes: roundCauses(s.causes),
    durationSec: round(s.durationSec),
    overlapSec: round(s.overlapSec ?? 0),
    evidence: s.evidence,
    source: sourceOf(s, run.config, machines),
    summary: describeShift(s, machines),
  }));
}

/** The bottleneck summary stored on the run (intervals of replication 0, per-machine shares). */
export function runBottleneckSummary(run, bottleneck) {
  const machines = machinesOf(run.config);
  return {
    replications: bottleneck.replications,
    primaryId: bottleneck.primaryId,
    shiftCount: bottleneck.shifts.length,
    machines: bottleneck.machines.map((m) => ({
      id: m.id,
      code: m.code ?? machines.get(m.id)?.code ?? null,
      name: m.name ?? machines.get(m.id)?.name ?? null,
      bottleneckSec: round(m.bottleneckSec),
      share: round(m.share),
      causes: roundCauses(m.causes),
      primaryIn: m.primaryIn,
      shareCi: m.shareCi,
    })),
    intervals: bottleneck.intervals.map((iv) => ({
      machineId: iv.machineId,
      start: round(iv.start),
      end: round(iv.end),
      cause: iv.cause,
      causeShare: round(iv.causeShare),
      causes: roundCauses(iv.causes),
    })),
  };
}

/**
 * Link shifts to the plant's real records where they exist (module 06 sourceRef): a breakdown
 * to the latest breakdown work order of that machine (module 16), a rework load to the latest
 * failed QC inspection on the line (module 15). Without such a record the machine stays.
 */
export async function linkRecords(run, docs) {
  const breakdownIds = [
    ...new Set(docs.filter((d) => d.cause === 'breakdown').map((d) => d.to.id)),
  ].filter(isObjectId);
  const [orders, inspection] = await Promise.all([
    breakdownIds.length
      ? WorkOrder.find(
          { plantId: run.plantId, kind: 'breakdown', machineId: { $in: breakdownIds } },
          { code: 1, title: 1, machineId: 1 },
        )
          .sort({ createdAt: -1 })
          .lean()
      : [],
    docs.some((d) => d.cause === 'rework')
      ? QcInspection.findOne(
          { plantId: run.plantId, lineId: run.lineId, result: { $ne: 'pass' } },
          { batchCode: 1, unitId: 1, failed: 1 },
        )
          .sort({ inspectedAt: -1 })
          .lean()
      : null,
  ]);
  const latestOrder = new Map();
  for (const o of orders) {
    if (!latestOrder.has(String(o.machineId))) latestOrder.set(String(o.machineId), o);
  }
  return docs.map((d) => {
    const order = d.cause === 'breakdown' ? latestOrder.get(d.to.id) : null;
    if (order) {
      return {
        ...d,
        source: { model: 'WorkOrder', id: order._id, label: `${order.code} ${order.title}` },
      };
    }
    if (d.cause === 'rework' && inspection) {
      return {
        ...d,
        source: {
          model: 'QcInspection',
          id: inspection._id,
          label: `QC ${inspection.batchCode} unit ${inspection.unitId}: ${inspection.failed.join(', ') || 'failed'}`,
        },
      };
    }
    return d;
  });
}

export async function replaceShifts(runId, docs) {
  await BottleneckShift.deleteMany({ runId });
  for (let i = 0; i < docs.length; i += SHIFT_CHUNK) {
    await BottleneckShift.insertMany(docs.slice(i, i + SHIFT_CHUNK), { ordered: true });
  }
}

/** Tell the plant: one `bottleneck:shift` per shift (the first ones), then `detected`. */
export async function announceShifts(run, summary) {
  const shifts = await BottleneckShift.find({ runId: run._id })
    .sort({ sec: 1 })
    .limit(MAX_LIVE_SHIFTS)
    .lean();
  for (const s of shifts) {
    publishToPlant(run.plantId, SOCKET_EVENTS.BOTTLENECK_SHIFT, toShiftDto(s));
  }
  publishToPlant(run.plantId, SOCKET_EVENTS.BOTTLENECK_DETECTED, {
    runId: String(run._id),
    lineId: String(run.lineId),
    primaryId: summary.primaryId,
    shiftCount: summary.shiftCount,
  });
}

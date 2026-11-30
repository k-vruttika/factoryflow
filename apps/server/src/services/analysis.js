import mongoose from 'mongoose';
import { SOCKET_EVENTS, describeShift } from '@factoryflow/shared';
import { BottleneckShift, toShiftDto } from '../models/index.js';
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
  // TODO(module 16, maintenance): link a breakdown to its auto-created work order.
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

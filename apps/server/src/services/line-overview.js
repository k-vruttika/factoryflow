import { MACHINE_STATUSES, WORK_ORDER_STATUSES } from '@factoryflow/shared';
import { Line, Machine, SimulationRun, WorkOrder } from '../models/index.js';

const OPEN = [
  WORK_ORDER_STATUSES.OPEN,
  WORK_ORDER_STATUSES.ASSIGNED,
  WORK_ORDER_STATUSES.IN_PROGRESS,
];

/**
 * The disruption (rework, changeover, breakdown) that cost the bottleneck most; process only
 * when nothing disrupted it. Null without data.
 */
function mainCause(causes) {
  const ranked = Object.entries(causes ?? {})
    .filter(([, sec]) => sec > 0)
    .sort((a, b) => b[1] - a[1]);
  return (ranked.find(([cause]) => cause !== 'process') ?? ranked[0])?.[0] ?? null;
}

/**
 * One row per line of the plant scope (status from machine states, open work orders, the latest
 * finished run's throughput and its primary bottleneck), ordered by name.
 */
export async function lineOverview(scope) {
  const lines = await Line.scoped(scope)
    .find({}, { name: 1, description: 1 })
    .sort({ name: 1 })
    .lean();
  const ids = lines.map((l) => l._id);
  const [machines, openOrders, runs] = await Promise.all([
    Machine.find({ lineId: { $in: ids } }, { lineId: 1, code: 1, name: 1, state: 1 }).lean(),
    WorkOrder.aggregate([
      { $match: { lineId: { $in: ids }, status: { $in: OPEN } } },
      { $group: { _id: '$lineId', n: { $sum: 1 } } },
    ]),
    SimulationRun.aggregate([
      { $match: { lineId: { $in: ids }, status: 'succeeded' } },
      { $sort: { finishedAt: -1 } },
      {
        $group: {
          _id: '$lineId',
          id: { $first: '$_id' },
          finishedAt: { $first: '$finishedAt' },
          kpis: { $first: '$kpis' },
          bottleneck: { $first: '$bottleneck' },
        },
      },
    ]),
  ]);
  const openBy = new Map(openOrders.map((o) => [String(o._id), o.n]));
  const runBy = new Map(runs.map((r) => [String(r._id), r]));

  return lines.map((line) => {
    const key = String(line._id);
    const own = machines.filter((m) => String(m.lineId) === key);
    const down = own.filter((m) => m.state?.status === MACHINE_STATUSES.DOWN);
    const inMaintenance = own.some((m) => m.state?.status === MACHINE_STATUSES.MAINTENANCE);
    const run = runBy.get(key);
    const primary = run?.bottleneck?.machines?.find((m) => m.id === run.bottleneck.primaryId);
    return {
      id: key,
      name: line.name,
      description: line.description ?? '',
      machineCount: own.length,
      status: down.length ? 'down' : inMaintenance ? 'degraded' : 'running',
      machinesDown: down.map((m) => ({ id: String(m._id), code: m.code, name: m.name })),
      openWorkOrders: openBy.get(key) ?? 0,
      run: run
        ? {
            id: String(run.id),
            finishedAt: run.finishedAt ? new Date(run.finishedAt).toISOString() : null,
            throughputPerHour: run.kpis?.throughputPerHour ?? null,
            output: run.kpis?.output ?? null,
          }
        : null,
      bottleneck: primary
        ? {
            machineId: primary.id,
            code: primary.code,
            name: primary.name,
            share: primary.share ?? null,
            cause: mainCause(primary.causes),
          }
        : null,
    };
  });
}

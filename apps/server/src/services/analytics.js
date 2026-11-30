import mongoose from 'mongoose';
import { addDays, dayToDate, oeeFromSums } from '@factoryflow/shared';
import { ProductionLog } from '../models/index.js';

const { ObjectId } = mongoose.Types;

/** Shift OEE classes for the distribution ($bucket); the last edge includes 100%. */
export const OEE_BUCKETS = [0, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 1.000001];

const SUMS = {
  plannedMin: { $sum: '$plannedMin' },
  runMin: { $sum: '$runMin' },
  downtimeMin: { $sum: '$downtimeMin' },
  idealCount: { $sum: '$idealCount' },
  totalCount: { $sum: '$totalCount' },
  goodCount: { $sum: '$goodCount' },
  shifts: { $sum: 1 },
};
const ROLLING = (field) => ({ $sum: `$${field}`, window: { range: [-6, 'current'], unit: 'day' } });

const figures = (s) => ({
  shifts: s?.shifts ?? 0,
  plannedMin: s?.plannedMin ?? 0,
  runMin: s?.runMin ?? 0,
  downtimeMin: s?.downtimeMin ?? 0,
  totalCount: s?.totalCount ?? 0,
  goodCount: s?.goodCount ?? 0,
  ...oeeFromSums(s ?? {}),
});

/** The $match of a scope, period and optional line; ids cast for the aggregation. */
function matchOf(scope, { lineId, plantId }, fromDate, toDate) {
  const clause = scope.clause('plantId', plantId);
  return {
    ...(clause.plantId && { plantId: new ObjectId(clause.plantId) }),
    ...(lineId && { lineId: new ObjectId(lineId) }),
    date: { $gte: fromDate, $lte: toDate },
  };
}

/**
 * OEE of a period (module 12) in one aggregation:
 * - $facet runs every view over the same matched shifts;
 * - $lookup brings in line names for the per-line view;
 * - $setWindowFields gives the rolling 7-day OEE (the 6 days before the period are matched
 *   too, so the first days of the period have a full window) and the Pareto's running share;
 * - $bucket sorts the shifts into OEE classes.
 * Ratios are computed from sums (oeeFromSums), so long shifts weigh more than short ones.
 */
export async function oeeSummary(scope, query) {
  const from = dayToDate(query.from);
  const to = dayToDate(query.to);
  const inPeriod = { $match: { date: { $gte: from } } };
  const [result] = await ProductionLog.aggregate([
    { $match: matchOf(scope, query, dayToDate(addDays(query.from, -6)), to) },
    {
      $facet: {
        totals: [inPeriod, { $group: { _id: null, ...SUMS } }],
        byShift: [inPeriod, { $group: { _id: '$shift', ...SUMS } }, { $sort: { _id: 1 } }],
        byLine: [
          inPeriod,
          { $group: { _id: '$lineId', ...SUMS } },
          {
            $lookup: {
              from: 'lines',
              localField: '_id',
              foreignField: '_id',
              pipeline: [{ $project: { name: 1 } }],
              as: 'line',
            },
          },
          { $set: { name: { $first: '$line.name' } } },
          { $project: { line: 0 } },
          { $sort: { name: 1 } },
        ],
        byDay: [
          { $group: { _id: '$date', ...SUMS } },
          {
            $setWindowFields: {
              sortBy: { _id: 1 },
              output: {
                rPlanned: ROLLING('plannedMin'),
                rRun: ROLLING('runMin'),
                rIdeal: ROLLING('idealCount'),
                rTotal: ROLLING('totalCount'),
                rGood: ROLLING('goodCount'),
              },
            },
          },
          { $match: { _id: { $gte: from } } },
          { $sort: { _id: 1 } },
        ],
        downtime: [
          inPeriod,
          { $unwind: '$downtime' },
          {
            $group: {
              _id: '$downtime.reason',
              minutes: { $sum: '$downtime.minutes' },
              events: { $sum: 1 },
            },
          },
          { $sort: { minutes: -1, _id: 1 } },
        ],
        rejects: [
          inPeriod,
          { $unwind: '$rejects' },
          { $group: { _id: '$rejects.reason', count: { $sum: '$rejects.count' } } },
          {
            $setWindowFields: {
              sortBy: { count: -1, _id: 1 },
              output: {
                cumulative: { $sum: '$count', window: { documents: ['unbounded', 'current'] } },
                all: { $sum: '$count', window: { documents: ['unbounded', 'unbounded'] } },
              },
            },
          },
          { $sort: { count: -1, _id: 1 } },
        ],
        distribution: [
          inPeriod,
          {
            $bucket: {
              groupBy: '$oee',
              boundaries: OEE_BUCKETS,
              default: 'other',
              output: { shifts: { $sum: 1 } },
            },
          },
        ],
        worst: [
          inPeriod,
          { $sort: { oee: 1, date: 1 } },
          { $limit: 5 },
          {
            $project: {
              day: 1,
              shift: 1,
              lineName: 1,
              oee: 1,
              availability: 1,
              performance: 1,
              quality: 1,
              downtimeMin: 1,
            },
          },
        ],
      },
    },
  ]);

  const counts = new Map(result.distribution.map((b) => [b._id, b.shifts]));
  return {
    from: query.from,
    to: query.to,
    lineId: query.lineId ?? null,
    totals: figures(result.totals[0]),
    byShift: result.byShift.map((s) => ({ shift: s._id, ...figures(s) })),
    byLine: result.byLine.map((l) => ({
      lineId: String(l._id),
      name: l.name ?? '?',
      ...figures(l),
    })),
    byDay: result.byDay.map((d) => ({
      day: d._id.toISOString().slice(0, 10),
      ...figures(d),
      rollingOee: oeeFromSums({
        plannedMin: d.rPlanned,
        runMin: d.rRun,
        idealCount: d.rIdeal,
        totalCount: d.rTotal,
        goodCount: d.rGood,
      }).oee,
    })),
    downtime: result.downtime.map((d) => ({ reason: d._id, minutes: d.minutes, events: d.events })),
    rejects: result.rejects.map((r) => ({
      reason: r._id,
      count: r.count,
      share: r.all ? r.count / r.all : 0,
      cumulativeShare: r.all ? r.cumulative / r.all : 0,
    })),
    distribution: OEE_BUCKETS.slice(0, -1).map((min, i) => ({
      min,
      max: Math.min(1, OEE_BUCKETS[i + 1]),
      shifts: counts.get(min) ?? 0,
    })),
    worst: result.worst.map((w) => ({
      id: String(w._id),
      day: w.day,
      shift: w.shift,
      lineName: w.lineName,
      oee: w.oee,
      availability: w.availability,
      performance: w.performance,
      quality: w.quality,
      downtimeMin: w.downtimeMin,
    })),
  };
}

/** Totals of the period just before (same length), for the "vs previous" figures. */
export async function previousTotals(scope, query) {
  const days = (dayToDate(query.to) - dayToDate(query.from)) / 86_400_000 + 1;
  const from = dayToDate(addDays(query.from, -days));
  const to = dayToDate(addDays(query.from, -1));
  const [s] = await ProductionLog.aggregate([
    { $match: matchOf(scope, query, from, to) },
    { $group: { _id: null, ...SUMS } },
  ]);
  return s ? figures(s) : null;
}

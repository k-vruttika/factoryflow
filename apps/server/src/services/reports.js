import {
  OEE_WORLD_CLASS,
  REPORT_TYPE_LABELS,
  ROLES,
  USER_STATUSES,
  addDays,
  dayToDate,
  localDay,
} from '@factoryflow/shared';
import { badRequest, notFound } from '../errors.js';
import { putFile } from '../lib/gridfs.js';
import { createPlantScope } from '../lib/plant-scope.js';
import {
  Line,
  Plant,
  ProductionLog,
  Report,
  User,
  WorkOrder,
  toProductionLogDto,
  toReportDto,
} from '../models/index.js';
import { oeeSummary, previousTotals } from './analytics.js';
import { maintenanceXlsx, maintenancePdf, oeePdf, oeeXlsx } from './report-files.js';

/** GridFS bucket holding report files (SYNOPSIS 10.1: reports, file in GridFS). */
export const REPORTS_BUCKET = 'reports';

const CONTENT_TYPES = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

let mailer = null;
let appUrl = '';
let log = null;

/** Set once at start-up: the weekly report is emailed through this mailer. */
export function configureReports({ mailer: m, config, logger }) {
  mailer = m;
  appUrl = config?.APP_URL ?? '';
  log = logger ?? null;
}

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

async function maintenanceData(plantId, { from, to, lineId }) {
  const start = dayToDate(from);
  const end = dayToDate(addDays(to, 1));
  const wos = await WorkOrder.find({
    plantId,
    ...(lineId && { lineId }),
    createdAt: { $gte: start, $lt: end },
  })
    .sort({ createdAt: 1 })
    .lean();
  const breakdowns = wos.filter((w) => w.kind === 'breakdown');
  const repaired = breakdowns.filter((w) => w.status === 'done' && w.downtimeMin !== null);
  const byMachine = new Map();
  for (const w of breakdowns) {
    const key = `${w.machineCode ?? ''} ${w.machineName ?? ''}`.trim();
    const m = byMachine.get(key) ?? { machine: key, breakdowns: 0, downtimeMin: 0 };
    m.breakdowns += 1;
    m.downtimeMin += w.downtimeMin ?? 0;
    byMachine.set(key, m);
  }
  return {
    stats: {
      opened: wos.length,
      done: wos.filter((w) => w.status === 'done').length,
      breakdowns: breakdowns.length,
      downtimeMin: breakdowns.reduce((a, w) => a + (w.downtimeMin ?? 0), 0),
      mttrMin: repaired.length
        ? repaired.reduce((a, w) => a + w.downtimeMin, 0) / repaired.length
        : null,
      byMachine: [...byMachine.values()].sort((a, b) => b.downtimeMin - a.downtimeMin),
    },
    workOrders: wos.map((w) => ({
      code: w.code,
      kind: w.kind,
      priority: w.priority,
      machine: `${w.machineCode ?? ''} ${w.machineName ?? ''}`.trim(),
      title: w.title,
      status: w.status,
      createdAt: w.createdAt,
      doneAt: w.doneAt,
      downtimeMin: w.downtimeMin ?? null,
      resolution: w.resolution ?? '',
    })),
  };
}

async function oeeData(scope, query) {
  const [summary, previous, logs] = await Promise.all([
    oeeSummary(scope, query),
    previousTotals(scope, query),
    ProductionLog.find({
      plantId: query.plantId,
      ...(query.lineId && { lineId: query.lineId }),
      date: { $gte: dayToDate(query.from), $lte: dayToDate(query.to) },
    })
      .sort({ date: 1, shift: 1 })
      .lean(),
  ]);
  return { summary, previous, logs: logs.map(toProductionLogDto), target: OEE_WORLD_CLASS };
}

/**
 * Build a report file and store it (GridFS + a reports document). Used by POST /reports and
 * by the weekly job. Returns the document and the file, so the job can attach it to an email.
 */
export async function generateReport(
  scope,
  { type, format, from, to, lineId = null, plantId },
  { actorId = null, source = 'manual' } = {},
) {
  const ownerId = scope.assign(plantId);
  const plant = await Plant.findById(ownerId, { name: 1 }).lean();
  if (!plant) throw notFound('Plant not found');
  let line = null;
  if (lineId) {
    line = await Line.scoped(scope, { plantId: ownerId }).findById(lineId, { name: 1 }).lean();
    if (!line) throw badRequest('Unknown line', [{ path: ['lineId'], message: 'Line not found' }]);
  }
  const label = REPORT_TYPE_LABELS[type];
  const title = `${label}, ${line?.name ?? plant.name}, ${from} to ${to}`;
  const base = {
    title: `${label} report`,
    subtitle: `${plant.name} · ${line?.name ?? 'All lines'} · ${from} to ${to}`,
    plantName: plant.name,
    lineName: line?.name ?? null,
    from,
    to,
    generatedAt: new Date(),
  };
  const query = { from, to, lineId: lineId ?? undefined, plantId: ownerId };
  let buffer;
  if (type === 'oee') {
    const data = { ...base, ...(await oeeData(scope, query)) };
    buffer = format === 'pdf' ? await oeePdf(data) : await oeeXlsx(data);
  } else {
    const data = { ...base, ...(await maintenanceData(ownerId, query)) };
    buffer = format === 'pdf' ? await maintenancePdf(data) : await maintenanceXlsx(data);
  }
  const fileName = `${slug(`${type} ${line?.name ?? plant.name} ${from} to ${to}`)}.${format}`;
  const contentType = CONTENT_TYPES[format];
  const fileId = await putFile(REPORTS_BUCKET, buffer, {
    filename: fileName,
    contentType,
    metadata: { plantId: String(ownerId), type },
  });
  const report = await Report.create({
    plantId: ownerId,
    type,
    format,
    title,
    from,
    to,
    lineId: line?._id ?? null,
    lineName: line?.name ?? null,
    fileId,
    fileName,
    contentType,
    size: buffer.length,
    source,
    createdBy: actorId,
  });
  return { report, buffer };
}

/** The 7 full plant-local days before `now`. */
export function lastWeek(timeZone, now = new Date()) {
  const to = addDays(localDay(now, timeZone), -1);
  return { from: addDays(to, -6), to };
}

/**
 * The weekly report (module 18): every plant with production in the last 7 days gets the OEE
 * report as PDF and Excel, emailed to its active plant managers. Run by the Agenda job
 * `reports.weekly` on Monday mornings, or on demand.
 */
export async function sendWeeklyReports({ plantId = null, now = new Date() } = {}) {
  const plants = await Plant.find(plantId ? { _id: plantId } : {}, {
    name: 1,
    timezone: 1,
  }).lean();
  const sent = [];
  for (const plant of plants) {
    const period = lastWeek(plant.timezone ?? 'UTC', now);
    const logged = await ProductionLog.exists({
      plantId: plant._id,
      date: { $gte: dayToDate(period.from), $lte: dayToDate(period.to) },
    });
    if (!logged) continue;
    const scope = createPlantScope({ role: ROLES.PLANT_MANAGER, plantId: plant._id });
    const managers = await User.find(
      { plantId: plant._id, role: ROLES.PLANT_MANAGER, status: USER_STATUSES.ACTIVE },
      { email: 1, name: 1 },
    ).lean();
    const files = [];
    for (const format of ['pdf', 'xlsx']) {
      files.push(
        await generateReport(scope, { type: 'oee', format, ...period }, { source: 'schedule' }),
      );
    }
    const summary = [
      `The weekly OEE report for ${plant.name}, ${period.from} to ${period.to}, is attached as PDF and Excel.`,
    ];
    const emailed = [];
    for (const m of managers) {
      try {
        await mailer?.sendReport({
          to: m.email,
          name: m.name,
          subject: `Weekly OEE report: ${plant.name}, ${period.from} to ${period.to}`,
          summary,
          link: `${appUrl}/reports`,
          attachments: files.map(({ report, buffer }) => ({
            filename: report.fileName,
            content: buffer,
            contentType: report.contentType,
          })),
        });
        emailed.push(m.email);
      } catch (err) {
        log?.error({ err, to: m.email }, 'weekly report email failed');
      }
    }
    if (mailer) {
      await Report.updateMany(
        { _id: { $in: files.map((f) => f.report._id) } },
        { $set: { emailedTo: emailed } },
      );
    }
    sent.push({
      plantId: String(plant._id),
      period,
      reports: files.map((f) => toReportDto({ ...f.report.toObject(), emailedTo: emailed })),
      emailedTo: emailed,
    });
  }
  return sent;
}

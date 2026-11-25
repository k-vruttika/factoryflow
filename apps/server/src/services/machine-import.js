import mongoose from 'mongoose';
import {
  IMPORT_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_REQUIRED_COLUMNS,
  LINE_LIMITS,
  MACHINE_TYPE_LABELS,
  MACHINE_TYPE_VALUES,
  defaultMachine,
  machineInputSchema,
  parseCycleTime,
} from '@factoryflow/shared';
import { badRequest } from '../errors.js';
import { parseCsv } from '../lib/csv.js';

/** CSV column for each machine field path, so errors name the column the person typed in. */
const COLUMN_OF = {
  code: 'code',
  name: 'name',
  type: 'type',
  speed: 'speed',
  cycleTime: 'cycle_time',
  mtbfMin: 'mtbf_min',
  mttrMin: 'mttr_min',
  'changeover.sameTypeMin': 'changeover_same_min',
  'changeover.crossTypeMin': 'changeover_cross_min',
  rejectRate: 'reject_rate_pct',
};

const normaliseHeader = (h) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

/** "QC Inspection", "qc_inspection" and "qcInspection" all mean qcInspection. */
const TYPE_ALIASES = new Map(
  MACHINE_TYPE_VALUES.flatMap((t) => [
    [t.toLowerCase(), t],
    [MACHINE_TYPE_LABELS[t].toLowerCase().replace(/[\s_-]+/g, ''), t],
  ]),
);
const parseType = (v) =>
  TYPE_ALIASES.get(
    v
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, ''),
  ) ?? v.trim();

/** Empty cell -> fallback; otherwise a number (NaN when not numeric, which Zod reports). */
const numberOr = (cell, fallback) => {
  const v = (cell ?? '').trim();
  if (v === '') return fallback;
  return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : Number.NaN;
};

function rowToMachine(get) {
  const errors = [];
  const type = parseType(get('type') ?? '');
  const base = defaultMachine(MACHINE_TYPE_VALUES.includes(type) ? type : 'filler');
  let cycleTime = base.cycleTime;
  const ct = (get('cycle_time') ?? '').trim();
  if (ct) {
    cycleTime = parseCycleTime(ct);
    if (!cycleTime || cycleTime.arity !== undefined) {
      errors.push({
        field: 'cycle_time',
        message: cycleTime
          ? `${cycleTime.kind}() takes a different number of values`
          : 'Use a number or a form like normal(2.5, 0.3)',
      });
      cycleTime = base.cycleTime;
    }
  }
  const pct = numberOr(get('reject_rate_pct'), base.rejectRate * 100);
  const machine = {
    code: (get('code') ?? '').trim().toUpperCase(),
    name: (get('name') ?? '').trim() || MACHINE_TYPE_LABELS[type] || base.name,
    type,
    speed: numberOr(get('speed'), base.speed),
    cycleTime,
    mtbfMin: numberOr(get('mtbf_min'), base.mtbfMin),
    mttrMin: numberOr(get('mttr_min'), base.mttrMin),
    changeover: {
      sameTypeMin: numberOr(get('changeover_same_min'), base.changeover.sameTypeMin),
      crossTypeMin: numberOr(get('changeover_cross_min'), base.changeover.crossTypeMin),
    },
    rejectRate: Number.isNaN(pct) ? pct : Math.round(pct * 1000) / 100_000,
  };
  const parsed = machineInputSchema.safeParse(machine);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.join('.');
      const key = Object.keys(COLUMN_OF).find((k) => path === k || path.startsWith(`${k}.`));
      const field = COLUMN_OF[key] ?? path;
      // reject_rate_pct is entered as a percentage; translate the fraction bound back.
      const message =
        field === 'reject_rate_pct' && issue.code === 'too_big' ? 'At most 100' : issue.message;
      if (!errors.some((e) => e.field === field)) errors.push({ field, message });
    }
  }
  return { machine: parsed.success ? parsed.data : machine, errors };
}

/**
 * Parse and validate a machines CSV against a line. Never writes. Header problems (missing or
 * unknown columns, too many rows) are a 400; row problems are reported per row.
 * Returns { report, machines } where machines are the valid rows' values in file order.
 */
export function buildImportReport(csvText, existingMachines) {
  let records;
  try {
    records = parseCsv(csvText);
  } catch (err) {
    throw badRequest(err.message);
  }
  if (records.length === 0) throw badRequest('The CSV is empty');
  const [header, ...rows] = records;
  const columns = header.cells.map(normaliseHeader);
  const unknown = columns.filter((c) => c && !IMPORT_COLUMNS.includes(c));
  const missing = IMPORT_REQUIRED_COLUMNS.filter((c) => !columns.includes(c));
  if (unknown.length || missing.length) {
    throw badRequest('The CSV header is not valid', {
      missing,
      unknown,
      expected: IMPORT_COLUMNS,
    });
  }
  if (rows.length === 0) throw badRequest('The CSV has a header but no machine rows');
  if (rows.length > IMPORT_MAX_ROWS) {
    throw badRequest(`At most ${IMPORT_MAX_ROWS} machines per import (got ${rows.length})`);
  }

  const existingCodes = new Set(existingMachines.map((m) => m.code));
  const seen = new Map();
  let creates = existingMachines.length;
  const reportRows = [];
  const machines = [];
  for (const { line, cells } of rows) {
    const get = (col) => {
      const i = columns.indexOf(col);
      return i === -1 ? undefined : cells[i];
    };
    const { machine, errors } = rowToMachine(get);
    if (cells.length > columns.length) {
      errors.push({
        field: 'row',
        message: `Has ${cells.length} cells, header has ${columns.length}`,
      });
    }
    if (machine.code && seen.has(machine.code)) {
      errors.push({ field: 'code', message: `Duplicate of line ${seen.get(machine.code)}` });
    }
    if (machine.code) seen.set(machine.code, line);
    const isUpdate = existingCodes.has(machine.code);
    if (!isUpdate && errors.length === 0) {
      creates += 1;
      if (creates > LINE_LIMITS.machines) {
        errors.push({
          field: 'row',
          message: `A line holds at most ${LINE_LIMITS.machines} machines`,
        });
      }
    }
    const action = errors.length ? 'error' : isUpdate ? 'update' : 'create';
    reportRows.push({ row: line, code: machine.code || '', action, errors });
    if (!errors.length) machines.push(machine);
  }
  const count = (a) => reportRows.filter((r) => r.action === a).length;
  const report = {
    valid: count('error') === 0,
    summary: {
      rows: reportRows.length,
      create: count('create'),
      update: count('update'),
      errors: count('error'),
    },
    rows: reportRows,
  };
  return { report, machines };
}

/**
 * Apply valid import rows to a design: rows whose code exists update that machine in place;
 * new codes become machines placed to the right and chained after the end of the flow.
 */
export function applyImport(design, machines, { nextFreeSpot, flowTail }) {
  const byCode = new Map(design.machines.map((m) => [m.code, m]));
  let tail = flowTail(design.layout);
  for (const machine of machines) {
    const existing = byCode.get(machine.code);
    if (existing) {
      Object.assign(existing, machine);
      continue;
    }
    const id = new mongoose.Types.ObjectId().toString();
    const spot = nextFreeSpot(design.layout);
    design.machines.push({ id, ...machine });
    design.layout.nodes.push({ id, kind: 'machine', ...spot });
    if (tail) {
      design.layout.edges.push({
        id: new mongoose.Types.ObjectId().toString(),
        from: tail,
        to: id,
      });
    }
    tail = id;
  }
  return design;
}

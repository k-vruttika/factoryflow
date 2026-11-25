import { ACTIVE_RUN_STATUSES, RUN_KPIS } from '@factoryflow/shared';

export const KPI_BY_KEY = Object.fromEntries(RUN_KPIS.map((k) => [k.key, k]));

const numberFormat = (digits) =>
  new Intl.NumberFormat(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

/** A KPI value in its display unit: utilisation 0.812 -> "81.2". */
export function formatKpi(key, value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const def = KPI_BY_KEY[key] ?? { digits: 2 };
  return numberFormat(def.digits).format(def.percent ? value * 100 : value);
}

/** "± 41" for a confidence interval, or "" when there is none (one replication). */
export function formatHalfWidth(key, ci) {
  if (!ci || ci.halfWidth === null || ci.halfWidth === undefined) return '';
  return `± ${formatKpi(key, ci.halfWidth)}`;
}

/** "95% CI 1 812–1 905 units/h" */
export function formatInterval(key, ci) {
  if (!ci || ci.lo === null) return 'No interval with one replication';
  const def = KPI_BY_KEY[key];
  return `95% CI ${formatKpi(key, ci.lo)}–${formatKpi(key, ci.hi)}${def?.unit ? ` ${def.unit}` : ''}`;
}

export const formatPercent = (fraction, digits = 1) =>
  fraction === null || fraction === undefined ? '—' : `${(fraction * 100).toFixed(digits)}%`;

/** 480 -> "8 h", 90 -> "1 h 30 min", 45 -> "45 min" */
export function formatShift(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h} h ${m} min`;
  return h ? `${h} h` : `${m} min`;
}

/** 1534 -> "1.5 s", 64000 -> "1 min 4 s" */
export function formatDuration(ms) {
  if (ms === null || ms === undefined) return '—';
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

export const isActive = (run) => ACTIVE_RUN_STATUSES.includes(run?.status);

/** A random 32-bit seed. */
export function randomSeed() {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0];
}

/** A key that makes one click of Run idempotent (8-100 letters, digits, - or _). */
export const newIdempotencyKey = () =>
  globalThis.crypto.randomUUID?.() ?? `run-${Date.now()}-${randomSeed().toString(36)}`;

export const SHIFT_PRESETS = [
  { minutes: 240, label: '4 h (half shift)' },
  { minutes: 480, label: '8 h (one shift)' },
  { minutes: 720, label: '12 h' },
  { minutes: 1440, label: '24 h (three shifts)' },
];

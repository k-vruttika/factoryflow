import { NavLink } from 'react-router-dom';
import { RUN_STATUS_LABELS } from '@factoryflow/shared';
import { StatusChip } from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { formatHalfWidth, formatInterval, formatKpi, KPI_BY_KEY } from './format.js';

const CHIP = {
  queued: 'idle',
  running: 'live',
  succeeded: 'ok',
  failed: 'bottleneck',
  cancelled: 'idle',
};

/** Run status as a chip. Only a running run gets the live dot; a failed one is an alert. */
export function RunStatusChip({ status, className }) {
  return (
    <StatusChip status={CHIP[status] ?? 'idle'} className={className}>
      {RUN_STATUS_LABELS[status] ?? status}
    </StatusChip>
  );
}

/** Replications done out of the total, as an accessible progress bar. */
export function RunProgress({ run, className }) {
  const { completed, total } = run.progress;
  const pct = total ? Math.round((100 * completed) / total) : 0;
  const label =
    run.status === 'queued' ? 'Waiting for a worker' : `Replication ${completed} of ${total}`;
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between text-2xs text-muted">
        <span>{label}</span>
        <span className="font-mono">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Simulation progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
        aria-valuetext={`${completed} of ${total} replications`}
        className="h-2 overflow-hidden rounded-full bg-surface2"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none',
            run.status === 'running' ? 'bg-good' : 'bg-muted',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/** Mean with its 95% half-width, e.g. "1 857 ± 41". */
export function CiValue({ kpi, ci, value, className }) {
  const mean = value ?? ci?.mean;
  const hw = formatHalfWidth(kpi, ci);
  return (
    <span className={cn('font-mono tabular-nums', className)} title={formatInterval(kpi, ci)}>
      {formatKpi(kpi, mean)}
      {hw && <span className="text-muted"> {hw}</span>}
    </span>
  );
}

/** KPI tile with the confidence interval underneath. `compact` fits narrow columns. */
export function KpiCiTile({ kpi, ci, compact = false }) {
  const def = KPI_BY_KEY[kpi];
  return (
    <div className={cn('min-w-0 rounded-md border bg-surface', compact ? 'p-3' : 'p-4')}>
      <p className="text-2xs font-medium uppercase tracking-wider text-muted">{def.label}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
        <span
          className={cn(
            'font-mono font-bold leading-none tabular-nums',
            compact ? 'text-2xl' : 'text-3xl',
          )}
        >
          {formatKpi(kpi, ci?.mean)}
        </span>
        <span className="text-sm text-muted">{def.unit}</span>
      </p>
      <p className="mt-2 font-mono text-2xs text-muted">
        {formatHalfWidth(kpi, ci) || '—'}
        <span className="sr-only">, </span>
        <span className="block">{formatInterval(kpi, ci)}</span>
      </p>
    </div>
  );
}

export const STATE_STYLES = [
  { key: 'process', label: 'Processing', className: 'bg-cause-process' },
  { key: 'rework', label: 'Rework', className: 'bg-cause-rework' },
  { key: 'changeover', label: 'Changeover', className: 'bg-cause-changeover' },
  { key: 'breakdown', label: 'Breakdown', className: 'bg-cause-breakdown' },
  // Waiting states: faint when blocked, empty when starved (the bar's background shows).
  { key: 'blocked', label: 'Blocked', className: 'bg-text/15' },
  { key: 'starved', label: 'Starved', className: 'bg-transparent' },
];

/** Share of the shift a machine spent in each state, as one stacked bar. */
export function StateShareBar({ share, label }) {
  const parts = STATE_STYLES.filter((s) => share[s.key] > 0.0005);
  const text = parts.map((s) => `${s.label} ${(share[s.key] * 100).toFixed(1)}%`).join(', ');
  return (
    <div
      role="img"
      aria-label={`${label}: ${text}`}
      title={text}
      className="flex h-3 w-full min-w-[10rem] overflow-hidden rounded-sm border bg-bg"
    >
      {parts.map((s) => (
        <span key={s.key} className={s.className} style={{ width: `${share[s.key] * 100}%` }} />
      ))}
    </div>
  );
}

export function StateLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted" aria-label="State colours">
      {STATE_STYLES.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn('h-2.5 w-2.5 rounded-sm border', s.className)} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

const NAV = [
  { to: '/simulation-runs', label: 'Run console', end: true },
  { to: '/simulation-runs/scenarios', label: 'Scenarios' },
  { to: '/simulation-runs/compare', label: 'Compare runs' },
];

/** Sub-navigation of the Simulation Runs page. */
export function SimNav() {
  return (
    <nav aria-label="Simulation Runs" className="flex gap-1 border-b">
      {NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            cn(
              '-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              isActive ? 'border-text text-text' : 'border-transparent text-muted hover:text-text',
            )
          }
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

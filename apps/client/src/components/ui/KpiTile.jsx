import { cn } from '../../lib/cn.js';
import { Skeleton } from './Skeleton.jsx';

/**
 * Large-number tile. `bottleneck` adds the live orange glow (only while a run is live).
 * `trend` is a short text such as "+4.2% vs last shift"; `trendTone` "good" tints it lime.
 */
export function KpiTile({
  label,
  value,
  unit,
  trend,
  trendTone,
  bottleneck = false,
  loading = false,
  className,
}) {
  if (loading) {
    return (
      <div className={cn('rounded-md border bg-surface p-4', className)}>
        <Skeleton label={`Loading ${label}`} className="h-20 bg-transparent" />
      </div>
    );
  }
  return (
    <div
      className={cn('rounded-md border bg-surface p-4', bottleneck && 'glow-bottleneck', className)}
    >
      <p className="text-2xs font-medium uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 flex items-baseline gap-1.5">
        <span className="text-4xl font-bold leading-none tabular-nums">{value}</span>
        {unit && <span className="text-sm text-muted">{unit}</span>}
      </p>
      {trend && (
        <p className={cn('mt-2 text-2xs', trendTone === 'good' ? 'text-good' : 'text-muted')}>
          {trend}
        </p>
      )}
    </div>
  );
}

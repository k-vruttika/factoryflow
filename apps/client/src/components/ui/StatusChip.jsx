import { cn } from '../../lib/cn.js';

const dots = {
  live: 'live-dot',
  ok: 'bg-good',
  idle: 'bg-muted',
  bottleneck: 'bg-bottleneck',
  process: 'bg-cause-process',
  rework: 'bg-cause-rework',
  changeover: 'bg-cause-changeover',
  breakdown: 'bg-cause-breakdown',
};

const DEFAULT_LABELS = {
  live: 'Live',
  ok: 'OK',
  idle: 'Idle',
  bottleneck: 'Bottleneck',
  process: 'Processing',
  rework: 'Rework',
  changeover: 'Changeover',
  breakdown: 'Breakdown',
};

/** Dot + label status. The label is always text, so colour is never the only signal. */
export function StatusChip({ status = 'idle', children, className, ...props }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 rounded-full border bg-surface2 px-2.5 py-1 text-2xs font-medium uppercase tracking-wide',
        className,
      )}
      {...props}
    >
      <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', dots[status])} />
      {children ?? DEFAULT_LABELS[status]}
    </span>
  );
}

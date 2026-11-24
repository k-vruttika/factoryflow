import { cn } from '../../lib/cn.js';

/** Placeholder block. Pass `label` on the outermost skeleton of a region to announce loading. */
export function Skeleton({ label, className, ...props }) {
  return (
    <div
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('relative overflow-hidden rounded bg-surface2', className)}
      {...props}
    >
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-border/60 to-transparent motion-reduce:hidden" />
    </div>
  );
}

import { useId } from 'react';
import { cn } from '../../lib/cn.js';

/** Bordered surface with an optional header. `bottleneck` adds the live glow (use only when live). */
export function Panel({
  title,
  subtitle,
  actions,
  bottleneck = false,
  padded = true,
  as: Tag = 'section',
  className,
  children,
  ...props
}) {
  const titleId = useId();
  return (
    <Tag
      aria-labelledby={title ? titleId : undefined}
      className={cn('rounded-md border bg-surface', bottleneck && 'glow-bottleneck', className)}
      {...props}
    >
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
          <div className="min-w-0">
            {title && (
              <h2 id={titleId} className="truncate text-sm font-medium">
                {title}
              </h2>
            )}
            {subtitle && <p className="text-2xs text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(padded && 'p-4')}>{children}</div>
    </Tag>
  );
}

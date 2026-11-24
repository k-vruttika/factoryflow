import { cn } from '../../lib/cn.js';

// Text always uses the primary text colour so contrast passes AA in both themes;
// the tone shows in the border and tint.
export const toneClasses = {
  neutral: 'border-border bg-surface2',
  good: 'border-good/60 bg-good/15',
  bottleneck: 'border-bottleneck/70 bg-bottleneck/15',
  process: 'border-cause-process/60 bg-cause-process/15',
  rework: 'border-cause-rework/60 bg-cause-rework/15',
  changeover: 'border-cause-changeover/60 bg-cause-changeover/15',
  breakdown: 'border-cause-breakdown/60 bg-cause-breakdown/15',
};

export function Badge({ tone = 'neutral', mono = false, className, children, ...props }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 text-2xs font-medium leading-none',
        mono && 'font-mono',
        toneClasses[tone],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

import { forwardRef } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn.js';

// Orange is reserved for the bottleneck and alerts, so the primary button inverts text/bg and
// only the destructive variant uses the alert colour.
export const buttonVariants = {
  primary: 'bg-text text-bg hover:bg-text/85 border-transparent',
  secondary: 'bg-surface2 text-text hover:bg-border border-border',
  ghost: 'bg-transparent text-text hover:bg-surface2 border-transparent',
  danger: 'bg-transparent text-text border-bottleneck hover:bg-bottleneck/15',
};

export const buttonSizes = {
  sm: 'h-8 px-3 text-sm gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-base gap-2',
};

export const Button = forwardRef(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    disabled = false,
    type = 'button',
    className,
    children,
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap rounded border font-medium transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
});

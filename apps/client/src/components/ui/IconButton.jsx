import { forwardRef } from 'react';
import { cn } from '../../lib/cn.js';
import { buttonVariants } from './Button.jsx';

const sizes = { sm: 'h-8 w-8', md: 'h-10 w-10', lg: 'h-12 w-12' };

/** Icon-only button. `label` is required: it is the accessible name. */
export const IconButton = forwardRef(function IconButton(
  { label, variant = 'ghost', size = 'md', type = 'button', className, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded border transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        buttonVariants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});

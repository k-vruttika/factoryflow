import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn.js';
import { buttonSizes, buttonVariants } from './Button.jsx';

/** A router link styled as a Button. */
export function ButtonLink({ variant = 'primary', size = 'md', className, ...props }) {
  return (
    <Link
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap rounded border font-medium transition-colors',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      {...props}
    />
  );
}

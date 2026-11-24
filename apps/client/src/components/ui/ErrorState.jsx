import { TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { Button } from './Button.jsx';

/** Error block (alert colour is allowed here). `details` is shown in mono for codes and request IDs. */
export function ErrorState({
  title = 'Something went wrong',
  message,
  details,
  onRetry,
  className,
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-2 px-4 py-10 text-center',
        className,
      )}
    >
      <TriangleAlert className="h-8 w-8 text-bottleneck" aria-hidden="true" />
      <h3 className="text-base font-medium">{title}</h3>
      {message && <p className="max-w-sm text-sm text-muted">{message}</p>}
      {details && <p className="font-mono text-2xs text-muted">{details}</p>}
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

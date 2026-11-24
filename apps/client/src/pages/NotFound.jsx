import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { EmptyState, Panel } from '../components/ui';
import { buttonSizes, buttonVariants } from '../components/ui/Button.jsx';
import { cn } from '../lib/cn.js';

export default function NotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <Panel>
        <EmptyState
          icon={Compass}
          title="404: nothing lives at this address"
          description="The link may be old, or the page has not been built yet."
          action={
            <Link
              to="/"
              className={cn(
                'inline-flex items-center justify-center rounded border font-medium',
                buttonVariants.primary,
                buttonSizes.md,
              )}
            >
              Back to Command Center
            </Link>
          }
        />
      </Panel>
    </div>
  );
}

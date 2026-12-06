import { getPage } from '../app/pages.js';
import { cn } from '../lib/cn.js';

/**
 * A page's <h1> with the one plain sentence that says what the page is for (`purpose` in
 * app/pages.js) under it. `note` adds a short live hint after that sentence.
 */
export function PageTitle({ pageId, children, className, note }) {
  const purpose = getPage(pageId)?.purpose;
  return (
    <div className="min-w-0">
      <h1 className={cn('text-2xl font-bold', className)}>{children}</h1>
      {purpose && (
        <p className="text-sm text-muted">
          {purpose}
          {note}
        </p>
      )}
    </div>
  );
}

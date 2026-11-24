import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { EmptyState } from './EmptyState.jsx';
import { ErrorState } from './ErrorState.jsx';
import { Skeleton } from './Skeleton.jsx';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function compare(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // empty values always sort last
  if (b == null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

const ariaSort = { asc: 'ascending', desc: 'descending' };

/**
 * Sortable table with loading, empty and error states.
 * columns: [{ key, header, sortable?, accessor?(row), render?(row), align?: 'left'|'right', mono?, nowrap? }]
 * Sorting is client-side and cycles ascending, descending, off. Server-driven sorting
 * (cursor pagination) comes with the first list endpoints.
 */
export function DataTable({
  columns,
  rows,
  getRowId = (row) => row.id,
  caption,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = 'Nothing here yet',
  emptyDescription,
  emptyAction,
  initialSort = null,
  skeletonRows = 5,
  className,
}) {
  const [sort, setSort] = useState(initialSort); // { key, dir } | null

  const sorted = useMemo(() => {
    const column = columns.find((c) => c.key === sort?.key);
    if (!column || !rows) return rows ?? [];
    const read = column.accessor ?? ((row) => row[column.key]);
    const factor = sort.dir === 'desc' ? -1 : 1;
    // Array.prototype.sort is stable, so ties keep their original order.
    return [...rows].sort((a, b) => factor * compare(read(a), read(b)));
  }, [rows, columns, sort]);

  function toggleSort(key) {
    setSort((current) => {
      if (current?.key !== key) return { key, dir: 'asc' };
      return current.dir === 'asc' ? { key, dir: 'desc' } : null;
    });
  }

  if (error) {
    return (
      <ErrorState
        title="Could not load data"
        message={typeof error === 'string' ? error : error.message}
        onRetry={onRetry}
      />
    );
  }

  return (
    // `relative` keeps the absolutely positioned sr-only caption inside the scroll box; without it
    // the caption escapes to the page and makes the whole page scroll sideways on phones.
    <div className={cn('relative overflow-x-auto', className)}>
      <table className="w-full border-collapse text-sm" aria-busy={loading || undefined}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b">
            {columns.map((column) => {
              const active = sort?.key === column.key ? sort.dir : null;
              const SortIcon =
                active === 'asc' ? ArrowUp : active === 'desc' ? ArrowDown : ChevronsUpDown;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={column.sortable ? (ariaSort[active] ?? 'none') : undefined}
                  className={cn(
                    'px-3 py-2 text-2xs font-medium uppercase tracking-wider text-muted',
                    column.align === 'right' ? 'text-right' : 'text-left',
                  )}
                >
                  {column.sortable ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(column.key)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded uppercase tracking-wider hover:text-text',
                        active && 'text-text',
                        column.align === 'right' && 'flex-row-reverse',
                      )}
                    >
                      {column.header}
                      <SortIcon className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: skeletonRows }, (_, i) => (
              <tr key={`sk-${i}`} className="border-b last:border-0" data-testid="skeleton-row">
                {columns.map((column) => (
                  <td key={column.key} className="px-3 py-3">
                    <Skeleton className="h-4 w-full max-w-[10rem]" />
                  </td>
                ))}
              </tr>
            ))}
          {!loading &&
            sorted.map((row) => (
              <tr key={getRowId(row)} className="border-b last:border-0 hover:bg-surface2/60">
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      'px-3 py-2.5',
                      column.align === 'right' && 'text-right tabular-nums',
                      column.mono && 'font-mono text-xs',
                      // Data, IDs, timestamps and action buttons never wrap: the table scrolls instead.
                      (column.mono || column.nowrap || column.align === 'right') &&
                        'whitespace-nowrap',
                    )}
                  >
                    {column.render ? column.render(row) : row[column.key]}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
      {loading && (
        <span className="sr-only" role="status">
          Loading
        </span>
      )}
      {!loading && sorted.length === 0 && (
        <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ScrollText, X } from 'lucide-react';
import { ROLE_LABELS } from '@factoryflow/shared';
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  Panel,
  Skeleton,
} from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../store/api.js';
import { useGetAuditFacetsQuery, useListAuditInfiniteQuery } from '../../store/analyticsApi.js';
import { inputClass } from '../../features/line-designer/parts.jsx';
import { useSetSearchParam } from '../../lib/searchParams.js';

const FILTERS = ['q', 'action', 'entityType', 'userId', 'from', 'to'];

/** A stored before/after value as text: lists joined, objects as indented JSON. */
function show(value) {
  if (value === null || value === undefined || value === '') return null;
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object')) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  return String(value);
}

/** Field by field: before and after, changed fields marked (module 18 diff view). */
export function AuditDiff({ before, after }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (keys.length === 0)
    return <p className="text-sm text-muted">No field values were recorded.</p>;
  return (
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">Changes</caption>
      <thead>
        <tr className="border-b text-left text-2xs uppercase tracking-wider text-muted">
          <th scope="col" className="w-1/4 py-1.5 pr-2 font-medium">
            Field
          </th>
          <th scope="col" className="py-1.5 pr-2 font-medium">
            Before
          </th>
          <th scope="col" className="py-1.5 font-medium">
            After
          </th>
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => {
          const b = show(before?.[k]);
          const a = show(after?.[k]);
          const changed = b !== a;
          return (
            <tr key={k} className="border-b align-top last:border-0">
              <th scope="row" className="py-2 pr-2 text-left font-mono text-2xs font-normal">
                {k}
                {changed && <span className="sr-only"> (changed)</span>}
              </th>
              <td className="py-2 pr-2">
                {b === null ? (
                  <span className="text-muted">–</span>
                ) : (
                  <pre
                    className={cn(
                      'whitespace-pre-wrap break-words font-mono text-2xs',
                      changed && 'text-muted line-through decoration-muted/60',
                    )}
                  >
                    {b}
                  </pre>
                )}
              </td>
              <td className="py-2">
                {a === null ? (
                  <span className="text-muted">–</span>
                ) : (
                  <pre
                    className={cn(
                      'whitespace-pre-wrap break-words font-mono text-2xs',
                      changed && 'rounded-sm bg-surface2 px-1',
                    )}
                  >
                    {a}
                  </pre>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function EntryDrawer({ entry, onClose }) {
  return (
    <Drawer
      open={Boolean(entry)}
      onOpenChange={(o) => !o && onClose()}
      title={entry?.summary || entry?.action || ''}
      className="w-[min(40rem,100vw)]"
    >
      {entry && (
        <div className="space-y-4 overflow-y-auto p-4">
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted">When</dt>
            <dd className="font-mono text-2xs">{formatDateTime(entry.at)}</dd>
            <dt className="text-muted">Who</dt>
            <dd>
              {entry.user ? (
                <>
                  {entry.user.name}{' '}
                  <span className="text-muted">
                    · {ROLE_LABELS[entry.user.role] ?? entry.user.role}
                  </span>
                </>
              ) : (
                'System'
              )}
            </dd>
            <dt className="text-muted">Action</dt>
            <dd className="font-mono text-2xs">{entry.action}</dd>
            <dt className="text-muted">Record</dt>
            <dd className="font-mono text-2xs">
              {entry.entityType}
              {entry.entityId && ` ${entry.entityId}`}
            </dd>
            {entry.plant && (
              <>
                <dt className="text-muted">Plant</dt>
                <dd>{entry.plant.name}</dd>
              </>
            )}
            {entry.requestId && (
              <>
                <dt className="text-muted">Request</dt>
                <dd className="font-mono text-2xs">{entry.requestId}</dd>
              </>
            )}
            {entry.ip && (
              <>
                <dt className="text-muted">IP</dt>
                <dd className="font-mono text-2xs">{entry.ip}</dd>
              </>
            )}
          </dl>
          <section aria-label="Changes">
            <h3 className="mb-2 text-sm font-medium">Changes</h3>
            <AuditDiff before={entry.before} after={entry.after} />
          </section>
        </div>
      )}
    </Drawer>
  );
}

/**
 * /admin/audit: every configuration change, newest first (module 18). Search, filters and
 * the page size go to the server (cursor pagination); "Load more" fetches the next page.
 */
export default function AuditLog() {
  const [params] = useSearchParams();
  const filters = useMemo(
    () => Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])),
    [params],
  );
  const [search, setSearch] = useState(filters.q);
  const [openId, setOpenId] = useState(null);

  const set = useSetSearchParam();

  // Search as you type, a moment after the last key.
  useEffect(() => {
    if (search === filters.q) return undefined;
    const t = setTimeout(() => set('q', search.trim()), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const query = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
  const audit = useListAuditInfiniteQuery({ limit: 50, ...query });
  const facets = useGetAuditFacetsQuery();
  const rows = audit.data?.pages.flatMap((p) => p.data) ?? [];
  const open = rows.find((r) => r.id === openId) ?? null;
  const active = FILTERS.some((k) => filters[k]);
  const showPlant = new Set(rows.map((r) => r.plant?.id ?? 'none')).size > 1;

  const select = (key, label, options) => (
    <label className="flex flex-col gap-1 text-2xs text-muted">
      {label}
      <select
        className={cn(inputClass, 'w-44')}
        value={filters[key]}
        onChange={(e) => set(key, e.target.value)}
      >
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      <Panel>
        <div
          className="flex flex-wrap items-end gap-3"
          role="search"
          aria-label="Filter the audit log"
        >
          <label className="flex flex-col gap-1 text-2xs text-muted">
            Search
            <input
              type="search"
              className={cn(inputClass, 'w-64')}
              placeholder="Words in summaries and actions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {select(
            'action',
            'Action',
            (facets.data?.actions ?? []).map((a) => ({ value: a, label: a })),
          )}
          {select(
            'entityType',
            'Record type',
            (facets.data?.entityTypes ?? []).map((a) => ({ value: a, label: a })),
          )}
          {select(
            'userId',
            'Who',
            (facets.data?.users ?? []).map((u) => ({ value: u.id, label: u.name })),
          )}
          <label className="flex flex-col gap-1 text-2xs text-muted">
            From
            <input
              type="date"
              className={cn(inputClass, 'w-40')}
              value={filters.from}
              onChange={(e) => set('from', e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-2xs text-muted">
            To
            <input
              type="date"
              className={cn(inputClass, 'w-40')}
              value={filters.to}
              onChange={(e) => set('to', e.target.value)}
            />
          </label>
          {active && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                set(null);
              }}
            >
              <X className="h-4 w-4" aria-hidden="true" /> Clear filters
            </Button>
          )}
        </div>
      </Panel>

      <Panel padded={false}>
        {audit.isLoading ? (
          <div className="p-4">
            <Skeleton label="Loading the audit log" className="h-64" />
          </div>
        ) : audit.error ? (
          <ErrorState
            title="Could not load the audit log"
            message={errorMessage(audit.error)}
            onRetry={audit.refetch}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title={active ? 'Nothing matches these filters' : 'No changes recorded yet'}
            description="User, plant, line, product, order, inventory, QC and maintenance changes are recorded here."
          />
        ) : (
          <>
            <DataTable
              caption="Audit log"
              rows={rows}
              columns={[
                {
                  key: 'at',
                  header: 'When',
                  mono: true,
                  nowrap: true,
                  render: (r) => formatDateTime(r.at),
                },
                {
                  key: 'user',
                  header: 'Who',
                  nowrap: true,
                  render: (r) => r.user?.name ?? 'System',
                },
                {
                  key: 'action',
                  header: 'Action',
                  render: (r) => <Badge className="font-mono">{r.action}</Badge>,
                },
                {
                  key: 'summary',
                  header: 'What changed',
                  render: (r) => (
                    <button
                      type="button"
                      className="text-left underline decoration-border underline-offset-4 hover:decoration-text"
                      onClick={() => setOpenId(r.id)}
                    >
                      {r.summary || r.action}
                    </button>
                  ),
                },
                ...(showPlant
                  ? [
                      {
                        key: 'plant',
                        header: 'Plant',
                        render: (r) => r.plant?.name ?? 'All plants',
                      },
                    ]
                  : []),
              ]}
            />
            <div className="flex items-center justify-between border-t px-4 py-2 text-2xs text-muted">
              <span>
                {rows.length} change{rows.length === 1 ? '' : 's'} shown, newest first
              </span>
              {audit.hasNextPage && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => audit.fetchNextPage()}
                  loading={audit.isFetchingNextPage}
                >
                  Load more
                </Button>
              )}
            </div>
          </>
        )}
      </Panel>
      <EntryDrawer entry={open} onClose={() => setOpenId(null)} />
    </div>
  );
}

import { CAUSE_LABELS } from '@factoryflow/shared';
import { Badge, ErrorState, Skeleton, StatusChip } from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import { useGetLineOverviewQuery } from '../../store/factoryApi.js';
import { formatKpi, formatPercent } from '../simulations/format.js';

const STATUS = {
  running: { chip: 'ok', label: 'Running' },
  degraded: { chip: 'idle', label: 'In maintenance' },
  down: { chip: 'bottleneck', label: 'Machine down' },
};

/**
 * The plant at a glance: one compact card per line (status, latest throughput, current
 * bottleneck and its main cause). A card selects its line for the detail below.
 */
export function LinesOverview({ selectedId, onSelect }) {
  const q = useGetLineOverviewQuery(undefined, { pollingInterval: 30_000 });
  if (q.isLoading) {
    return (
      <div className="grid grid-cols-3 gap-3" role="status" aria-label="Loading lines overview">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
    );
  }
  if (q.isError) {
    return (
      <div className="rounded-md border bg-surface p-3">
        <ErrorState title="Could not load the lines overview" message={errorMessage(q.error)} />
      </div>
    );
  }
  const rows = q.data ?? [];
  if (rows.length < 2) return null; // One line: the detail below already says it all.
  return (
    <section aria-label="Lines overview" className="grid grid-cols-3 gap-3">
      {rows.map((row) => {
        const status = STATUS[row.status] ?? STATUS.running;
        const selected = row.id === selectedId;
        return (
          <button
            key={row.id}
            type="button"
            onClick={() => onSelect(row.id)}
            aria-pressed={selected}
            className={cn(
              'rounded-md border bg-surface p-3 text-left transition-colors hover:bg-surface2',
              selected && 'border-text/50 bg-surface2',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{row.name}</span>
              <StatusChip status={status.chip}>
                {row.status === 'down'
                  ? `${row.machinesDown.map((m) => m.code).join(', ')} down`
                  : status.label}
              </StatusChip>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              <div>
                <dt className="text-2xs text-muted">Throughput</dt>
                <dd>
                  <span className="font-mono">
                    {row.run?.throughputPerHour != null
                      ? formatKpi('throughputPerHour', row.run.throughputPerHour)
                      : '—'}
                  </span>{' '}
                  <span className="text-2xs text-muted">units/h</span>
                </dd>
              </div>
              <div>
                <dt className="text-2xs text-muted">Bottleneck</dt>
                <dd className="flex flex-wrap items-center gap-1">
                  {row.bottleneck ? (
                    <>
                      <span className="font-mono">{row.bottleneck.code}</span>
                      <span className="truncate">{row.bottleneck.name}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
            </dl>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-2xs text-muted">
              {row.bottleneck?.cause && (
                <Badge tone={row.bottleneck.cause}>
                  {CAUSE_LABELS[row.bottleneck.cause] ?? row.bottleneck.cause}
                </Badge>
              )}
              {row.bottleneck?.share != null && (
                <span>{formatPercent(row.bottleneck.share, 0)} of the shift</span>
              )}
              {row.openWorkOrders > 0 && (
                <span>
                  · {row.openWorkOrders} open work order{row.openWorkOrders === 1 ? '' : 's'}
                </span>
              )}
              {!row.run && <span>No finished run yet</span>}
            </div>
          </button>
        );
      })}
    </section>
  );
}

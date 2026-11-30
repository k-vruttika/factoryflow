import { Link, useParams } from 'react-router-dom';
import { ArrowRight, Printer } from 'lucide-react';
import {
  CAUSE_LABELS,
  MOVEMENT_TYPE_LABELS,
  PERMISSIONS,
  PRODUCT_TYPE_LABELS,
  formatInr,
  formatSimClock,
} from '@factoryflow/shared';
import {
  Badge,
  Button,
  DataTable,
  ErrorState,
  KpiTile,
  Panel,
  Skeleton,
  useToast,
} from '../components/ui';
import { useCan } from '../auth/hooks.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import { useGetTraceQuery, useReleaseHoldMutation } from '../store/qcApi.js';
import { QrCode } from '../features/qc/QrCode.jsx';
import { fmtWhen } from '../features/planning/ScheduleBoard.jsx';

const RESULT_TONE = { pass: 'good', rework: 'rework', scrap: 'bottleneck' };
const num = (n) => n.toLocaleString('en-IN');

/** /trace/:batchId: the batch a QR code points at (module 15, SYNOPSIS 9.5). */
export default function Trace() {
  const { batchId } = useParams();
  const { data, error, isLoading, refetch } = useGetTraceQuery(batchId);
  const url = `${window.location.origin}/trace/${batchId}`;
  // Plant managers release QC holds here (the QC station is for those who record QC).
  const canRelease = useCan(PERMISSIONS.MANAGE_ORDERS);
  const [release, releaseState] = useReleaseHoldMutation();
  const { toast } = useToast();

  if (isLoading) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Trace</h1>
        <Skeleton label="Loading trace" className="h-96" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Trace</h1>
        <Panel>
          <ErrorState
            title={error.status === 404 ? 'Batch not found' : 'Could not load the trace'}
            message={errorMessage(error)}
            onRetry={error.status === 404 ? undefined : refetch}
          />
        </Panel>
      </div>
    );
  }

  const { batch, order, product, line, path, qc, units, unitsTruncated, packaging, shifts } = data;
  const unitColumns = [
    {
      key: 'unitId',
      header: 'Unit',
      mono: true,
      accessor: (u) => u.unitId,
      render: (u) => u.unitId,
      sortable: true,
    },
    {
      key: 'history',
      header: 'Inspections',
      render: (u) => (
        <span className="flex flex-wrap items-center gap-1">
          {u.attempts.map((a, i) => (
            <span key={a.id} className="flex items-center gap-1">
              {i > 0 && <ArrowRight className="h-3 w-3 text-muted" aria-label="then" />}
              <Badge
                tone={RESULT_TONE[a.result]}
                title={a.failed.length ? `Failed: ${a.failed.join(', ')}` : undefined}
              >
                {a.result}
              </Badge>
            </span>
          ))}
        </span>
      ),
    },
    {
      key: 'failed',
      header: 'Failed checks',
      render: (u) => [...new Set(u.attempts.flatMap((a) => a.failed))].join(', ') || '—',
    },
    { key: 'by', header: 'Inspector', render: (u) => u.attempts.at(-1).inspector?.name ?? '—' },
    {
      key: 'when',
      header: 'Last inspected',
      mono: true,
      nowrap: true,
      accessor: (u) => u.attempts.at(-1).inspectedAt,
      sortable: true,
      render: (u) => formatDateTime(u.attempts.at(-1).inspectedAt),
    },
  ];
  const packColumns = [
    {
      key: 'when',
      header: 'When',
      mono: true,
      nowrap: true,
      render: (m) => formatDateTime(m.createdAt),
    },
    {
      key: 'item',
      header: 'Item',
      render: (m) => (m.item ? `${m.item.name} (${m.item.sku})` : '—'),
    },
    { key: 'type', header: 'Movement', render: (m) => MOVEMENT_TYPE_LABELS[m.type] },
    {
      key: 'qty',
      header: 'Quantity',
      align: 'right',
      mono: true,
      render: (m) => num(Math.abs(m.quantity || m.reservedChange)),
    },
  ];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-2xs uppercase tracking-wider text-muted">Trace</p>
          <h1 className="font-mono text-2xl font-bold">{batch.code}</h1>
          <p className="text-sm text-muted">
            {product?.name} · {PRODUCT_TYPE_LABELS[product?.type] ?? product?.type} ·{' '}
            {num(batch.quantity)} units · {line?.name ?? 'line removed'}
          </p>
          {batch.qc.hold && (
            <div className="mt-2 flex items-center gap-2">
              <Badge tone="bottleneck">QC hold</Badge>
              {canRelease && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={releaseState.isLoading}
                  onClick={async () => {
                    const r = await release(batch.id);
                    toast(
                      r.error
                        ? { title: errorMessage(r.error), tone: 'alert' }
                        : { title: `QC hold on ${batch.code} released`, tone: 'good' },
                    );
                  }}
                >
                  Release hold
                </Button>
              )}
            </div>
          )}
        </div>
        <figure className="flex items-center gap-3">
          <QrCode value={url} size={112} label={`QR code linking to the trace of ${batch.code}`} />
          <figcaption className="space-y-2 text-2xs text-muted">
            <p>Scan to open this page</p>
            <Button size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              Print label
            </Button>
          </figcaption>
        </figure>
      </header>

      <div className="grid grid-cols-5 gap-4">
        <KpiTile label="Inspected" value={num(qc.inspected)} />
        <KpiTile label="Passed" value={num(qc.passed)} />
        <KpiTile label="Reworked" value={num(qc.reworked)} />
        <KpiTile
          label="Scrapped"
          value={num(qc.scrapped)}
          trend={`${formatInr(qc.scrapCostPaise)} lost`}
        />
        <KpiTile
          label="Reject rate"
          value={`${(qc.rejectRate * 100).toFixed(1)}%`}
          trend="Latest 50 inspections"
        />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
        <Panel title="Order">
          {order ? (
            <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-y-1.5 text-sm">
              <dt className="text-muted">Order</dt>
              <dd className="font-mono">{order.code}</dd>
              <dt className="text-muted">Status</dt>
              <dd className="capitalize">{order.status}</dd>
              <dt className="text-muted">Quantity</dt>
              <dd className="font-mono">{num(order.quantity)}</dd>
              <dt className="text-muted">Due</dt>
              <dd>{fmtWhen(order.dueDate)}</dd>
              <dt className="text-muted">Planned run</dt>
              <dd>
                {fmtWhen(batch.start)} – {fmtWhen(batch.end)}
              </dd>
              <dt className="text-muted">Packaging</dt>
              <dd className="capitalize">{order.reservation.status}</dd>
            </dl>
          ) : (
            <p className="text-sm text-muted">The order was deleted.</p>
          )}
        </Panel>
        <Panel title="Machine path" subtitle={line ? `${line.name}, in flow order` : undefined}>
          <ol className="flex flex-wrap items-center gap-1.5" aria-label="Machine path">
            {path.map((m, i) => (
              <li key={m.id} className="flex items-center gap-1.5">
                {i > 0 && <ArrowRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />}
                <span className="rounded border px-2 py-1 text-sm">
                  <span className="font-mono text-2xs text-muted">{m.code}</span> {m.name}
                </span>
              </li>
            ))}
          </ol>
          {shifts.length > 0 && (
            <div className="mt-4 space-y-1.5">
              <p className="text-2xs uppercase tracking-wider text-muted">In simulation</p>
              <ul className="space-y-1 text-sm">
                {shifts.map((s) => (
                  <li key={s.id}>
                    <Link to={`/bottleneck-intelligence?run=${s.runId}`} className="underline">
                      {formatSimClock(s.t)} · {CAUSE_LABELS[s.cause]}
                    </Link>{' '}
                    <span className="text-muted">{s.summary}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Units"
        subtitle={
          unitsTruncated ? 'Latest 500 units' : 'Every inspected unit, with its rework history'
        }
      >
        <DataTable
          caption="Inspected units"
          columns={unitColumns}
          rows={units}
          getRowId={(u) => u.unitId}
          emptyTitle="No units inspected yet"
          emptyDescription="Inspections from the QC station appear here."
        />
      </Panel>

      <Panel title="Packaging used" subtitle="From the stock ledger of the order">
        <DataTable
          caption="Packaging movements"
          columns={packColumns}
          rows={packaging}
          emptyTitle="No packaging reserved or used yet"
        />
      </Panel>
    </div>
  );
}

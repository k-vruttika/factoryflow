import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarRange, Play, Plus, Wand2 } from 'lucide-react';
import { PERMISSIONS, ORDER_STATUS_VALUES, formatSimDuration } from '@factoryflow/shared';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  KpiTile,
  Panel,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '../components/ui';
import { useCan } from '../auth/hooks.js';
import { cn } from '../lib/cn.js';
import { errorMessage } from '../store/api.js';
import { useCurrentLine, useLineNames } from '../features/lines/useCurrentLine.js';
import {
  useDeleteOrderMutation,
  useGetScheduleQuery,
  useListOrdersInfiniteQuery,
  useMoveBatchMutation,
  useOrderActionMutation,
  useResequenceMutation,
  useSimulateScheduleMutation,
} from '../store/planningApi.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { ScheduleBoard, fmtWhen } from '../features/planning/ScheduleBoard.jsx';
import {
  OrderModal,
  OrderStatusChip,
  ReservationChip,
  ScheduleModal,
  ShortageModal,
} from '../features/planning/orders.jsx';
import { inputClass } from '../features/line-designer/parts.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

function ScheduleTab({ lineId, lines, onLine }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const canManage = useCan(PERMISSIONS.MANAGE_ORDERS);
  const canRun = useCan(PERMISSIONS.RUN_SIMULATIONS);
  const {
    data: schedule,
    error,
    isLoading,
    refetch,
  } = useGetScheduleQuery(lineId, { skip: !lineId });
  const orders = useListOrdersInfiniteQuery(
    { lineId, status: 'scheduled', limit: 100 },
    { skip: !lineId },
  );
  const reservations = useMemo(
    () =>
      new Map(
        (orders.data?.pages.flatMap((p) => p.data) ?? []).map((o) => [o.id, o.reservation.status]),
      ),
    [orders.data],
  );
  const [move] = useMoveBatchMutation();
  const [resequence, reseqState] = useResequenceMutation();
  const [simulate, simState] = useSimulateScheduleMutation();

  async function onMove(batchId, toIndex) {
    const result = await move({ lineId, version: schedule.version, batchId, toIndex });
    if (result.error) {
      toast({
        title:
          result.error.status === 409
            ? 'Someone else changed this schedule'
            : 'Could not move the batch',
        description:
          result.error.status === 409 ? 'Their version is shown now.' : errorMessage(result.error),
        tone: 'alert',
      });
    }
  }
  async function onResequence() {
    const result = await resequence({ lineId, version: schedule.version });
    if (result.data) {
      const before = result.data.before.changeoverMin;
      const after = result.data.schedule.changeoverMin;
      toast({
        title: after < before ? 'Changeovers cut' : 'Already the shortest sequence',
        description: `Changeover time ${formatSimDuration(before * 60)} → ${formatSimDuration(after * 60)}; ${result.data.schedule.lateCount} late.`,
        tone: after < before ? 'good' : 'neutral',
      });
    } else
      toast({
        title: 'Could not re-sequence',
        description: errorMessage(result.error),
        tone: 'alert',
      });
  }
  async function onSimulate() {
    const result = await simulate({ lineId, replications: 10 });
    if (result.data) navigate(`/simulation-runs/runs/${result.data.runId}`);
    else
      toast({
        title: 'Could not simulate',
        description: errorMessage(result.error),
        tone: 'alert',
      });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <LinePicker lines={lines} value={lineId} onChange={onLine} />
        <div className="ml-auto flex gap-2">
          {canManage && (
            <Button
              variant="secondary"
              onClick={onResequence}
              loading={reseqState.isLoading}
              disabled={!schedule || schedule.batches.length < 2}
            >
              <Wand2 className="h-4 w-4" aria-hidden="true" />
              Cut changeovers
            </Button>
          )}
          {canRun && (
            <Button
              onClick={onSimulate}
              loading={simState.isLoading}
              disabled={!schedule?.batches.length}
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              Simulate schedule
            </Button>
          )}
        </div>
      </div>
      {isLoading ? (
        <Skeleton label="Loading schedule" className="h-64" />
      ) : error ? (
        <ErrorState
          title="Could not load the schedule"
          message={errorMessage(error)}
          onRetry={refetch}
        />
      ) : schedule ? (
        <>
          <div className="grid grid-cols-5 gap-4">
            <KpiTile label="Batches" value={schedule.batches.length} />
            <KpiTile
              label="Changeover time"
              value={formatSimDuration(schedule.changeoverMin * 60)}
              trend={`same type ${schedule.changeover.sameTypeMin} min · other type ${schedule.changeover.crossTypeMin} min`}
            />
            <KpiTile
              label="Finishes"
              value={schedule.batches.length ? fmtWhen(schedule.end) : '—'}
            />
            <KpiTile
              label="Late batches"
              value={schedule.lateCount}
              trend={schedule.lateCount ? 'Finish after their due date' : 'All on time'}
              trendTone={schedule.lateCount ? undefined : 'good'}
            />
            <KpiTile
              label="Line rate"
              value={Math.round(schedule.ratePerHour).toLocaleString()}
              unit="units/h"
              trend={
                schedule.rateSource === 'run'
                  ? 'From the latest simulation'
                  : 'From the slowest machine (no run yet)'
              }
            />
          </div>
          {schedule.batches.length ? (
            <ScheduleBoard
              schedule={schedule}
              canEdit={canManage}
              reservations={reservations}
              onMove={onMove}
            />
          ) : (
            <Panel>
              <EmptyState
                icon={CalendarRange}
                title="Nothing scheduled on this line"
                description="Schedule draft orders from the Orders tab; each becomes a batch here."
              />
            </Panel>
          )}
        </>
      ) : null}
    </div>
  );
}

function OrdersTab({ lineId, lines, onLine, scheduleLineId }) {
  const { toast } = useToast();
  const canManage = useCan(PERMISSIONS.MANAGE_ORDERS);
  const lineName = useLineNames();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const orders = useListOrdersInfiniteQuery({
    status,
    q,
    lineId: lineId ?? undefined,
    limit: 50,
    sort: 'dueDate',
  });
  const rows = useMemo(() => orders.data?.pages.flatMap((p) => p.data) ?? [], [orders.data]);
  const [editing, setEditing] = useState(null); // {} new, order to edit
  const [scheduling, setScheduling] = useState(null);
  const [shortage, setShortage] = useState(null);
  const [act, actState] = useOrderActionMutation();
  const [remove] = useDeleteOrderMutation();

  async function run(order, action, done) {
    const result = await act({ id: order.id, action });
    if (result.error) {
      if (result.error.data?.error?.details?.shortages) setShortage(result.error);
      else
        toast({
          title: `Could not ${action} ${order.code}`,
          description: errorMessage(result.error),
          tone: 'alert',
        });
    } else toast({ title: `${order.code}: ${done}`, tone: 'good' });
  }
  async function onDelete(order) {
    const result = await remove(order.id);
    toast(
      result.error
        ? { title: 'Could not delete', description: errorMessage(result.error), tone: 'alert' }
        : { title: `Deleted ${order.code}` },
    );
  }

  const columns = [
    {
      key: 'code',
      header: 'Order',
      mono: true,
      nowrap: true,
      accessor: (o) => o.code,
      sortable: true,
    },
    { key: 'product', header: 'Product', render: (o) => o.product.name },
    {
      key: 'line',
      header: 'Line',
      nowrap: true,
      render: (o) => lineName(o.lineId) || <span className="text-muted">Not scheduled</span>,
    },
    {
      key: 'qty',
      header: 'Quantity',
      align: 'right',
      mono: true,
      accessor: (o) => o.quantity,
      render: (o) => o.quantity.toLocaleString(),
    },
    {
      key: 'due',
      header: 'Due',
      nowrap: true,
      accessor: (o) => o.dueDate,
      render: (o) => fmtWhen(o.dueDate),
      sortable: true,
    },
    {
      key: 'priority',
      header: 'Priority',
      render: (o) => <span className="capitalize">{o.priority}</span>,
    },
    { key: 'status', header: 'Status', render: (o) => <OrderStatusChip status={o.status} /> },
    {
      key: 'res',
      header: 'Packaging',
      render: (o) => <ReservationChip status={o.reservation.status} />,
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            render: (o) => (
              <div className="flex flex-wrap justify-end gap-1.5">
                {o.status === 'draft' && (
                  <>
                    <Button size="sm" onClick={() => setScheduling(o)}>
                      Schedule
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(o)}>
                      Edit
                    </Button>
                  </>
                )}
                {['draft', 'scheduled'].includes(o.status) && o.reservation.status === 'none' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={actState.isLoading && actState.originalArgs?.id === o.id}
                    onClick={() => run(o, 'reserve', 'packaging reserved')}
                  >
                    Reserve packaging
                  </Button>
                )}
                {o.reservation.status === 'reserved' && o.status !== 'completed' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => run(o, 'release', 'packaging released')}
                  >
                    Release
                  </Button>
                )}
                {o.status === 'scheduled' && o.reservation.status === 'reserved' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => run(o, 'complete', 'completed, packaging consumed')}
                  >
                    Complete
                  </Button>
                )}
                {o.status === 'scheduled' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => run(o, 'unschedule', 'back to draft')}
                  >
                    Unschedule
                  </Button>
                )}
                {['draft', 'scheduled'].includes(o.status) &&
                  (o.status === 'draft' && o.reservation.status === 'none' ? (
                    <Button size="sm" variant="ghost" onClick={() => onDelete(o)}>
                      Delete
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => run(o, 'cancel', 'cancelled')}>
                      Cancel order
                    </Button>
                  ))}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search order or product"
          aria-label="Search orders"
          className={cn(inputClass, 'w-64')}
        />
        <LinePicker lines={lines} value={lineId} onChange={onLine} allowAll />
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Status</span>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className={cn(inputClass, 'w-40')}
          >
            <option value="">All</option>
            {ORDER_STATUS_VALUES.map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </label>
        {canManage && (
          <Button className="ml-auto" onClick={() => setEditing({})}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New order
          </Button>
        )}
      </div>
      <DataTable
        caption="Production orders"
        columns={columns}
        rows={rows}
        loading={orders.isLoading}
        error={orders.error ? errorMessage(orders.error) : null}
        onRetry={orders.refetch}
        emptyTitle={status || q || lineId ? 'No orders match' : 'No orders yet'}
        emptyDescription={
          status || q || lineId ? undefined : 'Create a production order to plan it on a line.'
        }
      />
      {orders.hasNextPage && (
        <Button
          variant="secondary"
          onClick={() => orders.fetchNextPage()}
          loading={orders.isFetchingNextPage}
        >
          Load more
        </Button>
      )}
      {editing && (
        <OrderModal key={editing.id ?? 'new'} order={editing} onClose={() => setEditing(null)} />
      )}
      {scheduling && (
        <ScheduleModal
          order={scheduling}
          defaultLineId={lineId ?? scheduleLineId}
          onClose={() => setScheduling(null)}
        />
      )}
      {shortage && <ShortageModal error={shortage} onClose={() => setShortage(null)} />}
    </div>
  );
}

/** /orders-schedule: production orders and each line's batch schedule (module 10). */
export default function OrdersSchedule() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'orders' ? 'orders' : 'schedule';
  // Orders can show all lines; the schedule is always one line's.
  const current = useCurrentLine({ allowAll: true });
  const lines = current;
  const lineList = current.lines;
  const lineId = current.lineId ?? lineList[0]?.id ?? '';
  const set = (next) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(next)) {
          if (v) out.set(k, v);
          else out.delete(k);
        }
        return out;
      },
      { replace: true },
    );

  return (
    <div className="space-y-4">
      <PageTitle pageId="orders-schedule">Orders and Schedule</PageTitle>
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'schedule' ? null : v })}>
        <TabsList aria-label="Orders and Schedule">
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
          <TabsTrigger value="orders">Orders</TabsTrigger>
        </TabsList>
        <TabsContent value="schedule">
          {lines.isLoading ? (
            <Skeleton label="Loading lines" className="h-64" />
          ) : lineList.length === 0 ? (
            <Panel>
              <EmptyState
                icon={CalendarRange}
                title="No lines yet"
                description="Design a line first."
              />
            </Panel>
          ) : (
            <ScheduleTab lineId={lineId} lines={lineList} onLine={current.setLine} />
          )}
        </TabsContent>
        <TabsContent value="orders">
          <OrdersTab
            lineId={current.lineId}
            lines={lineList}
            onLine={current.setLine}
            scheduleLineId={lineId}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarClock, Plus, Wrench } from 'lucide-react';
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  Panel,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '../components/ui';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import { useCurrentLine, useLineNames } from '../features/lines/useCurrentLine.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';
import {
  useGetBoardQuery,
  useGetMachineStatusQuery,
  useGetPreventiveQuery,
  useGetTechniciansQuery,
  useMoveWorkOrderMutation,
  usePlanPreventiveMutation,
} from '../store/maintenanceApi.js';
import {
  Board,
  MoveDialog,
  NewWorkOrderDialog,
  ReportBreakdownDialog,
  STATUS_TONE,
  WorkOrderDetails,
} from '../features/maintenance/parts.jsx';

const STATUS_LABEL = { running: 'Running', down: 'Down', maintenance: 'In maintenance' };

function BoardTab({ lineId, selectedId, onSelect }) {
  const { toast } = useToast();
  const board = useGetBoardQuery();
  const techs = useGetTechniciansQuery();
  const machines = useGetMachineStatusQuery();
  const [move] = useMoveWorkOrderMutation();
  const [pending, setPending] = useState(null); // { wo, to }
  const [creating, setCreating] = useState(false);
  const technicians = techs.data ?? [];
  const workOrders = useMemo(
    () => (board.data ?? []).filter((w) => !lineId || w.lineId === lineId),
    [board.data, lineId],
  );
  const lineMachines = (machines.data ?? []).filter((m) => !lineId || m.lineId === lineId);
  const selected = board.data?.find((w) => w.id === selectedId) ?? null;

  async function send(wo, to, extra = {}) {
    const tech = technicians.find((t) => t.id === extra.assigneeId);
    const r = await move({
      id: wo.id,
      version: wo.version,
      status: to,
      ...extra,
      ...(tech && { assignee: { id: tech.id, name: tech.name } }),
    });
    if (r.error) {
      toast({
        title:
          r.error.status === 409 && r.error.data?.error?.details?.current
            ? 'Someone else changed this work order'
            : `Could not move ${wo.code}`,
        description: errorMessage(r.error),
        tone: 'alert',
      });
    }
  }

  /** A drop needs a technician or a resolution first: ask; otherwise move at once. */
  function onDrop(wo, to) {
    const needsTech = ['assigned', 'in_progress', 'done'].includes(to) && !wo.assignee;
    if (needsTech || to === 'done') setPending({ wo, to });
    else send(wo, to);
  }

  if (board.isLoading) return <Skeleton label="Loading work orders" className="h-96" />;
  if (board.error) {
    return (
      <ErrorState
        title="Could not load work orders"
        message={errorMessage(board.error)}
        onRetry={board.refetch}
      />
    );
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_16rem] items-start gap-4">
      <div className="space-y-3">
        <div className="flex justify-end">
          <Button onClick={() => setCreating(true)} disabled={!lineMachines.length}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New work order
          </Button>
        </div>
        {workOrders.length === 0 ? (
          <Panel>
            <EmptyState
              icon={Wrench}
              title="No work orders"
              description="Breakdowns reported on the floor and due preventive services appear here."
            />
          </Panel>
        ) : (
          <Board
            workOrders={workOrders}
            onDrop={onDrop}
            onOpen={onSelect}
            selectedId={selectedId}
          />
        )}
      </div>
      <Panel title="Technicians" info="Open work each">
        {techs.isLoading ? (
          <Skeleton className="h-24" />
        ) : technicians.length === 0 ? (
          <p className="text-sm text-muted">No maintenance technicians in this plant yet.</p>
        ) : (
          <ul className="space-y-2" aria-label="Technician load">
            {technicians.map((t) => (
              <li key={t.id} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate">{t.name}</span>
                  <span className="shrink-0 font-mono text-2xs text-muted">
                    {t.assigned} assigned · {t.inProgress} active
                  </span>
                </div>
                <div
                  className="mt-1 h-1.5 overflow-hidden rounded-sm bg-surface2"
                  aria-hidden="true"
                >
                  <span
                    className="block h-full bg-text/50"
                    style={{ width: `${Math.min(100, t.open * 20)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {pending && (
        <MoveDialog
          move={pending}
          technicians={technicians}
          onClose={() => setPending(null)}
          onConfirm={(extra) => {
            send(pending.wo, pending.to, extra);
            setPending(null);
          }}
        />
      )}
      {creating && (
        <NewWorkOrderDialog
          machines={lineMachines}
          technicians={technicians}
          onClose={() => setCreating(false)}
        />
      )}
      <Drawer
        open={Boolean(selected)}
        onOpenChange={(open) => !open && onSelect(null)}
        title={selected ? `${selected.code}: ${selected.title}` : 'Work order'}
        className="w-[28rem]"
      >
        {selected && <WorkOrderDetails wo={selected} onMove={onDrop} />}
      </Drawer>
    </div>
  );
}

function MachinesTab({ lineId }) {
  const machines = useGetMachineStatusQuery();
  const rows = machines.data?.filter((m) => !lineId || m.lineId === lineId);
  const [reporting, setReporting] = useState(null);
  const columns = [
    {
      key: 'code',
      header: 'Machine',
      render: (m) => (
        <span>
          <span className="font-mono">{m.code}</span> {m.name}
        </span>
      ),
    },
    { key: 'line', header: 'Line', render: (m) => m.lineName },
    {
      key: 'status',
      header: 'Status',
      render: (m) => <Badge tone={STATUS_TONE[m.status]}>{STATUS_LABEL[m.status]}</Badge>,
    },
    {
      key: 'since',
      header: 'Since',
      mono: true,
      nowrap: true,
      render: (m) => (m.since ? formatDateTime(m.since) : '—'),
    },
    { key: 'reason', header: 'Reason', render: (m) => m.reason || '—' },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      render: (m) =>
        m.status === 'running' ? (
          <Button size="sm" variant="secondary" onClick={() => setReporting(m)}>
            Report breakdown
          </Button>
        ) : null,
    },
  ];
  return (
    <>
      <DataTable
        caption="Machine status"
        columns={columns}
        rows={rows}
        loading={machines.isLoading}
        error={machines.error ? errorMessage(machines.error) : null}
        onRetry={machines.refetch}
        emptyTitle="No machines yet"
        emptyDescription="Design a line first."
      />
      {reporting && (
        <ReportBreakdownDialog machine={reporting} onClose={() => setReporting(null)} />
      )}
    </>
  );
}

function PreventiveTab({ lineId }) {
  const { toast } = useToast();
  const plan = useGetPreventiveQuery();
  const lineName = useLineNames();
  const rows = plan.data?.filter((p) => !lineId || p.lineId === lineId);
  const [run, runState] = usePlanPreventiveMutation();
  const columns = [
    {
      key: 'machine',
      header: 'Machine',
      render: (p) => (
        <span>
          <span className="font-mono">{p.machine.code}</span> {p.machine.name}
        </span>
      ),
    },
    { key: 'line', header: 'Line', render: (p) => p.lineName ?? lineName(p.lineId) },
    { key: 'mtbf', header: 'MTBF', align: 'right', mono: true, render: (p) => `${p.mtbfMin} min` },
    {
      key: 'interval',
      header: 'Every',
      align: 'right',
      mono: true,
      render: (p) => `${p.intervalDays} d`,
    },
    {
      key: 'last',
      header: 'Last service',
      mono: true,
      nowrap: true,
      render: (p) => (p.lastPmAt ? formatDateTime(p.lastPmAt) : 'Never'),
    },
    {
      key: 'next',
      header: 'Next due',
      nowrap: true,
      accessor: (p) => p.nextDueAt,
      sortable: true,
      render: (p) => (
        <span className="flex items-center gap-2">
          <span className="font-mono text-2xs">{formatDateTime(p.nextDueAt)}</span>
          {p.overdue && <Badge tone="bottleneck">Overdue</Badge>}
        </span>
      ),
    },
    { key: 'wo', header: 'Work order', mono: true, render: (p) => p.openWorkOrder?.code ?? '—' },
  ];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <p className="text-sm text-muted">
          Each machine is serviced every 0.8 × MTBF of running time (from the plant shifts), at
          least a day apart. A daily job opens the work orders that fall due.
        </p>
        <Button
          className="ml-auto shrink-0"
          variant="secondary"
          loading={runState.isLoading}
          onClick={async () => {
            const r = await run();
            if (r.data) {
              const n = r.data.created.length;
              toast({
                title: n
                  ? `${n} preventive work order${n === 1 ? '' : 's'} opened`
                  : 'Nothing new to plan: every due service already has a work order',
                tone: n ? 'good' : 'neutral',
              });
            }
          }}
        >
          <CalendarClock className="h-4 w-4" aria-hidden="true" />
          Plan due services
        </Button>
      </div>
      <DataTable
        caption="Preventive plan"
        columns={columns}
        rows={rows}
        getRowId={(p) => p.machine.id}
        loading={plan.isLoading}
        error={plan.error ? errorMessage(plan.error) : null}
        onRetry={plan.refetch}
        emptyTitle="No machines yet"
      />
    </div>
  );
}

/** /maintenance: work order board, machine status and the preventive plan (module 16). */
export default function Maintenance() {
  const [params, setParams] = useSearchParams();
  const tab = ['machines', 'preventive'].includes(params.get('tab')) ? params.get('tab') : 'board';
  const selectedId = params.get('wo');
  const current = useCurrentLine({ allowAll: true });
  const lineParam = params.get('line');
  const set = (next) =>
    setParams(
      Object.fromEntries(
        Object.entries({
          tab: tab === 'board' ? null : tab,
          wo: selectedId,
          line: lineParam,
          ...next,
        }).filter(([, v]) => v),
      ),
      {
        replace: true,
      },
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PageTitle pageId="maintenance">Maintenance</PageTitle>
        <LinePicker
          className="ml-auto"
          lines={current.lines}
          value={current.lineId}
          onChange={current.setLine}
          allowAll
        />
      </div>
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'board' ? null : v, wo: null })}>
        <TabsList aria-label="Maintenance">
          <TabsTrigger value="board">Work orders</TabsTrigger>
          <TabsTrigger value="machines">Machines</TabsTrigger>
          <TabsTrigger value="preventive">Preventive plan</TabsTrigger>
        </TabsList>
        <TabsContent value="board">
          <BoardTab
            lineId={current.lineId}
            selectedId={selectedId}
            onSelect={(wo) => set({ wo })}
          />
        </TabsContent>
        <TabsContent value="machines">
          <MachinesTab lineId={current.lineId} />
        </TabsContent>
        <TabsContent value="preventive">
          <PreventiveTab lineId={current.lineId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

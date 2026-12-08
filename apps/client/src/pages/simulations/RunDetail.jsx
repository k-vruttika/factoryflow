import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { RotateCcw, Repeat, Square } from 'lucide-react';
import { PERMISSIONS, RUN_KPIS } from '@factoryflow/shared';
import {
  Button,
  ButtonLink,
  DataTable,
  ErrorState,
  Panel,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui';
import { FlowView } from '../../features/flow/LazyFlowView.jsx';
import { useRunFlow } from '../../features/flow/useRunFlow.js';
import { useLineRoom } from '../../realtime/hooks.js';
import { useCan } from '../../auth/hooks.js';
import {
  formatDuration,
  formatKpi,
  formatPercent,
  formatShift,
  isActive,
} from '../../features/simulations/format.js';
import {
  CiValue,
  KpiCiTile,
  RunProgress,
  RunStatusChip,
  SimNav,
  StateLegend,
  StateShareBar,
} from '../../features/simulations/parts.jsx';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../store/api.js';
import {
  useCancelSimulationMutation,
  useGetSimulationQuery,
  useRetrySimulationMutation,
} from '../../store/simulationApi.js';
import { FormError } from '../auth/AuthLayout.jsx';
import { useLivePolling } from '../../realtime/client.js';

/** Throughput of each replication as dots on one axis, with the 95% interval as a band. */
function ReplicationStrip({ run }) {
  const values = run.perReplication.map((r) => r.kpis.throughputPerHour);
  const ci = run.ci.throughputPerHour;
  const lo = Math.min(...values, ci.lo ?? Infinity);
  const hi = Math.max(...values, ci.hi ?? -Infinity);
  const pad = (hi - lo) * 0.08 || 1;
  const min = lo - pad;
  const span = hi + pad - min;
  const x = (v) => `${((v - min) / span) * 100}%`;
  return (
    <figure className="space-y-2">
      <div
        className="relative h-10 rounded border bg-bg"
        role="img"
        aria-label={`Throughput of ${values.length} replications, from ${formatKpi('throughputPerHour', Math.min(...values))} to ${formatKpi('throughputPerHour', Math.max(...values))} units per hour`}
      >
        {ci.lo !== null && (
          <span
            className="absolute inset-y-1 rounded-sm bg-good/20"
            style={{ left: x(ci.lo), width: `calc(${x(ci.hi)} - ${x(ci.lo)})` }}
          />
        )}
        <span className="absolute inset-y-0 w-px bg-text" style={{ left: x(ci.mean) }} />
        {values.map((v, i) => (
          <span
            key={i}
            className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cause-process"
            style={{ left: x(v) }}
            title={`Replication ${i + 1}: ${formatKpi('throughputPerHour', v)} units/h`}
          />
        ))}
      </div>
      <figcaption className="flex justify-between font-mono text-2xs text-muted">
        <span>{formatKpi('throughputPerHour', min)}</span>
        <span>Throughput per replication (units/h); band = 95% CI of the mean</span>
        <span>{formatKpi('throughputPerHour', hi + pad)}</span>
      </figcaption>
    </figure>
  );
}

function MachinesTable({ run }) {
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
    {
      key: 'utilisation',
      header: 'Utilisation %',
      align: 'right',
      nowrap: true,
      accessor: (m) => m.utilisation.mean,
      sortable: true,
      render: (m) => <CiValue kpi="utilisation" ci={m.utilisation} />,
    },
    {
      key: 'share',
      header: 'Time in each state',
      render: (m) => <StateShareBar share={m.stateShare} label={`${m.code} ${m.name}`} />,
    },
    {
      key: 'output',
      header: 'Output',
      align: 'right',
      mono: true,
      accessor: (m) => m.output.mean,
      render: (m) => formatKpi('output', m.output.mean),
    },
    {
      key: 'rejects',
      header: 'Rejects',
      align: 'right',
      mono: true,
      render: (m) => formatKpi('rejects', m.rejects.mean),
    },
    {
      key: 'avgQueue',
      header: 'Avg queue',
      align: 'right',
      mono: true,
      render: (m) => formatKpi('avgQueue', m.avgQueue.mean),
    },
    {
      key: 'breakdowns',
      header: 'Breakdowns',
      align: 'right',
      mono: true,
      render: (m) => m.breakdowns.mean.toFixed(1),
    },
    {
      key: 'blocked',
      header: 'Blocked',
      align: 'right',
      mono: true,
      render: (m) => formatPercent(m.stateShare.blocked),
    },
    {
      key: 'starved',
      header: 'Starved',
      align: 'right',
      mono: true,
      render: (m) => formatPercent(m.stateShare.starved),
    },
  ];
  return <DataTable caption="Results per machine" columns={columns} rows={run.machines} />;
}

/** /simulation-runs/runs/:runId: status and progress, then KPIs with confidence intervals. */
export default function RunDetail() {
  const { runId } = useParams();
  const canRun = useCan(PERMISSIONS.RUN_SIMULATIONS);
  const [watching, setWatching] = useState(true);
  const poll = useLivePolling(watching);
  const {
    data: run,
    error,
    isLoading,
    refetch,
  } = useGetSimulationQuery(runId, {
    pollingInterval: poll,
  });
  const active = isActive(run);
  useEffect(() => setWatching(active), [active]);
  const [cancel, cancelState] = useCancelSimulationMutation();
  const [retry, retryState] = useRetrySimulationMutation();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'flow' ? 'flow' : 'results';
  const setTab = (next) => setParams(next === 'flow' ? { tab: 'flow' } : {}, { replace: true });
  useLineRoom(run?.lineId ?? null);
  const flow = useRunFlow({
    runId,
    lineId: run?.lineId ?? null,
    ready: run?.status === 'succeeded',
    shiftSec: run ? run.shiftMinutes * 60 : undefined,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton label="Loading run" className="h-10 w-80" />
        <div className="grid grid-cols-6 gap-3">
          {RUN_KPIS.map((k) => (
            <Skeleton key={k.key} label={`Loading ${k.label}`} className="h-28" />
          ))}
        </div>
        <Skeleton label="Loading machines" className="h-64" />
      </div>
    );
  }
  if (error || !run) {
    return (
      <Panel>
        <ErrorState
          title="Could not load the run"
          message={errorMessage(error)}
          onRetry={refetch}
        />
      </Panel>
    );
  }

  const again = new URLSearchParams({
    scenario: run.scenarioId,
    seed: String(run.seed),
    replications: String(run.replications),
    shift: String(run.shiftMinutes),
  });

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <h1 className="truncate text-2xl font-bold">{run.scenarioName}</h1>
              <RunStatusChip status={run.status} />
            </div>
            <p className="mt-1 font-mono text-xs text-muted">
              seed {run.seed} · {run.replications} replications · {formatShift(run.shiftMinutes)} ·
              scenario v{run.scenarioVersion} · {run.config.line.name} · queued{' '}
              {formatDateTime(run.queuedAt)}
              {run.createdBy ? ` by ${run.createdBy.name}` : ''}
              {run.durationMs !== null ? ` · took ${formatDuration(run.durationMs)}` : ''}
            </p>
          </div>
          {canRun && (
            <div className="flex shrink-0 gap-2">
              {active && (
                <Button
                  variant="danger"
                  loading={cancelState.isLoading}
                  onClick={() => cancel(run.id)}
                >
                  <Square className="h-4 w-4" aria-hidden="true" />
                  Cancel run
                </Button>
              )}
              {['failed', 'cancelled'].includes(run.status) && (
                <Button loading={retryState.isLoading} onClick={() => retry(run.id)}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Retry
                </Button>
              )}
              <ButtonLink variant="secondary" to={`/simulation-runs?${again}`}>
                <Repeat className="h-4 w-4" aria-hidden="true" />
                Run again
              </ButtonLink>
            </div>
          )}
        </div>
        <SimNav />
      </div>
      <FormError>{errorMessage(cancelState.error ?? retryState.error)}</FormError>

      {active && (
        <Panel
          title="In progress"
          info="Running in a background worker; this page updates every second"
        >
          <RunProgress run={run} />
        </Panel>
      )}
      {run.status === 'failed' && (
        <Panel>
          <ErrorState title="The run failed" message={run.error ?? 'Unknown error'} />
        </Panel>
      )}
      {run.status === 'cancelled' && (
        <Panel>
          <p className="text-sm text-muted">
            Cancelled after {run.progress.completed} of {run.progress.total} replications. Retry
            runs it again with the same seed.
          </p>
        </Panel>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Run views">
          <TabsTrigger value="results">Results</TabsTrigger>
          <TabsTrigger value="flow">Flow</TabsTrigger>
        </TabsList>
        <TabsContent value="results" className="space-y-4">
          {run.status === 'succeeded' && run.ci && (
            <>
              <section aria-label="Key figures" className="grid grid-cols-3 gap-3 xl:grid-cols-6">
                {RUN_KPIS.map((k) => (
                  <KpiCiTile key={k.key} kpi={k.key} ci={run.ci[k.key]} />
                ))}
              </section>
              <Panel
                title="Machines"
                info="Means over the replications; utilisation is processing plus rework time"
                actions={<StateLegend />}
                padded={false}
              >
                <MachinesTable run={run} />
              </Panel>
              <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4">
                <Panel title="Spread between replications">
                  <ReplicationStrip run={run} />
                </Panel>
                <Panel title="Also measured">
                  <dl className="grid grid-cols-2 gap-y-2 text-sm">
                    <dt className="text-muted">Scrapped</dt>
                    <dd className="text-right">
                      <CiValue kpi="rejects" ci={run.ci.scrapped} />
                    </dd>
                    <dt className="text-muted">Sent to rework</dt>
                    <dd className="text-right">
                      <CiValue kpi="rejects" ci={run.ci.reworked} />
                    </dd>
                    <dt className="text-muted">Batches</dt>
                    <dd className="text-right font-mono text-xs">
                      {run.config.batches.length
                        ? run.config.batches
                            .map((b) => `${b.name} × ${b.quantity.toLocaleString()}`)
                            .join(', ')
                        : 'one product'}
                    </dd>
                  </dl>
                </Panel>
              </div>
            </>
          )}
          {active && <p className="text-sm text-muted">Results appear when the run finishes.</p>}
        </TabsContent>
        <TabsContent value="flow">
          <FlowView data={flow} hasRun={['queued', 'running', 'succeeded'].includes(run.status)} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ScanSearch } from 'lucide-react';
import { CAUSE_LABELS, CAUSE_VALUES, formatSimClock, formatSimDuration } from '@factoryflow/shared';
import {
  ButtonLink,
  DataTable,
  EmptyState,
  ErrorState,
  KpiTile,
  Panel,
  Skeleton,
} from '../components/ui';
import { cn } from '../lib/cn.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import { useGetRunAnalysisQuery } from '../store/analysisApi.js';
import { useListSimulationsInfiniteQuery } from '../store/simulationApi.js';
import { useRealtimeStatus } from '../realtime/client.js';
import { formatShift } from '../features/simulations/format.js';
import {
  BottleneckTimeline,
  CauseBreakdown,
  CauseChip,
  ShiftDrawer,
  machineName,
  useReplay,
} from '../features/bottlenecks/parts.jsx';
import { inputClass } from '../features/line-designer/parts.jsx';
import { PredictionPanel } from '../features/bottlenecks/PredictionPanel.jsx';
import { useCurrentLine } from '../features/lines/useCurrentLine.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

const pct = (x) => `${Math.round((x ?? 0) * 100)}%`;

function PageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading bottleneck analysis">
      <div className="grid grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <KpiTile key={i} label="…" loading />
        ))}
      </div>
      <Skeleton className="h-72" />
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}

/** Recent finished runs to pick from (newest first). */
function RunPicker({ lineId, value, onChange, currentId }) {
  const runs = useListSimulationsInfiniteQuery({
    status: 'succeeded',
    lineId: lineId ?? undefined,
    limit: 30,
  });
  const rows = useMemo(() => runs.data?.pages.flatMap((p) => p.data) ?? [], [runs.data]);
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted">Run</span>
      <select
        className={cn(inputClass, 'w-[32rem]')}
        value={value || currentId || ''}
        onChange={(e) => onChange(e.target.value)}
        disabled={runs.isLoading}
      >
        {!value && !currentId && <option value="">Latest finished run</option>}
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.scenarioName} · seed {r.seed} · {r.replications}× {formatShift(r.shiftMinutes)} ·{' '}
            {formatDateTime(r.finishedAt)}
            {r.bottleneckId ? '' : ' (no analysis)'}
          </option>
        ))}
      </select>
    </label>
  );
}

function ShiftHistory({ shifts, truncated, onOpen, selectedId }) {
  const [cause, setCause] = useState('');
  const rows = cause ? shifts.filter((s) => s.cause === cause) : shifts;
  const columns = [
    { key: 'seq', header: '#', mono: true, align: 'right', accessor: (s) => s.seq },
    {
      key: 't',
      header: 'At',
      mono: true,
      nowrap: true,
      accessor: (s) => s.t,
      render: (s) => formatSimClock(s.t),
      sortable: true,
    },
    {
      key: 'move',
      header: 'Moved',
      nowrap: true,
      render: (s) => (
        <span className="font-mono text-2xs">
          {s.from.code} → <strong className="font-semibold">{s.to.code}</strong>
        </span>
      ),
    },
    {
      key: 'cause',
      header: 'Cause',
      render: (s) => <CauseChip cause={s.cause} share={s.causeShare} />,
    },
    {
      key: 'held',
      header: 'Held for',
      mono: true,
      nowrap: true,
      align: 'right',
      sortable: true,
      accessor: (s) => s.durationSec,
      render: (s) => formatSimDuration(s.durationSec),
    },
    {
      key: 'source',
      header: 'Source',
      render: (s) => (
        <button
          type="button"
          onClick={() => onOpen(s.id)}
          aria-label={`Open shift ${s.seq}: ${s.summary}`}
          className={
            'max-w-[16rem] truncate text-left text-sm underline-offset-2 hover:underline' +
            (s.id === selectedId ? ' font-semibold' : '')
          }
        >
          {s.source?.label ?? 'Details'}
        </button>
      ),
    },
  ];
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <span className="text-muted">Cause</span>
        <select
          aria-label="Filter by cause"
          className={cn(inputClass, 'w-48')}
          value={cause}
          onChange={(e) => setCause(e.target.value)}
        >
          <option value="">All causes</option>
          {CAUSE_VALUES.map((c) => (
            <option key={c} value={c}>
              {CAUSE_LABELS[c]}
            </option>
          ))}
        </select>
        <span className="ml-auto text-2xs text-muted">
          {rows.length} of {shifts.length}
          {truncated && ' (first 500)'}
        </span>
      </label>
      <div className="max-h-[26rem] overflow-y-auto">
        <DataTable
          caption="Bottleneck shifts"
          columns={columns}
          rows={rows}
          emptyTitle={cause ? 'No shifts with this cause' : 'The bottleneck never moved'}
          emptyDescription={cause ? undefined : 'One machine limited the line for the whole shift.'}
        />
      </div>
    </div>
  );
}

/** /bottleneck-intelligence: cause-attributed bottleneck detection of a run (module 06). */
export default function BottleneckIntelligence() {
  const [params, setParams] = useSearchParams();
  const runId = params.get('run') ?? '';
  const current = useCurrentLine();
  const live = useRealtimeStatus() === 'live';
  const { data, error, isLoading, isFetching, refetch } = useGetRunAnalysisQuery(
    runId ? { runId } : { lineId: current.lineId ?? undefined },
    // Wait for the lines so the remembered line is asked for; no line = the plant's latest run.
    { skip: !runId && current.isLoading },
  );
  // A linked run shows its own line.
  const lineId = (runId && data?.run.lineId) || current.lineId;
  const [shiftId, setShiftId] = useState(null);
  const endSec = (data?.run.shiftMinutes ?? 480) * 60;
  const replay = useReplay(endSec);

  const header = (
    <header className="flex flex-wrap items-end gap-4">
      <div className="min-w-0 flex-1">
        <PageTitle
          pageId="bottleneck-intelligence"
          note={live && <span className="ml-2 text-2xs">Updates live when a run finishes.</span>}
        >
          Bottleneck Intelligence
        </PageTitle>
      </div>
      <LinePicker
        lines={current.lines}
        value={lineId}
        onChange={(line) => {
          replay.reset();
          setShiftId(null);
          current.setLine(line, {});
        }}
      />
      <RunPicker
        lineId={lineId}
        value={runId}
        currentId={data?.run.id}
        onChange={(id) => {
          replay.reset();
          setShiftId(null);
          setParams(id ? { line: lineId, run: id } : { line: lineId });
        }}
      />
    </header>
  );

  if (isLoading || (!data && !error)) {
    return (
      <div className="space-y-4">
        {header}
        <PageSkeleton />
      </div>
    );
  }
  if (error?.status === 404 && !runId) {
    return (
      <div className="space-y-4">
        {header}
        <Panel>
          <EmptyState
            icon={ScanSearch}
            title="No bottleneck analysis yet"
            description="Run a simulation. When it finishes, its bottleneck shifts and their causes appear here."
            action={<ButtonLink to="/simulation-runs">Open Simulation Runs</ButtonLink>}
          />
        </Panel>
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-4">
        {header}
        <Panel>
          <ErrorState
            title={error.status === 404 ? 'Run not found' : 'Could not load the analysis'}
            message={errorMessage(error)}
            onRetry={error.status === 404 ? undefined : refetch}
          />
        </Panel>
      </div>
    );
  }

  const { run, stations, bottleneck, shifts, shiftsTruncated } = data;
  if (!bottleneck) {
    return (
      <div className="space-y-4">
        {header}
        <Panel>
          <EmptyState
            icon={ScanSearch}
            title="This run has no bottleneck analysis"
            description="It finished before bottleneck detection was added. Run it again to analyse it."
            action={
              <ButtonLink to={`/simulation-runs/runs/${run.id}`}>
                Open the run to run again
              </ButtonLink>
            }
          />
        </Panel>
      </div>
    );
  }

  const byId = new Map(stations.map((s) => [s.id, s]));
  const primary = bottleneck.machines.find((m) => m.id === bottleneck.primaryId);
  const causeCounts = CAUSE_VALUES.map((c) => [c, shifts.filter((s) => s.cause === c).length]);
  const [topCause, topCount] = causeCounts
    .filter(([c]) => c !== 'process')
    .sort((a, b) => b[1] - a[1])[0];
  const disruptionSec = bottleneck.machines.reduce(
    (a, m) => a + m.causes.rework + m.causes.changeover + m.causes.breakdown,
    0,
  );
  const now =
    replay.t === null
      ? null
      : bottleneck.intervals.find((iv) => replay.t >= iv.start && replay.t < iv.end);

  return (
    <div className="space-y-4" aria-busy={isFetching}>
      {header}

      <div className="grid grid-cols-4 gap-4">
        <KpiTile
          label={
            replay.t === null ? 'Primary bottleneck' : `Bottleneck at ${formatSimClock(replay.t)}`
          }
          value={
            replay.t === null ? (primary?.code ?? '—') : (byId.get(now?.machineId)?.code ?? '—')
          }
          unit={replay.t === null ? primary?.name : byId.get(now?.machineId)?.name}
          trend={
            primary
              ? `${pct(primary.share)} of the shift · primary in ${primary.primaryIn}/${bottleneck.replications} replications`
              : undefined
          }
          bottleneck={replay.playing}
        />
        <KpiTile
          label="Bottleneck shifts"
          value={bottleneck.shiftCount}
          trend={`over ${formatShift(run.shiftMinutes)} (replication 1 of ${run.replications})`}
        />
        <KpiTile
          label="Most frequent disruption"
          value={topCount > 0 ? CAUSE_LABELS[topCause] : 'None'}
          trend={
            topCount > 0
              ? `${topCount} shift${topCount === 1 ? '' : 's'}`
              : 'No disruptions moved the bottleneck'
          }
        />
        <KpiTile
          label="Bottleneck time lost to disruptions"
          value={formatSimDuration(disruptionSec)}
          trend="Rework, changeover and breakdown while bottleneck"
        />
      </div>

      <Panel
        title="Bottleneck timeline"
        subtitle={`${run.scenarioName} · seed ${run.seed} · replication 1`}
        actions={
          <ButtonLink variant="secondary" size="sm" to={`/simulation-runs/runs/${run.id}`}>
            Run results
          </ButtonLink>
        }
      >
        <BottleneckTimeline
          stations={stations}
          intervals={bottleneck.intervals}
          shifts={shifts}
          endSec={endSec}
          selectedShiftId={shiftId}
          onSelectShift={setShiftId}
          replay={replay}
        />
      </Panel>

      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-4">
        <Panel
          title="Cause breakdown"
          info={`Share of the shift as bottleneck, by cause${bottleneck.replications > 1 ? ' (95% interval over replications)' : ''}`}
        >
          <CauseBreakdown
            machines={bottleneck.machines}
            primaryId={bottleneck.primaryId}
            replications={bottleneck.replications}
          />
        </Panel>
        <Panel title="Shift history" info="Every move of the bottleneck, with its source">
          <ShiftHistory
            shifts={shifts}
            truncated={shiftsTruncated}
            onOpen={setShiftId}
            selectedId={shiftId}
          />
        </Panel>
      </div>

      <PredictionPanel key={run.id} run={run} />

      <ShiftDrawer shiftId={shiftId} onClose={() => setShiftId(null)} stations={stations} />
      <p className="sr-only" aria-live="polite">
        {primary && `Primary bottleneck ${machineName(primary)}`}
      </p>
    </div>
  );
}

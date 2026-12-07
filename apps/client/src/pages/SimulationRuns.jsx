import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Dices, FlaskConical, GitCompareArrows, Play, Square } from 'lucide-react';
import { PERMISSIONS, SIM_DEFAULTS, SIM_LIMITS, createSimulationSchema } from '@factoryflow/shared';
import {
  Button,
  ButtonLink,
  DataTable,
  EmptyState,
  ErrorState,
  IconButton,
  Panel,
  Skeleton,
  useToast,
} from '../components/ui';
import { useCan } from '../auth/hooks.js';
import { Field, NumberInput, inputClass } from '../features/line-designer/parts.jsx';
import {
  SHIFT_PRESETS,
  formatDuration,
  formatShift,
  isActive,
  newIdempotencyKey,
  randomSeed,
} from '../features/simulations/format.js';
import {
  CiValue,
  KpiCiTile,
  RunProgress,
  RunStatusChip,
  SimNav,
} from '../features/simulations/parts.jsx';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import {
  useCancelSimulationMutation,
  useCreateSimulationMutation,
  useGetSimulationQuery,
  useListScenariosQuery,
  useListSimulationsInfiniteQuery,
} from '../store/simulationApi.js';
import { FormError } from './auth/AuthLayout.jsx';
import { useLivePolling } from '../realtime/client.js';
import { useCurrentLine, useLineNames } from '../features/lines/useCurrentLine.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

export const MAX_COMPARE = 3;

const intOrBlank = (v) => (v === null || v === undefined || v === '' ? '' : Number(v));

function issuesByField(error) {
  const out = {};
  for (const issue of error?.issues ?? []) out[issue.path[0]] ??= issue.message;
  return out;
}

/** Scenario, seed, replications and shift length; Run queues the simulation. */
function RunConsole({ scenarios, onQueued }) {
  const [params] = useSearchParams();
  const canRun = useCan(PERMISSIONS.RUN_SIMULATIONS);
  const [values, setValues] = useState(() => ({
    scenarioId: params.get('scenario') ?? '',
    seed: params.has('seed') ? intOrBlank(params.get('seed')) : randomSeed(),
    replications: params.has('replications')
      ? intOrBlank(params.get('replications'))
      : SIM_DEFAULTS.replications,
    shiftMinutes: params.has('shift') ? intOrBlank(params.get('shift')) : SIM_DEFAULTS.shiftMinutes,
  }));
  const [errors, setErrors] = useState({});
  // One key per click of Run: a retried request (double click, flaky network) is not queued twice.
  const key = useRef(newIdempotencyKey());
  const [create, { error, isLoading }] = useCreateSimulationMutation();

  useEffect(() => {
    if (!values.scenarioId && scenarios.length) {
      setValues((v) => ({ ...v, scenarioId: scenarios[0].id }));
    }
  }, [scenarios, values.scenarioId]);

  const set = (field) => (value) => setValues((v) => ({ ...v, [field]: value }));
  const selected = scenarios.find((s) => s.id === values.scenarioId);
  const shiftIsPreset = SHIFT_PRESETS.some((p) => p.minutes === values.shiftMinutes);

  async function submit(event) {
    event.preventDefault();
    const parsed = createSimulationSchema.safeParse({ ...values, idempotencyKey: key.current });
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    const result = await create(parsed.data);
    if (result.data) {
      key.current = newIdempotencyKey();
      onQueued(result.data.simulation);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Run console" className="space-y-4">
      <FormError>{errorMessage(error)}</FormError>
      <Field label="Scenario" error={errors.scenarioId}>
        {(ids) => (
          <select
            {...ids}
            value={values.scenarioId}
            onChange={(e) => set('scenarioId')(e.target.value)}
            className={inputClass}
          >
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.config.line.name} · v{s.version}
              </option>
            ))}
          </select>
        )}
      </Field>
      {selected && (
        <p className="-mt-2 text-2xs text-muted">
          {selected.config.stations.length} machines ·{' '}
          <Link
            to={`/simulation-runs/scenarios/${selected.id}`}
            className="underline underline-offset-2 hover:text-text"
          >
            View or edit the scenario
          </Link>
        </p>
      )}
      <Field
        label="Seed"
        error={errors.seed}
        hint="The same scenario, seed, replications and shift give the same results."
      >
        {(ids) => (
          <div className="flex gap-2">
            <NumberInput {...ids} value={values.seed} onChange={set('seed')} />
            <IconButton label="Random seed" onClick={() => set('seed')(randomSeed())}>
              <Dices className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="Replications"
          unit={`1–${SIM_LIMITS.maxReplications}`}
          error={errors.replications}
        >
          {(ids) => (
            <NumberInput {...ids} value={values.replications} onChange={set('replications')} />
          )}
        </Field>
        <Field label="Shift length" error={errors.shiftMinutes}>
          {(ids) => (
            <select
              {...ids}
              value={shiftIsPreset ? values.shiftMinutes : 'custom'}
              onChange={(e) => set('shiftMinutes')(Number(e.target.value))}
              className={inputClass}
            >
              {SHIFT_PRESETS.map((p) => (
                <option key={p.minutes} value={p.minutes}>
                  {p.label}
                </option>
              ))}
              {!shiftIsPreset && (
                <option value="custom">{formatShift(Number(values.shiftMinutes) || 0)}</option>
              )}
            </select>
          )}
        </Field>
      </div>
      <div className="flex gap-1.5" role="group" aria-label="Replication presets">
        {[1, 10, 30, 100].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={values.replications === n}
            onClick={() => set('replications')(n)}
            className="rounded border px-2 py-0.5 font-mono text-2xs hover:bg-surface2 aria-pressed:bg-surface2 aria-pressed:text-text"
          >
            {n}×
          </button>
        ))}
      </div>
      <Button type="submit" loading={isLoading} disabled={!canRun || !selected} className="w-full">
        <Play className="h-4 w-4" aria-hidden="true" />
        Run simulation
      </Button>
    </form>
  );
}

/** The run just queued from the console: live progress, then its headline KPIs. */
function ActiveRun({ runId, onCleared }) {
  const { toast } = useToast();
  // Progress arrives over Socket.IO; polling is the fallback while the live link is down.
  const [watching, setWatching] = useState(true);
  const polling = useLivePolling(watching);
  const {
    data: run,
    error,
    isLoading,
  } = useGetSimulationQuery(runId, {
    pollingInterval: polling,
  });
  const [cancel, cancelState] = useCancelSimulationMutation();
  const wasActive = useRef(false);

  useEffect(() => {
    if (!run) return;
    if (isActive(run)) {
      wasActive.current = true;
      setWatching(true);
    } else {
      setWatching(false);
      if (wasActive.current && run.status === 'succeeded') {
        toast({
          title: 'Simulation finished',
          description: `${run.scenarioName}, seed ${run.seed}`,
          tone: 'good',
        });
      }
      wasActive.current = false;
    }
  }, [run, toast]);

  if (isLoading) return <Skeleton label="Loading run" className="h-28" />;
  if (error || !run) {
    return <ErrorState title="Run not found" message={errorMessage(error)} onRetry={onCleared} />;
  }
  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{run.scenarioName}</p>
          <p className="font-mono text-2xs text-muted">
            seed {run.seed} · {run.replications}× · {formatShift(run.shiftMinutes)}
          </p>
        </div>
        <RunStatusChip status={run.status} />
      </div>
      {isActive(run) && (
        <>
          <RunProgress run={run} />
          <FormError>{errorMessage(cancelState.error)}</FormError>
        </>
      )}
      {run.status === 'succeeded' && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {['throughputPerHour', 'utilisation'].map((k) => (
              <KpiCiTile key={k} kpi={k} ci={run.ci[k]} compact />
            ))}
          </div>
          <p className="text-2xs text-muted">Finished in {formatDuration(run.durationMs)}.</p>
        </>
      )}
      {run.status === 'failed' && <FormError>{run.error ?? 'The run failed'}</FormError>}
      <div className="flex flex-wrap items-center gap-2">
        {isActive(run) && (
          <Button
            variant="danger"
            size="sm"
            loading={cancelState.isLoading}
            onClick={() => cancel(run.id)}
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel run
          </Button>
        )}
        <ButtonLink variant="secondary" size="sm" to={`/simulation-runs/runs/${run.id}`}>
          Open results
        </ButtonLink>
      </div>
    </div>
  );
}

function RecentRuns({ lineId, selected, onToggle }) {
  const navigate = useNavigate();
  const lineName = useLineNames();
  const [anyActive, setAnyActive] = useState(false);
  const poll = useLivePolling(anyActive, { fallbackMs: 2000 });
  const runs = useListSimulationsInfiniteQuery(
    { limit: 20, lineId: lineId ?? undefined },
    { pollingInterval: poll },
  );
  const rows = useMemo(() => runs.data?.pages.flatMap((p) => p.data) ?? [], [runs.data]);
  const active = rows.some(isActive);
  useEffect(() => setAnyActive(active), [active]);

  const columns = [
    {
      key: 'select',
      header: <span className="sr-only">Compare</span>,
      render: (run) =>
        run.status === 'succeeded' ? (
          <input
            type="checkbox"
            aria-label={`Compare run ${run.scenarioName} seed ${run.seed}`}
            checked={selected.includes(run.id)}
            disabled={!selected.includes(run.id) && selected.length >= MAX_COMPARE}
            onChange={() => onToggle(run.id)}
            className="h-4 w-4 accent-current"
          />
        ) : null,
    },
    { key: 'status', header: 'Status', render: (run) => <RunStatusChip status={run.status} /> },
    {
      key: 'scenarioName',
      header: 'Scenario',
      sortable: true,
      render: (run) => (
        <Link
          to={`/simulation-runs/runs/${run.id}`}
          className="font-medium underline-offset-2 hover:underline"
        >
          {run.scenarioName}{' '}
          <span className="font-mono text-2xs text-muted">v{run.scenarioVersion}</span>
        </Link>
      ),
    },
    {
      key: 'line',
      header: 'Line',
      nowrap: true,
      render: (run) => lineName(run.lineId) || '—',
    },
    { key: 'seed', header: 'Seed', mono: true, align: 'right' },
    {
      key: 'replications',
      header: 'Reps',
      mono: true,
      align: 'right',
      render: (run) =>
        isActive(run) ? `${run.progress.completed}/${run.replications}` : run.replications,
    },
    {
      key: 'shiftMinutes',
      header: 'Shift',
      nowrap: true,
      render: (run) => formatShift(run.shiftMinutes),
    },
    {
      key: 'throughput',
      header: 'Throughput /h',
      align: 'right',
      nowrap: true,
      accessor: (run) => run.kpis?.throughputPerHour ?? null,
      sortable: true,
      render: (run) =>
        run.ci ? <CiValue kpi="throughputPerHour" ci={run.ci.throughputPerHour} /> : '—',
    },
    {
      key: 'utilisation',
      header: 'Utilisation %',
      align: 'right',
      nowrap: true,
      render: (run) => (run.ci ? <CiValue kpi="utilisation" ci={run.ci.utilisation} /> : '—'),
    },
    {
      key: 'createdAt',
      header: 'Queued',
      // May wrap (date, then time) so the table fits beside the run console.
      sortable: true,
      render: (run) => (
        <span className="font-mono text-xs" title={run.createdBy?.name}>
          {formatDateTime(run.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <Panel
      title="Recent runs"
      info={`Tick up to ${MAX_COMPARE} finished runs to compare them side by side`}
      padded={false}
      actions={
        <Button
          variant="secondary"
          size="sm"
          disabled={selected.length < 2}
          onClick={() => navigate(`/simulation-runs/compare?runs=${selected.join(',')}`)}
        >
          <GitCompareArrows className="h-4 w-4" aria-hidden="true" />
          Compare ({selected.length}/{MAX_COMPARE})
        </Button>
      }
    >
      <DataTable
        caption="Recent simulation runs"
        columns={columns}
        rows={rows}
        loading={runs.isLoading}
        error={runs.error ? errorMessage(runs.error) : null}
        onRetry={runs.refetch}
        emptyTitle="No runs yet"
        emptyDescription="Pick a scenario and press Run simulation."
      />
      {runs.hasNextPage && (
        <div className="flex justify-center border-t p-3">
          <Button
            variant="secondary"
            size="sm"
            loading={runs.isFetchingNextPage}
            onClick={() => runs.fetchNextPage()}
          >
            Load more
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** /simulation-runs: run console, live progress of the queued run, and recent runs. */
export default function SimulationRuns() {
  const [params, setParams] = useSearchParams();
  const activeId = params.get('run');
  const current = useCurrentLine({ allowAll: true });
  const scenarios = useListScenariosQuery(current.lineId ? { lineId: current.lineId } : undefined);
  const [selected, setSelected] = useState([]);
  const toggle = (id) =>
    setSelected((s) =>
      s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_COMPARE ? s : [...s, id],
    );

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <PageTitle pageId="simulation-runs">Simulation Runs</PageTitle>
          <LinePicker
            className="ml-auto"
            lines={current.lines}
            value={current.lineId}
            onChange={(line) => current.setLine(line, {})}
            allowAll
          />
        </div>
        <SimNav />
      </div>
      <div className="grid grid-cols-[22rem_minmax(0,1fr)] items-start gap-4">
        <div className="space-y-4">
          <Panel title="Run console" info="Monte Carlo replications in the background">
            {scenarios.isLoading ? (
              <Skeleton label="Loading scenarios" className="h-72" />
            ) : scenarios.error ? (
              <ErrorState
                title="Could not load scenarios"
                message={errorMessage(scenarios.error)}
                onRetry={scenarios.refetch}
              />
            ) : scenarios.data.length === 0 ? (
              <EmptyState
                icon={FlaskConical}
                title="No scenarios yet"
                description="A scenario is a copy of a line you can change and simulate."
                action={<ButtonLink to="/simulation-runs/scenarios">Create a scenario</ButtonLink>}
              />
            ) : (
              <RunConsole
                key={current.lineId ?? 'all'}
                scenarios={scenarios.data}
                onQueued={(run) =>
                  setParams(
                    (p) => {
                      const next = new URLSearchParams(p);
                      next.set('run', run.id);
                      return next;
                    },
                    { replace: true },
                  )
                }
              />
            )}
          </Panel>
          {activeId && (
            <Panel title="Latest run">
              <ActiveRun runId={activeId} onCleared={() => setParams({}, { replace: true })} />
            </Panel>
          )}
        </div>
        <RecentRuns lineId={current.lineId} selected={selected} onToggle={toggle} />
      </div>
    </div>
  );
}

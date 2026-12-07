import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm, useWatch } from 'react-hook-form';
import { CheckCircle2, Square, TrendingUp, XCircle } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  OPTIMISER_ACTIVE,
  OPTIMISER_DEFAULTS,
  OPTIMISER_STATUS_LABELS,
  PERMISSIONS,
  createOptimiserJobSchema,
  formatInr,
  optimiserWorkload,
  paiseToRupees,
  rupeesToPaise,
} from '@factoryflow/shared';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Form,
  Panel,
  SelectField,
  Skeleton,
  StatusChip,
  TextField,
  useToast,
} from '../components/ui';
import { canAccess } from '../auth/access.js';
import { useCurrentUser } from '../auth/hooks.js';
import { cn } from '../lib/cn.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import {
  useApplyOptimiserJobMutation,
  useCancelOptimiserJobMutation,
  useGetOptimiserJobQuery,
  useListOptimiserJobsQuery,
  useStartOptimiserJobMutation,
} from '../store/optimiserApi.js';
import { useGetScenarioQuery, useListScenariosQuery } from '../store/simulationApi.js';
import { formatChange } from '../features/ai/format.js';
import { useTokenColors } from '../features/twin/useTokenColors.js';
import { PageTitle } from '../layout/PageTitle.jsx';

const n0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** Paise per hour → "₹1,23,456/h" (whole rupees). */
const perHour = (paise) =>
  paise == null ? '–' : `${formatInr(Math.round(paise / 100) * 100).replace(/\.00$/, '')}/h`;
const signedPerHour = (paise) =>
  paise == null ? '–' : `${paise >= 0 ? '+' : '−'}${perHour(Math.abs(paise))}`;
const STEPS = ['Scenario and machines', 'Limits and costs', 'Search effort'];

/** Rupee fields in the form, paise in the API. */
const toBody = (v) => ({
  scenarioId: v.scenarioId,
  machineIds: v.machineIds?.length ? v.machineIds : undefined,
  population: v.population,
  generations: v.generations,
  replications: v.replications,
  shiftMinutes: v.shiftMinutes,
  maxSpeedUpPct: v.maxSpeedUpPct,
  maxBuffer: v.maxBuffer,
  unitPricePaise: v.unitPrice ? rupeesToPaise(v.unitPrice) : undefined,
  scrapCostPaise: v.scrapCost ? rupeesToPaise(v.scrapCost) : undefined,
  speedCostPaise: rupeesToPaise(v.speedCost),
  bufferCostPaise: rupeesToPaise(v.bufferCost),
});
const FORM_FIELDS = {
  scenarioId: 'scenarioId',
  machineIds: 'machineIds',
  unitPricePaise: 'unitPrice',
  scrapCostPaise: 'scrapCost',
  speedCostPaise: 'speedCost',
  bufferCostPaise: 'bufferCost',
};
const STEP_OF = {
  scenarioId: 0,
  machineIds: 0,
  maxSpeedUpPct: 1,
  maxBuffer: 1,
  unitPrice: 1,
  scrapCost: 1,
  speedCost: 1,
  bufferCost: 1,
};

/** Validate the API body with the shared schema; report errors on the rupee fields. */
async function resolver(values) {
  const body = toBody(values);
  for (const k of ['unitPrice', 'scrapCost', 'speedCost', 'bufferCost']) {
    if (values[k] !== '' && values[k] != null && Number.isNaN(rupeesToPaise(values[k]))) {
      return {
        values: {},
        errors: { [k]: { type: 'format', message: 'Rupees, e.g. 45 or 45.50' } },
      };
    }
  }
  const r = createOptimiserJobSchema.safeParse(body);
  if (r.success) return { values: r.data, errors: {} };
  const errors = {};
  for (const issue of r.error.issues) {
    const key = FORM_FIELDS[issue.path[0]] ?? issue.path[0];
    errors[key] ??= { type: 'schema', message: issue.message };
  }
  return { values: {}, errors };
}

function Wizard({ onStarted }) {
  const { toast } = useToast();
  const scenarios = useListScenariosQuery();
  const [step, setStep] = useState(0);
  const [start, startState] = useStartOptimiserJobMutation();
  const form = useForm({
    resolver,
    defaultValues: {
      scenarioId: '',
      machineIds: [],
      population: OPTIMISER_DEFAULTS.population,
      generations: OPTIMISER_DEFAULTS.generations,
      replications: OPTIMISER_DEFAULTS.replications,
      shiftMinutes: OPTIMISER_DEFAULTS.shiftMinutes,
      maxSpeedUpPct: OPTIMISER_DEFAULTS.maxSpeedUpPct,
      maxBuffer: OPTIMISER_DEFAULTS.maxBuffer,
      unitPrice: '',
      scrapCost: '',
      speedCost: paiseToRupees(OPTIMISER_DEFAULTS.speedCostPaise),
      bufferCost: paiseToRupees(OPTIMISER_DEFAULTS.bufferCostPaise),
    },
  });
  const values = useWatch({ control: form.control });
  const scenario = useGetScenarioQuery(values.scenarioId, { skip: !values.scenarioId });
  const stations = scenario.data?.config?.stations ?? [];
  const chosen = values.machineIds ?? [];
  const toggle = (id) =>
    form.setValue(
      'machineIds',
      chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id],
    );
  const shifts = optimiserWorkload({
    population: Number(values.population) || 0,
    generations: Number(values.generations) || 0,
    replications: Number(values.replications) || 0,
  });

  async function submit(body) {
    const r = await start(body);
    if (r.data) {
      toast({
        title: 'Optimisation started',
        description: `${r.data.scenarioName}: watch it below`,
        tone: 'good',
      });
      form.reset({ ...values, machineIds: [] });
      setStep(0);
      onStarted(r.data.id);
    }
  }
  const onInvalid = (errors) => {
    const first = Object.keys(errors)
      .map((k) => STEP_OF[k] ?? 2)
      .sort()[0];
    if (first !== undefined) setStep(first);
  };

  return (
    <Panel
      title="New optimisation"
      info="A genetic algorithm tries many combinations of machine speeds and buffer sizes. Each one is simulated and scored on profit per hour: good units × price − scrapped units × scrap cost − the cost of the extra speed and buffer space. The best is then re-checked against your scenario on fresh random seeds."
    >
      <ol className="mb-4 flex gap-2 text-2xs" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === step ? 'step' : undefined}
            className={cn(
              'flex-1 rounded border px-2 py-1.5 text-muted',
              i === step && 'border-text text-text',
              i < step && 'text-text',
            )}
          >
            <span className="font-mono">{i + 1}</span> {s}
          </li>
        ))}
      </ol>
      <Form form={form} onSubmit={submit} onInvalid={onInvalid} aria-label="New optimisation">
        {step === 0 && (
          <div className="space-y-4">
            <SelectField
              name="scenarioId"
              label="Scenario"
              required
              placeholder={scenarios.isLoading ? 'Loading…' : 'Pick a scenario'}
              options={(scenarios.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            />
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Machines that may change</legend>
              {!values.scenarioId ? (
                <p className="text-sm text-muted">Pick a scenario first.</p>
              ) : scenario.isLoading ? (
                <Skeleton label="Loading machines" className="h-24" />
              ) : (
                <>
                  <p className="text-2xs text-muted">None ticked means all of them.</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {stations.map((s) => (
                      <label
                        key={s.id}
                        className="flex items-center gap-2 rounded border px-2 py-1.5 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={chosen.includes(s.id)}
                          onChange={() => toggle(s.id)}
                        />
                        <span className="font-mono text-2xs">{s.code}</span> {s.name}
                        <span className="ml-auto font-mono text-2xs text-muted">{s.speed}/min</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
              {form.formState.errors.machineIds && (
                <p role="alert" className="text-2xs">
                  {form.formState.errors.machineIds.message}
                </p>
              )}
            </fieldset>
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-cols-2 gap-3">
            <TextField
              name="maxSpeedUpPct"
              label="Max speed-up (%)"
              type="number"
              min="0"
              max="100"
            />
            <TextField name="maxBuffer" label="Max buffer (units)" type="number" min="1" />
            <TextField
              name="unitPrice"
              label="Unit price (₹)"
              hint="Empty: the product's price"
              inputMode="decimal"
            />
            <TextField
              name="scrapCost"
              label="Scrap cost (₹ per unit)"
              hint="Empty: the unit price"
              inputMode="decimal"
            />
            <TextField name="speedCost" label="Speed cost (₹/h per unit/min)" inputMode="decimal" />
            <TextField name="bufferCost" label="Buffer cost (₹/h per place)" inputMode="decimal" />
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <TextField
                name="population"
                label="Designs per generation"
                type="number"
                min="4"
                max="40"
              />
              <TextField name="generations" label="Generations" type="number" min="1" max="40" />
              <TextField
                name="replications"
                label="Replications per design"
                type="number"
                min="1"
                max="5"
              />
              <TextField
                name="shiftMinutes"
                label="Shift (minutes)"
                type="number"
                min="60"
                max="1440"
              />
            </div>
            <p className="text-sm text-muted">
              About <span className="font-mono text-text">{n0.format(shifts)}</span> simulated
              shifts. It runs in the background; you can leave this page.
            </p>
            {startState.error && (
              <p role="alert" className="border-l-2 border-bottleneck pl-2 text-sm">
                {errorMessage(startState.error)}
              </p>
            )}
          </div>
        )}

        <div className="flex justify-between pt-2">
          <Button
            type="button"
            variant="ghost"
            disabled={step === 0}
            onClick={() => setStep((s) => s - 1)}
          >
            Back
          </Button>
          {/* Different keys: React must not turn the Next button into the submit button
              during the click that moves to the last step, or that click submits the form. */}
          {step < 2 ? (
            <Button
              key="next"
              type="button"
              variant="secondary"
              onClick={() => setStep((s) => s + 1)}
              disabled={step === 0 && !values.scenarioId}
            >
              Next
            </Button>
          ) : (
            <Button key="start" type="submit" loading={startState.isLoading}>
              <TrendingUp className="h-4 w-4" aria-hidden="true" /> Start optimisation
            </Button>
          )}
        </div>
      </Form>
    </Panel>
  );
}

function GenerationChart({ history }) {
  const c = useTokenColors();
  const data = history.map((h) => ({ ...h, bestR: h.best / 100, meanR: h.mean / 100 }));
  return (
    <div>
      <ul className="mb-2 flex gap-4 text-2xs text-muted" aria-label="Legend">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-0.5 w-4 bg-good" /> Best so far
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-0.5 w-4 bg-muted" /> Generation average
        </li>
      </ul>
      <div
        style={{ height: 220 }}
        role="img"
        aria-label={`Profit per hour over ${history.length} generations`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} stroke={c.border} strokeOpacity={0.6} />
            <XAxis
              dataKey="generation"
              stroke={c.border}
              tick={{ fill: c.muted, fontSize: 11 }}
              tickLine={false}
            />
            <YAxis
              stroke={c.border}
              axisLine={false}
              tickLine={false}
              width={80}
              domain={['auto', 'auto']}
              tick={{ fill: c.muted, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
              tickFormatter={(v) => `₹${n0.format(v)}`}
            />
            <Tooltip
              content={({ active, payload }) =>
                active && payload?.length ? (
                  <div className="rounded border bg-surface px-3 py-2 text-xs">
                    <p className="mb-1 font-medium">Generation {payload[0].payload.generation}</p>
                    <p className="text-muted">
                      Best so far{' '}
                      <span className="font-mono text-text">
                        {perHour(payload[0].payload.best)}
                      </span>
                    </p>
                    <p className="text-muted">
                      Average{' '}
                      <span className="font-mono text-text">
                        {perHour(payload[0].payload.mean)}
                      </span>
                    </p>
                  </div>
                ) : null
              }
            />
            <Line
              dataKey="meanR"
              stroke={c.muted}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
            <Line
              dataKey="bestR"
              stroke={c.good}
              strokeWidth={2}
              dot={{ r: 3 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function JobDetail({ id }) {
  const user = useCurrentUser();
  const { toast } = useToast();
  const job = useGetOptimiserJobQuery(id);
  const [cancel, cancelState] = useCancelOptimiserJobMutation();
  const [apply, applyState] = useApplyOptimiserJobMutation();
  const canApprove = canAccess(user?.role, PERMISSIONS.APPROVE_CHANGES);
  if (job.isLoading) return <Skeleton label="Loading the optimisation" className="h-96" />;
  if (job.error)
    return (
      <ErrorState
        title="Could not load this optimisation"
        message={errorMessage(job.error)}
        onRetry={job.refetch}
      />
    );
  const j = job.data;
  const active = OPTIMISER_ACTIVE.includes(j.status);
  const v = j.result?.verification;
  const pct = j.progress.total ? Math.round((j.progress.generation / j.progress.total) * 100) : 0;

  async function onApply() {
    const r = await apply(j.id);
    toast(
      r.error
        ? { title: 'Could not apply', description: errorMessage(r.error), tone: 'alert' }
        : { title: `Scenario ${r.data.scenario.name} created`, tone: 'good' },
    );
  }

  return (
    <div className="space-y-4">
      <Panel
        title={j.scenarioName}
        subtitle={`Started ${formatDateTime(j.createdAt)}${j.createdBy?.name ? ` by ${j.createdBy.name}` : ''}`}
        actions={
          <>
            <StatusChip status={active ? 'live' : j.status === 'succeeded' ? 'ok' : 'idle'}>
              {OPTIMISER_STATUS_LABELS[j.status]}
            </StatusChip>
            {active && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => cancel(j.id)}
                loading={cancelState.isLoading}
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" /> Cancel
              </Button>
            )}
          </>
        }
      >
        <div className="mb-3 flex items-center gap-3 text-sm">
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-sm bg-surface2"
            role="progressbar"
            aria-label="Generations done"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span className="block h-full bg-text/70" style={{ width: `${pct}%` }} />
          </div>
          <span className="font-mono text-2xs text-muted">
            generation {j.progress.generation} of {j.progress.total} ·{' '}
            {n0.format(j.progress.evaluations)} designs simulated
          </span>
        </div>
        {j.history.length ? (
          <GenerationChart history={j.history} />
        ) : (
          <p className="py-8 text-center text-sm text-muted">
            {active ? 'Simulating the first generation…' : 'No generations ran.'}
          </p>
        )}
        {j.error && (
          <p role="alert" className="mt-2 border-l-2 border-bottleneck pl-2 text-sm">
            {j.error}
          </p>
        )}
      </Panel>

      {v && (
        <Panel
          title="Result"
          info="The best design and your scenario were both simulated again on 10 fresh random seeds, side by side. The gain counts as proven only when its 95% interval is above zero."
          actions={
            v.proven ? (
              <Badge tone="good">
                <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                Proven gain
              </Badge>
            ) : (
              <Badge>
                <XCircle className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                No proven gain
              </Badge>
            )
          }
        >
          <table className="w-full text-sm">
            <caption className="sr-only">Before and after</caption>
            <thead>
              <tr className="border-b text-left text-2xs uppercase tracking-wider text-muted">
                <th scope="col" className="py-1.5 font-medium">
                  Measure
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Now
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Optimised
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Gain (95% interval)
                </th>
              </tr>
            </thead>
            <tbody className="font-mono">
              <tr className="border-b">
                <th scope="row" className="py-2 text-left font-sans font-normal">
                  Profit
                </th>
                <td className="py-2 text-right">{perHour(v.before.profit.mean)}</td>
                <td className="py-2 text-right">{perHour(v.after.profit.mean)}</td>
                <td className="py-2 text-right">
                  {signedPerHour(v.gain.profit.mean)}
                  {v.gain.profit.lo != null && (
                    <span className="text-muted">
                      {' '}
                      ({signedPerHour(v.gain.profit.lo)} to {signedPerHour(v.gain.profit.hi)})
                    </span>
                  )}
                </td>
              </tr>
              <tr>
                <th scope="row" className="py-2 text-left font-sans font-normal">
                  Throughput
                </th>
                <td className="py-2 text-right">{n0.format(v.before.throughput.mean)} units/h</td>
                <td className="py-2 text-right">{n0.format(v.after.throughput.mean)} units/h</td>
                <td className="py-2 text-right">
                  {v.gain.throughput.mean >= 0 ? '+' : '−'}
                  {n0.format(Math.abs(v.gain.throughput.mean))}
                  {v.gain.throughput.lo != null && (
                    <span className="text-muted">
                      {' '}
                      ({n0.format(v.gain.throughput.lo)} to {n0.format(v.gain.throughput.hi)})
                    </span>
                  )}
                </td>
              </tr>
            </tbody>
          </table>
          <h3 className="mb-1 mt-4 text-sm font-medium">Changes</h3>
          {j.changes.length ? (
            <ul className="space-y-1 text-sm" aria-label="Changes">
              {j.changes.map((c) => {
                const f = formatChange(c);
                return (
                  <li key={`${c.machineId}-${c.field}`}>
                    <span className="font-mono text-2xs">{c.machineCode}</span> {c.machineName} ·{' '}
                    {f.label}:{' '}
                    <span className="font-mono">
                      {f.from} → {f.to}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">Keep the line as it is: no change paid for itself.</p>
          )}
          <div className="mt-4 flex items-center gap-3">
            {j.appliedScenarioId ? (
              <Link
                className="text-sm underline underline-offset-4"
                to={`/simulation-runs/scenarios/${j.appliedScenarioId}`}
              >
                Open the optimised scenario
              </Link>
            ) : canApprove && v.proven && j.changes.length > 0 ? (
              <Button onClick={onApply} loading={applyState.isLoading}>
                Apply as new scenario
              </Button>
            ) : !canApprove && v.proven ? (
              <p className="text-2xs text-muted">A plant manager or admin can apply it.</p>
            ) : null}
          </div>
        </Panel>
      )}
    </div>
  );
}

/** /optimiser: cost-aware line optimisation (module 08). */
export default function Optimiser() {
  const [params, setParams] = useSearchParams();
  const jobs = useListOptimiserJobsQuery();
  const list = jobs.data ?? [];
  const selected = params.get('job') ?? list[0]?.id ?? null;
  const select = (id) => setParams({ job: id }, { replace: true });

  return (
    <div className="space-y-4">
      <PageTitle pageId="optimiser">Optimiser</PageTitle>
      <div className="grid grid-cols-[minmax(0,26rem)_minmax(0,1fr)] gap-4">
        <div className="space-y-4">
          <Wizard onStarted={select} />
          <Panel title="Recent optimisations" padded={false}>
            {jobs.isLoading ? (
              <div className="p-4">
                <Skeleton label="Loading optimisations" className="h-32" />
              </div>
            ) : jobs.error ? (
              <ErrorState
                title="Could not load optimisations"
                message={errorMessage(jobs.error)}
                onRetry={jobs.refetch}
              />
            ) : list.length === 0 ? (
              <p className="p-4 text-sm text-muted">None yet.</p>
            ) : (
              <ul aria-label="Recent optimisations" className="divide-y">
                {list.map((j) => (
                  <li key={j.id}>
                    <button
                      type="button"
                      onClick={() => select(j.id)}
                      aria-current={j.id === selected ? 'true' : undefined}
                      className={cn(
                        'flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-surface2/60',
                        j.id === selected && 'bg-surface2',
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{j.scenarioName}</span>
                      <span className="font-mono text-2xs text-muted">
                        {formatDateTime(j.createdAt)}
                      </span>
                      <span className="w-16 text-right text-2xs">
                        {OPTIMISER_STATUS_LABELS[j.status]}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div>
          {selected ? (
            <JobDetail id={selected} key={selected} />
          ) : (
            <Panel>
              <EmptyState
                icon={TrendingUp}
                title="No optimisation yet"
                description="Pick a scenario on the left and start one. You'll see each generation's best design here as it runs."
              />
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

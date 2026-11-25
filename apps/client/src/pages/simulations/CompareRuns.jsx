import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { GitCompareArrows } from 'lucide-react';
import { RUN_KPIS, diffScenarioConfigs } from '@factoryflow/shared';
import { Badge, EmptyState, ErrorState, Panel, Skeleton } from '../../components/ui';
import { inputClass } from '../../features/line-designer/parts.jsx';
import { formatKpi, formatShift } from '../../features/simulations/format.js';
import { CiValue, SimNav } from '../../features/simulations/parts.jsx';
import { formatDateTime } from '../../lib/format.js';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import {
  useGetSimulationQuery,
  useListSimulationsInfiniteQuery,
} from '../../store/simulationApi.js';

const SLOTS = 3;
const LETTERS = ['A', 'B', 'C'];

const runLabel = (r) =>
  `${r.scenarioName} v${r.scenarioVersion} · seed ${r.seed} · ${r.replications}× · ${formatDateTime(r.createdAt)}`;

/** How run `other` differs from the baseline on one KPI, judged by the 95% intervals. */
function verdict(def, base, other) {
  if (!base || !other || base.mean === null || other.mean === null) return null;
  const delta = other.mean - base.mean;
  const pct = base.mean !== 0 ? (delta / Math.abs(base.mean)) * 100 : null;
  const overlap =
    base.lo === null || other.lo === null || !(other.lo > base.hi || other.hi < base.lo);
  const better = def.better === 'higher' ? delta > 0 : delta < 0;
  return { delta, pct, overlap, better };
}

function Delta({ def, base, other }) {
  const v = verdict(def, base, other);
  if (!v) return null;
  const sign = v.delta > 0 ? '+' : '';
  return (
    <div className="mt-1 flex items-center justify-end gap-1.5 text-2xs">
      <span className="font-mono text-muted">
        {sign}
        {formatKpi(def.key, v.delta)}
        {v.pct !== null && ` (${sign}${v.pct.toFixed(1)}%)`}
      </span>
      {v.overlap ? (
        <Badge>within noise</Badge>
      ) : (
        <Badge tone={v.better ? 'good' : 'neutral'}>{v.better ? 'better' : 'worse'}</Badge>
      )}
    </div>
  );
}

/** Each run's 95% interval of one KPI on a shared axis. */
function IntervalBars({ def, runs }) {
  const cis = runs.map((r) => r.ci[def.key]);
  const lows = cis.map((c) => c.lo ?? c.mean);
  const highs = cis.map((c) => c.hi ?? c.mean);
  const min = Math.min(...lows);
  const max = Math.max(...highs);
  const pad = (max - min) * 0.15 || Math.abs(max) * 0.05 || 1;
  const x = (v) => ((v - (min - pad)) / (max - min + 2 * pad)) * 100;
  return (
    <div className="space-y-1" aria-hidden="true">
      {cis.map((c, i) => (
        <div key={i} className="relative h-3">
          <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
          <span
            className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-cause-process/60"
            style={{
              left: `${x(c.lo ?? c.mean)}%`,
              width: `${Math.max(0.5, x(c.hi ?? c.mean) - x(c.lo ?? c.mean))}%`,
            }}
          />
          <span className="absolute top-0 h-3 w-0.5 bg-text" style={{ left: `${x(c.mean)}%` }} />
          <span className="absolute -left-4 top-1/2 -translate-y-1/2 font-mono text-[10px] text-muted">
            {LETTERS[i]}
          </span>
        </div>
      ))}
    </div>
  );
}

function RunPicker({ index, value, options, onChange }) {
  return (
    <label className="block space-y-1">
      <span className="text-2xs font-medium text-muted">
        Run {LETTERS[index]}
        {index === 0 && ' (baseline)'}
      </span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        <option value="">{index < 2 ? 'Pick a run' : 'None'}</option>
        {options.map((r) => (
          <option key={r.id} value={r.id}>
            {runLabel(r)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** /simulation-runs/compare?runs=a,b,c: up to three finished runs side by side. */
export default function CompareRuns() {
  const [params, setParams] = useSearchParams();
  const ids = (params.get('runs') ?? '').split(',').filter(Boolean).slice(0, SLOTS);
  const slots = Array.from({ length: SLOTS }, (_, i) => ids[i] ?? '');
  const finished = useListSimulationsInfiniteQuery({ status: 'succeeded', limit: 100 });
  const options = useMemo(() => finished.data?.pages.flatMap((p) => p.data) ?? [], [finished.data]);
  // A fixed number of slots, so the hooks are always called in the same order.
  const queries = [
    useGetSimulationQuery(slots[0], { skip: !slots[0] }),
    useGetSimulationQuery(slots[1], { skip: !slots[1] }),
    useGetSimulationQuery(slots[2], { skip: !slots[2] }),
  ];

  const setSlot = (i, id) => {
    const next = [...slots];
    next[i] = id;
    const list = next.filter(Boolean);
    setParams(list.length ? { runs: list.join(',') } : {}, { replace: true });
  };

  const chosen = queries.filter((q, i) => slots[i]);
  const loading = chosen.some((q) => q.isLoading);
  const failed = chosen.find((q) => q.error);
  const runs = chosen.map((q) => q.data).filter(Boolean);
  const ready = runs.length >= 2 && runs.length === chosen.length && runs.every((r) => r.ci);
  const [base] = runs;

  const machineCodes = ready
    ? [...new Map(runs.flatMap((r) => r.machines.map((m) => [m.code, m.name]))).entries()]
    : [];

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <h1 className="text-2xl font-bold">Compare runs</h1>
        <SimNav />
      </div>
      <Panel title="Runs" subtitle="Up to three finished runs; the first one is the baseline">
        <div className="grid grid-cols-3 gap-3">
          {slots.map((value, i) => (
            <RunPicker
              key={i}
              index={i}
              value={value}
              options={options.filter((r) => r.id === value || !slots.includes(r.id))}
              onChange={(id) => setSlot(i, id)}
            />
          ))}
        </div>
      </Panel>

      {loading && <Skeleton label="Loading runs" className="h-80" />}
      {failed && (
        <Panel>
          <ErrorState
            title="Could not load a run"
            message={errorMessage(failed.error)}
            onRetry={failed.refetch}
          />
        </Panel>
      )}
      {!loading && !failed && !ready && (
        <Panel>
          <EmptyState
            icon={GitCompareArrows}
            title="Pick two or three runs"
            description="Choose finished runs above, or tick them in the Recent runs table of the run console."
          />
        </Panel>
      )}

      {ready && (
        <>
          <Panel
            title="Key figures"
            subtitle="Mean ± 95% half-width. Overlapping intervals are within the noise of the replications."
            padded={false}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">KPIs of the compared runs</caption>
                <thead className="border-b bg-surface2/50 text-left text-2xs uppercase tracking-wide text-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      KPI
                    </th>
                    {runs.map((r, i) => (
                      <th key={r.id} scope="col" className="px-4 py-2 text-right font-medium">
                        <Link
                          to={`/simulation-runs/runs/${r.id}`}
                          className="normal-case tracking-normal text-text underline-offset-2 hover:underline"
                        >
                          <span className="font-mono text-muted">{LETTERS[i]}</span>{' '}
                          {r.scenarioName}
                        </Link>
                        <span className="block font-mono normal-case tracking-normal">
                          seed {r.seed} · {r.replications}× · {formatShift(r.shiftMinutes)}
                        </span>
                      </th>
                    ))}
                    <th scope="col" className="w-56 px-4 py-2 pl-8 font-medium">
                      Intervals
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {RUN_KPIS.map((def) => (
                    <tr key={def.key} className="border-b last:border-0">
                      <th scope="row" className="px-4 py-3 text-left font-medium">
                        {def.label}{' '}
                        <span className="text-2xs font-normal text-muted">{def.unit}</span>
                      </th>
                      {runs.map((r, i) => (
                        <td key={r.id} className="px-4 py-3 text-right align-top">
                          <CiValue kpi={def.key} ci={r.ci[def.key]} />
                          {i > 0 && (
                            <Delta def={def} base={base.ci[def.key]} other={r.ci[def.key]} />
                          )}
                        </td>
                      ))}
                      <td className="px-4 py-3 pl-8">
                        <IntervalBars def={def} runs={runs} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="grid grid-cols-2 gap-4">
            <Panel
              title="Machine utilisation"
              subtitle="Processing plus rework, % of the shift"
              padded={false}
            >
              <table className="w-full text-sm">
                <caption className="sr-only">Utilisation per machine</caption>
                <thead className="border-b text-left text-2xs uppercase tracking-wide text-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Machine
                    </th>
                    {runs.map((r, i) => (
                      <th key={r.id} scope="col" className="px-4 py-2 text-right font-medium">
                        {LETTERS[i]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {machineCodes.map(([code, name]) => (
                    <tr key={code} className="border-b last:border-0">
                      <th scope="row" className="px-4 py-2 text-left font-normal">
                        <span className="font-mono">{code}</span> {name}
                      </th>
                      {runs.map((r) => {
                        const m = r.machines.find((x) => x.code === code);
                        return (
                          <td key={r.id} className="px-4 py-2 text-right">
                            {m ? <CiValue kpi="utilisation" ci={m.utilisation} /> : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
            <Panel
              title="What differs from the baseline"
              subtitle="Scenario configuration and run settings"
            >
              <div className="space-y-4">
                {runs.slice(1).map((r, k) => {
                  const rows = diffScenarioConfigs(base.config, r.config);
                  const settings = [
                    ['Seed', base.seed, r.seed],
                    ['Replications', base.replications, r.replications],
                    ['Shift', formatShift(base.shiftMinutes), formatShift(r.shiftMinutes)],
                  ].filter(([, a, b]) => a !== b);
                  return (
                    <section key={r.id} aria-label={`Run ${LETTERS[k + 1]} versus baseline`}>
                      <h3 className="mb-1.5 text-sm font-medium">
                        <span className="font-mono text-muted">{LETTERS[k + 1]}</span> vs{' '}
                        <span className="font-mono text-muted">A</span>
                      </h3>
                      {rows.length + settings.length === 0 ? (
                        <p className="text-2xs text-muted">Same configuration and settings.</p>
                      ) : (
                        <ul className="space-y-1 text-2xs">
                          {[...rows.map((d) => [d.label, d.before, d.after]), ...settings].map(
                            ([label, before, after]) => (
                              <li key={label} className="flex flex-wrap gap-x-2">
                                <span className="font-medium">{label}</span>
                                <span className={cn('font-mono text-muted')}>
                                  {String(before)} →{' '}
                                  <span className="text-text">{String(after)}</span>
                                </span>
                              </li>
                            ),
                          )}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

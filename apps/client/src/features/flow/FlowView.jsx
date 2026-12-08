import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Footprints, Package, Pause, Play, RotateCcw, X } from 'lucide-react';
import {
  FLOW_SPEEDS,
  flowAt,
  flowWaterfall,
  formatSimClock,
  journeySteps,
  reworkLinks,
  trackIndex,
  tracksAt,
  unitStateAt,
} from '@factoryflow/shared';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  IconButton,
  Panel,
  Skeleton,
} from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import { useReplay } from '../bottlenecks/parts.jsx';
import { LiveBadge } from '../twin/parts.jsx';
import { useTokenColors } from '../twin/useTokenColors.js';
import { inputClass } from '../line-designer/parts.jsx';

// The Flow view: units moving through the line, counters per machine, packing into cases.
// Colours only from tokens; counts in JetBrains Mono.

const int = (n) => Math.round(n ?? 0).toLocaleString('en-IN');

/** A unit's look: raw (outline), in progress (muted), sent back (rework), going to packing. */
function unitLook(u, lastStation) {
  if (u.rework) return 'rework';
  if (u.stage > lastStation) return 'done';
  return u.stage === 0 ? 'raw' : 'progress';
}

const LOOKS = {
  raw: { label: 'Not yet worked', cls: 'fill-bg stroke-muted' },
  progress: { label: 'In progress', cls: 'fill-muted stroke-muted' },
  rework: { label: 'Sent back for rework', cls: 'fill-cause-rework stroke-cause-rework' },
  done: { label: 'Going to packing', cls: 'fill-good stroke-good' },
};

// Strip geometry (SVG units).
const STEP = 150;
const X0 = 84;
const Y = 88;
const cx = (i) => X0 + i * STEP;

function placeXY(place, lastStation, id, every) {
  const k = Math.floor(id / (every || 1));
  if (place.at === 'queue') return [cx(place.station) - 50 - (k % 3) * 7, Y + ((k % 5) - 2) * 7];
  if (place.at === 'machine') return [cx(place.station), Y];
  return [cx(lastStation) + STEP * 0.62, Y];
}

/** The animated 2D strip: machines in flow order, queues, rework loops, the case packer. */
function FlowStrip({ flow, tracks, at, followId, onFollow }) {
  const lastStation = flow.machines.length - 1;
  const loops = useMemo(() => reworkLinks(flow), [flow]);
  const exitX = cx(lastStation) + STEP * 0.62;
  const width = exitX + 90;
  const every = flow.units.every;
  return (
    <figure className="space-y-2">
      <div className="overflow-x-auto rounded border bg-bg">
        <svg
          viewBox={`0 0 ${width} 160`}
          className="block h-auto w-full"
          role="img"
          aria-label={`Line strip: ${tracks.length} tracked units in the line, ${int(at.cases)} cases packed`}
        >
          {/* Conveyors */}
          {flow.machines.map((m, i) => (
            <line
              key={`c-${m.id}`}
              x1={i === 0 ? 16 : cx(i - 1) + 28}
              x2={cx(i) - 28}
              y1={Y}
              y2={Y}
              className="stroke-border"
              strokeWidth={2}
            />
          ))}
          <line
            x1={cx(lastStation) + 28}
            x2={exitX - 4}
            y1={Y}
            y2={Y}
            className="stroke-border"
            strokeWidth={2}
          />
          {/* Rework loops, above the machines */}
          {loops.map(([from, to]) => {
            const x1 = cx(from);
            const x2 = cx(to);
            return (
              <g key={`${from}>${to}`}>
                <path
                  d={`M ${x1} ${Y - 22} C ${x1} 18, ${x2} 18, ${x2} ${Y - 22}`}
                  fill="none"
                  className="stroke-cause-rework"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                />
                <text
                  x={(x1 + x2) / 2}
                  y={24}
                  textAnchor="middle"
                  className="fill-muted text-[10px]"
                >
                  rework
                </text>
              </g>
            );
          })}
          {/* Machines with their WIP */}
          {flow.machines.map((m, i) => (
            <g key={m.id}>
              <rect
                x={cx(i) - 62}
                y={Y - 18}
                width={30}
                height={36}
                rx={3}
                fill="none"
                className="stroke-border"
                strokeDasharray="3 3"
              />
              <rect
                x={cx(i) - 26}
                y={Y - 22}
                width={52}
                height={44}
                rx={4}
                className="fill-surface2 stroke-border"
              />
              <text
                x={cx(i)}
                y={Y - 4}
                textAnchor="middle"
                className="fill-text font-mono text-[11px]"
              >
                {m.code}
              </text>
              <text
                x={cx(i)}
                y={Y + 12}
                textAnchor="middle"
                className="fill-muted font-mono text-[9px]"
              >
                WIP {int(at.machines[i]?.wip)}
              </text>
              <text x={cx(i)} y={Y + 42} textAnchor="middle" className="fill-muted text-[10px]">
                {m.name.length > 18 ? `${m.name.slice(0, 17)}…` : m.name}
              </text>
            </g>
          ))}
          {/* Case packer */}
          <g>
            <rect
              x={exitX}
              y={Y - 26}
              width={72}
              height={52}
              rx={4}
              className="fill-surface2 stroke-good"
            />
            <text x={exitX + 36} y={Y - 8} textAnchor="middle" className="fill-muted text-[10px]">
              Cases
            </text>
            <text
              x={exitX + 36}
              y={Y + 12}
              textAnchor="middle"
              className="fill-text font-mono text-[14px]"
            >
              {int(at.cases)}
            </text>
          </g>
          {/* Tracked units */}
          {tracks.map((u) => {
            const [ax, ay] = placeXY(u.from, lastStation, u.id, every);
            const [bx, by] = placeXY(u.to, lastStation, u.id, every);
            const back = u.to.station < u.from.station;
            const x = ax + (bx - ax) * u.frac;
            const y = ay + (by - ay) * u.frac - (back ? Math.sin(Math.PI * u.frac) * 40 : 0);
            const look = unitLook(u, lastStation);
            const followed = u.id === followId;
            return (
              <g
                key={u.id}
                className="cursor-pointer"
                onClick={() => onFollow(u.id)}
                data-unit={u.id}
              >
                <title>{`Unit #${u.id}: ${LOOKS[look].label}`}</title>
                {followed && (
                  <circle cx={x} cy={y} r={9} fill="none" className="stroke-text" strokeWidth={2} />
                )}
                {look === 'done' ? (
                  <rect
                    x={x - 4}
                    y={y - 4}
                    width={8}
                    height={8}
                    rx={1}
                    className={LOOKS[look].cls}
                  />
                ) : (
                  <circle cx={x} cy={y} r={4} strokeWidth={1.5} className={LOOKS[look].cls} />
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted">
        {Object.entries(LOOKS).map(([key, look]) => (
          <span key={key} className="flex items-center gap-1.5">
            <svg width="10" height="10" aria-hidden="true">
              {key === 'done' ? (
                <rect x="1" y="1" width="8" height="8" rx="1" className={look.cls} />
              ) : (
                <circle cx="5" cy="5" r="3.5" strokeWidth="1.5" className={look.cls} />
              )}
            </svg>
            {look.label}
          </span>
        ))}
        <span>
          One unit in {flow.units.every} is tracked; click a unit to follow it.
          {flow.units.truncated && ' Tracking stopped early in this run (event cap reached).'}
        </span>
      </figcaption>
    </figure>
  );
}

/** Play, pause, back to the start, scrub, and 1× / 10× / 60× speed. */
function FlowControls({ replay, t, knownSec, speed, onSpeed, live, complete }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {replay.playing ? (
        <IconButton label="Pause flow" onClick={replay.pause}>
          <Pause className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      ) : (
        <IconButton label="Play flow" onClick={replay.play}>
          <Play className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      )}
      <IconButton label="Flow back to the start" onClick={() => replay.seek(0)}>
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
      </IconButton>
      <input
        type="range"
        min={0}
        max={Math.max(1, knownSec)}
        step={1}
        value={Math.min(t, knownSec)}
        onChange={(e) => replay.seek(Number(e.target.value))}
        aria-label="Flow time"
        aria-valuetext={formatSimClock(t)}
        className="h-1.5 min-w-[12rem] flex-1 cursor-pointer accent-current"
      />
      <span className="w-[4.5rem] font-mono text-sm tabular-nums">{formatSimClock(t)}</span>
      <div role="group" aria-label="Flow speed" className="flex gap-1">
        {FLOW_SPEEDS.map((s) => (
          <Button
            key={s}
            size="sm"
            variant={s === speed ? 'primary' : 'secondary'}
            aria-pressed={s === speed}
            onClick={() => onSpeed(s)}
            className="w-12 font-mono"
          >
            {s}×
          </Button>
        ))}
      </div>
      {live && <LiveBadge on label="Live" />}
      {!complete && (
        <span className="font-mono text-2xs text-muted">known to {formatSimClock(knownSec)}</span>
      )}
    </div>
  );
}

function LineTotals({ at }) {
  const items = [
    ['Units in', at.entered],
    ['In the line', at.inLine],
    ['Good', at.good],
    ['Rejected', at.rejected],
    ['Reworked', at.reworked],
    ['Scrapped', at.scrapped],
    ['Cases packed', at.cases],
  ];
  return (
    <dl className="grid grid-cols-7 gap-2" aria-label="Line counters">
      {items.map(([label, value]) => (
        <div key={label} className="rounded border bg-surface px-3 py-2">
          <dt className="text-2xs text-muted">{label}</dt>
          <dd className="font-mono text-lg tabular-nums">{int(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

const COUNTER_COLUMNS = [
  {
    key: 'code',
    header: 'Machine',
    render: (m) => (
      <span>
        <span className="font-mono">{m.code}</span> {m.name}
      </span>
    ),
  },
  ...[
    ['in', 'In'],
    ['out', 'Out'],
    ['wip', 'WIP'],
    ['rejected', 'Rejected'],
    ['reworked', 'Reworked'],
    ['scrapped', 'Scrapped'],
  ].map(([key, header]) => ({
    key,
    header,
    align: 'right',
    mono: true,
    render: (m) => int(m[key]),
  })),
];

const STEP_TEXT = {
  enter: (m) => `Entered the line at ${m}`,
  start: (m) => `Started on ${m}`,
  pass: (m) => `Passed ${m}`,
  reject: (m) => `Rejected at ${m}`,
  rework: (m, s) => `Sent back to ${s.to} for rework`,
  scrap: (m) => `Scrapped at ${m}`,
  pack: (m, s) => `Closed case #${s.caseNo}`,
};

/** Follow a unit: pick one, see where it is now and its whole journey. */
function FollowUnit({ flow, index, tracks, t, followId, onFollow, onSeek }) {
  const lastStation = flow.machines.length - 1;
  const machineName = (i) =>
    flow.machines[i] ? `${flow.machines[i].code} ${flow.machines[i].name}` : '—';
  const unit = index.find((u) => u.id === followId);
  const choices = (tracks.length ? tracks.map((u) => u.id) : index.slice(0, 100).map((u) => u.id))
    .slice(0, 100)
    .sort((a, b) => a - b);
  const state = unit ? unitStateAt(unit.journey, t, lastStation) : null;
  const steps = unit ? journeySteps(unit.journey) : [];
  let current = -1;
  steps.forEach((s, i) => {
    if (s.t <= t) current = i;
  });
  const where = !unit
    ? null
    : unit.start > t
      ? 'Not in the line yet'
      : state
        ? `${state.phase === 'work' ? 'On' : 'Waiting at'} ${machineName(state.station)}${state.rework ? ' (rework)' : ''}`
        : steps.at(-1)?.type === 'scrap' && current === steps.length - 1
          ? 'Scrapped'
          : 'Packed (out of the line)';

  return (
    <Panel
      title="Follow a unit"
      info={`One unit in ${flow.units.every} is tracked through the line`}
      actions={<Footprints className="h-4 w-4 text-muted" aria-hidden="true" />}
    >
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Unit</span>
        <select
          className={cn(inputClass, 'h-9 w-full font-mono text-sm')}
          value={followId ?? ''}
          onChange={(e) => onFollow(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">{tracks.length ? 'Pick a unit in the line…' : 'Pick a unit…'}</option>
          {unit && !choices.includes(unit.id) && <option value={unit.id}>#{unit.id}</option>}
          {choices.map((id) => (
            <option key={id} value={id}>
              #{id}
            </option>
          ))}
        </select>
      </label>
      {!unit ? (
        <p className="mt-3 text-sm text-muted">
          {index.length
            ? 'Pick a unit, or click one in the strip, to see its journey.'
            : 'No units were tracked in this run.'}
        </p>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="text-sm">
            <span className="font-mono">#{unit.id}</span> · {where}
            {state?.attempts ? ` · rework ${state.attempts}×` : ''}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => onSeek(unit.start)}>
              Jump to its start
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onFollow(null)}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Stop following
            </Button>
          </div>
          <ol
            className="max-h-64 space-y-0.5 overflow-y-auto text-sm"
            aria-label={`Journey of unit ${unit.id}`}
          >
            {steps.map((s, i) => (
              <li
                key={i}
                aria-current={i === current ? 'step' : undefined}
                className={cn(
                  'flex gap-3 rounded px-1.5 py-0.5',
                  i === current && 'bg-surface2 font-medium',
                  i > current && 'text-muted',
                )}
              >
                <span className="w-[4.5rem] shrink-0 font-mono text-2xs leading-5">
                  {formatSimClock(s.t)}
                </span>
                <span>
                  {STEP_TEXT[s.type](machineName(s.station), {
                    to: machineName(s.toStation),
                    caseNo: s.caseNo,
                  })}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Panel>
  );
}

const WATERFALL_COLOR = {
  entered: 'muted',
  scrapped: 'cause-rework',
  inSystem: 'cause-process',
  good: 'muted',
  open: 'cause-changeover',
  packed: 'good',
};
// Axis labels short enough not to collide; the list under the chart has the full names.
const SHORT_LABELS = {
  entered: 'In',
  scrapped: 'Scrapped',
  inSystem: 'In line',
  good: 'Good',
  open: 'Open',
  packed: 'Packed',
};
// Full class names, so Tailwind keeps them.
const SWATCH = {
  muted: 'bg-muted',
  'cause-rework': 'bg-cause-rework',
  'cause-process': 'bg-cause-process',
  'cause-changeover': 'bg-cause-changeover',
  good: 'bg-good',
};

/** Units to cases: units in, losses, good units, units in part-filled cases, packed. */
function UnitsToCases({ totals }) {
  const c = useTokenColors();
  const rows = useMemo(() => {
    let run = 0;
    return flowWaterfall(totals).map((s) => {
      if (s.kind === 'total') {
        run = s.value;
        return { ...s, short: SHORT_LABELS[s.key], base: 0, size: s.value };
      }
      run += s.value;
      return { ...s, short: SHORT_LABELS[s.key], base: run, size: -s.value };
    });
  }, [totals]);
  const axis = {
    stroke: c.border,
    tick: { fill: c.muted, fontSize: 11 },
    tickLine: false,
  };
  return (
    <div className="space-y-3">
      <div
        className="h-56"
        role="img"
        aria-label="Units to cases waterfall; the same figures are listed below"
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={rows}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
            barCategoryGap="30%"
          >
            <CartesianGrid vertical={false} stroke={c.border} strokeOpacity={0.5} />
            <XAxis dataKey="short" {...axis} interval={0} />
            <YAxis
              {...axis}
              width={60}
              tick={{ ...axis.tick, fontFamily: 'JetBrains Mono, monospace' }}
              tickFormatter={int}
            />
            <Tooltip
              cursor={{ fill: c.surface2 }}
              content={({ active, payload }) => {
                const r = active && payload?.[0]?.payload;
                if (!r) return null;
                return (
                  <div className="rounded border bg-surface px-3 py-2 text-xs">
                    <p className="font-medium text-text">{r.label}</p>
                    <p className="font-mono text-text">{int(r.value)} units</p>
                  </div>
                );
              }}
            />
            <Bar dataKey="base" stackId="w" fill="transparent" isAnimationActive={false} />
            <Bar dataKey="size" stackId="w" radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {rows.map((r) => (
                <Cell key={r.key} fill={c[WATERFALL_COLOR[r.key]]} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('h-2.5 w-2.5 rounded-sm', SWATCH[WATERFALL_COLOR[r.key]])}
            />
            <dt className="text-muted">{r.label}</dt>
            <dd className="ml-auto font-mono">
              {r.kind === 'loss' && r.value !== 0 ? '−' : ''}
              {int(Math.abs(r.value))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const PRODUCT_COLUMNS = [
  { key: 'name', header: 'Product' },
  { key: 'packSize', header: 'Units per case', align: 'right', mono: true },
  { key: 'good', header: 'Good units', align: 'right', mono: true, render: (p) => int(p.good) },
  { key: 'cases', header: 'Cases', align: 'right', mono: true, render: (p) => int(p.cases) },
  { key: 'open', header: 'In open case', align: 'right', mono: true },
];

/** The Flow view of a loaded flow: its own playback clock (1×, 10×, 60×). */
function FlowPlayer({ data, followId, onFollow }) {
  const { flow, knownSec, live, complete } = data;
  const [speed, setSpeed] = useState(60);
  const end = Math.max(1, knownSec);
  const replay = useReplay(end, { durationMs: (end * 1000) / speed });
  const t = Math.min(replay.t ?? end, end);

  // A live run plays from the start as its flow arrives.
  const playRef = useRef(replay);
  playRef.current = replay;
  useEffect(() => {
    if (live) {
      playRef.current.seek(0);
      playRef.current.play();
    }
  }, [live]);

  const lastStation = flow.machines.length - 1;
  const index = useMemo(() => trackIndex(flow), [flow]);
  const tracks = useMemo(() => tracksAt(index, t, lastStation), [index, t, lastStation]);
  const at = useMemo(() => flowAt(flow, t), [flow, t]);
  const counters = flow.machines.map((m, i) => ({
    id: m.id,
    code: m.code,
    name: m.name,
    ...at.machines[i],
  }));

  return (
    <div className="space-y-4">
      <FlowControls
        replay={replay}
        t={t}
        knownSec={knownSec}
        speed={speed}
        onSpeed={setSpeed}
        live={live && replay.playing}
        complete={complete}
      />
      <LineTotals at={at} />
      <FlowStrip flow={flow} tracks={tracks} at={at} followId={followId} onFollow={onFollow} />
      <div className="grid grid-cols-[minmax(0,1fr)_20rem] gap-4">
        <Panel title="Counters per machine" info="At the playhead, to the minute" padded={false}>
          <DataTable caption="Counters per machine" columns={COUNTER_COLUMNS} rows={counters} />
        </Panel>
        <FollowUnit
          flow={flow}
          index={index}
          tracks={tracks}
          t={t}
          followId={followId}
          onFollow={onFollow}
          onSeek={replay.seek}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Panel title="Units to cases" info="End of the shift: where every unit that came in went">
          {flow.totals ? (
            <UnitsToCases totals={flow.totals} />
          ) : (
            <p className="text-sm text-muted">The breakdown appears when the shift ends.</p>
          )}
        </Panel>
        <Panel
          title="Packing"
          info="Cases = good units ÷ units per case, rounded down"
          padded={false}
        >
          <DataTable
            caption="Packing per product"
            columns={PRODUCT_COLUMNS}
            rows={flow.products ?? []}
            getRowId={(p) => p.index}
            emptyTitle="Packing totals appear when the shift ends"
          />
        </Panel>
      </div>
    </div>
  );
}

/**
 * The Flow view of a run. `data` from useRunFlow; `hasRun` false shows the "no run" state.
 * `followId` / `onFollow` may be lifted so the 3D twin highlights the same unit.
 */
export function FlowView({
  data,
  hasRun = true,
  followId: lifted,
  onFollow: setLifted,
  emptyAction,
}) {
  const [own, setOwn] = useState(null);
  const followId = setLifted ? lifted : own;
  const onFollow = setLifted ?? setOwn;
  if (!hasRun) {
    return (
      <EmptyState
        icon={Package}
        title="No run to show"
        description="Run a simulation of this line to see its units flow into cases."
        action={emptyAction}
      />
    );
  }
  if (data.isLoading) return <Skeleton label="Loading unit flow" className="h-96" />;
  if (data.error) {
    return (
      <ErrorState
        title="Could not load the unit flow"
        message={errorMessage(data.error)}
        onRetry={data.refetch}
      />
    );
  }
  if (!data.flow) {
    return (
      <EmptyState
        icon={Package}
        title="No unit flow yet"
        description="The flow appears while the run computes, and stays once it has finished."
      />
    );
  }
  return <FlowPlayer data={data} followId={followId} onFollow={onFollow} />;
}

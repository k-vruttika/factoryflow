import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { CAUSE_LABELS, formatSimClock, formatSimDuration } from '@factoryflow/shared';
import { Button, IconButton } from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { CAUSE_BG } from '../bottlenecks/parts.jsx';
import { StateShareBar } from '../simulations/parts.jsx';
import { formatPercent } from '../simulations/format.js';
import { inputClass } from '../line-designer/parts.jsx';
import { STATE_LABELS, recentEvents } from './frames.js';
import { ReportBreakdownDialog } from '../maintenance/parts.jsx';

export const SPEEDS = [
  { value: 60, label: '60×' },
  { value: 300, label: '300×' },
  { value: 1200, label: '1200×' },
];

/** The LIVE indicator: the one pulsing element, shown only while a new run plays live. */
export function LiveBadge({ on, label = 'Live' }) {
  if (!on) return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-good/60 bg-good/15 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider">
      <span className="live-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

/** Play, pause, reset, a time slider and the playback speed. */
export function PlaybackBar({ replay, endSec, speed, onSpeed, className }) {
  const t = replay.t ?? 0;
  return (
    <div className={cn('flex items-center gap-2', className)}>
      {replay.playing ? (
        <IconButton label="Pause" onClick={replay.pause}>
          <Pause className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      ) : (
        <IconButton label="Play" onClick={replay.play}>
          <Play className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      )}
      <IconButton label="Back to the start" onClick={replay.reset} disabled={replay.t === null}>
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
      </IconButton>
      <input
        type="range"
        min={0}
        max={endSec}
        step={60}
        value={t}
        onChange={(e) => replay.seek(Number(e.target.value))}
        aria-label="Simulated time"
        aria-valuetext={formatSimClock(t)}
        className="h-1.5 min-w-[8rem] flex-1 cursor-pointer accent-current"
      />
      <span className="w-[4.5rem] font-mono text-sm tabular-nums">{formatSimClock(t)}</span>
      <label className="flex items-center gap-1.5 text-2xs text-muted">
        <span className="sr-only">Playback speed</span>
        <select
          value={speed}
          onChange={(e) => onSpeed(Number(e.target.value))}
          className={cn(inputClass, 'h-8 w-20 font-mono text-2xs')}
          aria-label="Playback speed"
        >
          {SPEEDS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

const stat = (ci, digits = 0) =>
  ci?.mean === undefined ? '—' : Math.round(ci.mean * 10 ** digits) / 10 ** digits;

/** Machine inspector: the clicked machine's state now and its results over the run. */
export function MachineInspector({ machine, frame, run, bottleneck, isBottleneck, onClose }) {
  const [reporting, setReporting] = useState(false);
  if (!machine) return null;
  const result = run?.machines?.find((m) => m.id === machine.id);
  const bn = bottleneck?.machines?.find((m) => m.id === machine.id);
  const state = frame?.state ?? 'idle';
  return (
    <section
      aria-label={`Machine ${machine.code} ${machine.name}`}
      className={cn(
        'w-80 space-y-4 rounded-md border bg-surface/95 p-4 shadow-sm backdrop-blur',
        isBottleneck && 'border-bottleneck',
      )}
    >
      <header className="flex items-start justify-between gap-2">
        <div>
          <p className="font-mono text-2xs text-muted">{machine.code}</p>
          <h2 className="text-lg font-semibold leading-tight">{machine.name}</h2>
          {isBottleneck && (
            <p className="mt-1 text-2xs font-semibold text-bottleneck">Current bottleneck</p>
          )}
        </div>
        <IconButton label="Close machine details" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </header>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded border p-2">
          <dt className="text-2xs text-muted">Now</dt>
          <dd className="text-sm font-medium">{STATE_LABELS[state]}</dd>
        </div>
        <div className="rounded border p-2">
          <dt className="text-2xs text-muted">Queue</dt>
          <dd className="font-mono text-sm">{frame?.queue ?? 0}</dd>
        </div>
        <div className="rounded border p-2">
          <dt className="text-2xs text-muted">This min</dt>
          <dd className="font-mono text-sm">{frame?.output ?? 0}</dd>
        </div>
      </dl>
      {result ? (
        <>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted">Utilisation</dt>
            <dd className="text-right font-mono text-2xs leading-5">
              {formatPercent(result.utilisation?.mean ?? 0)}
            </dd>
            <dt className="text-muted">Output (mean)</dt>
            <dd className="text-right font-mono text-2xs leading-5">
              {stat(result.output).toLocaleString()}
            </dd>
            <dt className="text-muted">Rejects (mean)</dt>
            <dd className="text-right font-mono text-2xs leading-5">{stat(result.rejects)}</dd>
            <dt className="text-muted">Breakdowns</dt>
            <dd className="text-right font-mono text-2xs leading-5">
              {stat(result.breakdowns, 1)}
            </dd>
            <dt className="text-muted">Changeovers</dt>
            <dd className="text-right font-mono text-2xs leading-5">
              {stat(result.changeovers, 1)}
            </dd>
          </dl>
          {result.stateShare && (
            <div>
              <p className="mb-1 text-2xs text-muted">Time in each state</p>
              <StateShareBar share={result.stateShare} label={`${machine.code} ${machine.name}`} />
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-muted">No run results for this machine yet.</p>
      )}
      {bn && (
        <p className="text-sm">
          Bottleneck for <span className="font-mono">{formatPercent(bn.share, 0)}</span> of the
          shift
          {bottleneck.replications > 1 && (
            <span className="text-muted">
              {' '}
              (primary in {bn.primaryIn}/{bottleneck.replications} replications)
            </span>
          )}
          .
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <Link to={`/line-designer/${run?.lineId ?? ''}`} className="inline-block text-sm underline">
          Open in Line Designer
        </Link>
        {/* The real machine (module 16): anyone on the floor can report it down. */}
        <Button size="sm" variant="secondary" onClick={() => setReporting(true)}>
          Report breakdown
        </Button>
      </div>
      {reporting && <ReportBreakdownDialog machine={machine} onClose={() => setReporting(false)} />}
    </section>
  );
}

const EVENT_CAUSE = { breakdown: 'breakdown', changeover: 'changeover', rework: 'rework' };

function describeEvent(e, name) {
  switch (e.type) {
    case 'breakdown':
      return `${name(e.machineId)} broke down (${formatSimDuration(e.data?.durationSec ?? 0)})`;
    case 'repair':
      return `${name(e.machineId)} repaired`;
    case 'changeover':
      return `${name(e.machineId)} changeover ${e.data?.from ?? ''} → ${e.data?.to ?? ''}`;
    case 'rework':
      return `${e.count > 1 ? `${e.count} rejects` : 'A reject'} from ${name(e.machineId)} back to ${name(e.data?.toMachineId)}`;
    default:
      return e.type;
  }
}

/**
 * The last hour before the playhead: incidents (rework sends grouped per machine) and
 * bottleneck shifts, newest first.
 */
export function EventFeed({ events, shifts, t, stations }) {
  const name = (id) => {
    const s = stations.find((x) => x.id === id);
    return s ? s.code : 'a machine';
  };
  const items = [];
  const reworkGroups = new Map();
  for (const e of recentEvents(events, t, 3600, 60)) {
    if (e.type === 'rework') {
      const key = `${e.machineId}>${e.data?.toMachineId}`;
      const g = reworkGroups.get(key);
      if (g) g.count += 1;
      else {
        const item = { ...e, count: 1 };
        reworkGroups.set(key, item);
        items.push(item);
      }
    } else items.push(e);
  }
  const shiftItems = (shifts ?? [])
    .filter((s) => t !== null && s.t <= t && s.t > t - 3600)
    .map((s) => ({ t: s.t, shift: s }));
  const all = [...items, ...shiftItems].sort((a, b) => b.t - a.t).slice(0, 8);

  if (t === null) {
    return <p className="text-sm text-muted">Press play to follow the events of the run.</p>;
  }
  if (all.length === 0) {
    return <p className="text-sm text-muted">No incidents in the last simulated hour.</p>;
  }
  return (
    <ol className="space-y-2" aria-label="Events in the last simulated hour">
      {all.map((e, i) => (
        <li key={`${e.t}-${i}`} className="flex items-start gap-2 text-sm">
          <span className="w-16 shrink-0 font-mono text-2xs leading-5 text-muted">
            {formatSimClock(e.t)}
          </span>
          {e.shift ? (
            <>
              <span
                aria-hidden="true"
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-bottleneck"
              />
              <span>
                Bottleneck {e.shift.from.code} → <strong>{e.shift.to.code}</strong>
                <span className="text-muted"> · {CAUSE_LABELS[e.shift.cause].toLowerCase()}</span>
              </span>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                  CAUSE_BG[EVENT_CAUSE[e.type]] ?? 'border border-muted',
                )}
              />
              <span>{describeEvent(e, name)}</span>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

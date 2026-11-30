import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { CAUSE_LABELS, CAUSE_VALUES, formatSimClock, formatSimDuration } from '@factoryflow/shared';
import { Badge, Button, Drawer, ErrorState, IconButton, Skeleton } from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { errorMessage } from '../../store/api.js';
import { useGetShiftQuery } from '../../store/analysisApi.js';

export const CAUSE_BG = {
  process: 'bg-cause-process',
  rework: 'bg-cause-rework',
  changeover: 'bg-cause-changeover',
  breakdown: 'bg-cause-breakdown',
};

export const machineName = (m) => (m ? [m.code, m.name].filter(Boolean).join(' ') : 'none');
const pct = (x) => `${Math.round((x ?? 0) * 100)}%`;

/** The four cause colours, always shown next to the timeline (SYNOPSIS 11.2). */
export function CauseLegend({ className }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs', className)}>
      {CAUSE_VALUES.map((c) => (
        <li key={c} className="flex items-center gap-1.5">
          <span className={cn('h-2.5 w-2.5 rounded-sm', CAUSE_BG[c])} aria-hidden="true" />
          {CAUSE_LABELS[c]}
        </li>
      ))}
    </ul>
  );
}

export function CauseChip({ cause, share }) {
  return (
    <Badge tone={cause} className="gap-1.5 whitespace-nowrap">
      <span className={cn('h-2 w-2 rounded-sm', CAUSE_BG[cause])} aria-hidden="true" />
      {CAUSE_LABELS[cause]}
      {share !== undefined && <span className="font-mono text-2xs">{pct(share)}</span>}
    </Badge>
  );
}

/** Hour marks for the time axis: every hour up to 12 h, then every 2 or 4 hours. */
function axisTicks(endSec) {
  const hours = endSec / 3600;
  const step = hours <= 12 ? 1 : hours <= 24 ? 2 : 4;
  const ticks = [];
  for (let h = 0; h <= hours + 1e-9; h += step) ticks.push(h * 3600);
  return ticks;
}

/** Bottleneck at simulated second t (null while no machine is active). */
export const intervalAt = (intervals, t) =>
  intervals.find((iv) => t >= iv.start && t < iv.end) ?? intervals.at(-1) ?? null;

/**
 * Replay of the timeline: the playhead runs over the shift in `durationMs` (real time).
 * Respects prefers-reduced-motion by jumping in larger steps (no smooth animation).
 */
export function useReplay(endSec, { durationMs = 24_000 } = {}) {
  const [t, setT] = useState(null);
  const [playing, setPlaying] = useState(false);
  const frame = useRef(0);
  useEffect(() => {
    if (!playing) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let last = performance.now();
    const rate = endSec / durationMs;
    const tick = (now) => {
      const dt = now - last;
      if (reduce && dt < 500) {
        frame.current = requestAnimationFrame(tick);
        return;
      }
      last = now;
      setT((prev) => {
        const next = (prev ?? 0) + dt * rate;
        if (next >= endSec) {
          setPlaying(false);
          return endSec;
        }
        return next;
      });
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, endSec, durationMs]);

  return {
    t,
    playing,
    play: () => {
      setT((prev) => (prev === null || prev >= endSec ? 0 : prev));
      setPlaying(true);
    },
    pause: () => setPlaying(false),
    reset: () => {
      setPlaying(false);
      setT(null);
    },
    seek: (sec) => setT(Math.max(0, Math.min(endSec, sec))),
  };
}

/**
 * The signature view (SYNOPSIS 11): one lane per machine, the bottleneck interval drawn in the
 * colour of its cause, shift markers above, and a replay playhead.
 */
export function BottleneckTimeline({
  stations,
  intervals,
  shifts,
  endSec,
  selectedShiftId,
  onSelectShift,
  replay,
  controls = true,
}) {
  const shiftAt = new Map(shifts.map((s) => [Math.round(s.t), s]));
  const left = (sec) => `${(100 * sec) / endSec}%`;
  const width = (a, b) => `${Math.max((100 * (b - a)) / endSec, 0.15)}%`;
  const current = replay.t === null ? null : intervalAt(intervals, replay.t);
  const ticks = axisTicks(endSec);
  const laneRef = useRef(null);
  // The playhead is drawn in every row, so it lines up without measuring.
  const playhead =
    replay.t === null ? null : (
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-text',
          replay.playing && 'glow-playhead',
        )}
        style={{ left: left(replay.t) }}
      />
    );

  function seekFromPointer(e) {
    const rect = laneRef.current?.getBoundingClientRect();
    if (!rect) return;
    replay.seek(((e.clientX - rect.left) / rect.width) * endSec);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {controls && (
          <div className="flex items-center gap-1">
            {replay.playing ? (
              <IconButton label="Pause replay" onClick={replay.pause}>
                <Pause className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            ) : (
              <IconButton label="Replay the shift" onClick={replay.play}>
                <Play className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            )}
            <IconButton label="Reset replay" onClick={replay.reset} disabled={replay.t === null}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
        )}
        <p className="min-w-0 flex-1 text-sm" aria-live="polite">
          {replay.t === null ? (
            <span className="text-muted">
              Replay the shift, or click the axis to see the bottleneck at any moment.
            </span>
          ) : (
            <>
              <span className="font-mono">{formatSimClock(replay.t)}</span>
              {' · '}
              {current?.machineId ? (
                <>
                  bottleneck{' '}
                  <strong className="font-semibold">
                    {machineName(stations.find((s) => s.id === current.machineId))}
                  </strong>{' '}
                  · {CAUSE_LABELS[current.cause].toLowerCase()}
                </>
              ) : (
                <span className="text-muted">no machine active</span>
              )}
            </>
          )}
        </p>
        <CauseLegend />
      </div>

      <div className="grid grid-cols-[9.5rem_1fr] gap-x-3">
        {/* Shift markers */}
        <div className="text-right text-2xs text-muted">Shifts</div>
        <div className="relative h-4" aria-hidden="true">
          {shifts.map((s) => (
            <span
              key={s.id}
              className={cn(
                'absolute top-0.5 h-3 w-0.5 -translate-x-1/2 rounded-sm',
                CAUSE_BG[s.cause],
                s.id === selectedShiftId && 'w-1 outline outline-1 outline-text',
              )}
              style={{ left: left(s.t) }}
            />
          ))}
          {playhead}
        </div>

        {/* Lanes */}
        {stations.map((st) => {
          const active = current?.machineId === st.id;
          return (
            <div key={st.id} className="contents">
              <div
                className={cn(
                  'flex h-8 items-center justify-end gap-1.5 truncate text-right text-sm',
                  active && 'font-semibold',
                )}
              >
                <span className="font-mono text-2xs text-muted">{st.code}</span>
                <span className="truncate">{st.name}</span>
              </div>
              <div
                className="relative h-8 border-b border-border/60 bg-surface2/40"
                role="list"
                aria-label={`${machineName(st)} as bottleneck`}
              >
                {intervals
                  .filter((iv) => iv.machineId === st.id)
                  .map((iv) => {
                    const shift = shiftAt.get(Math.round(iv.start));
                    const label = `${machineName(st)} bottleneck ${formatSimClock(iv.start)} to ${formatSimClock(iv.end)}, ${CAUSE_LABELS[iv.cause]} ${pct(iv.causeShare)}`;
                    const cls = cn(
                      'absolute top-1 bottom-1 rounded-sm',
                      CAUSE_BG[iv.cause],
                      shift && shift.id === selectedShiftId && 'outline outline-2 outline-text',
                    );
                    const style = { left: left(iv.start), width: width(iv.start, iv.end) };
                    return shift ? (
                      <button
                        key={iv.start}
                        type="button"
                        role="listitem"
                        title={label}
                        aria-label={`${label}. Open shift ${shift.seq}`}
                        className={cn(cls, 'focus-visible:outline focus-visible:outline-2')}
                        style={style}
                        onClick={() => onSelectShift(shift.id)}
                      />
                    ) : (
                      <span
                        key={iv.start}
                        role="listitem"
                        title={label}
                        className={cls}
                        style={style}
                      >
                        <span className="sr-only">{label}</span>
                      </span>
                    );
                  })}
                {playhead}
              </div>
            </div>
          );
        })}

        {/* Axis (click to seek) */}
        <div className="text-right text-2xs text-muted">Simulated time</div>
        <div
          ref={laneRef}
          className="relative h-6 cursor-pointer"
          onClick={seekFromPointer}
          aria-hidden="true"
        >
          {ticks.map((sec) => (
            <span
              key={sec}
              className="absolute top-0 -translate-x-1/2 font-mono text-2xs text-muted"
              style={{ left: left(sec) }}
            >
              {Math.round(sec / 3600)}h
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Per machine: share of the shift as the bottleneck, split by cause. */
export function CauseBreakdown({ machines, primaryId, replications }) {
  const max = Math.max(...machines.map((m) => m.share), 0.0001);
  return (
    <ul className="space-y-3">
      {machines.map((m) => {
        const total = Object.values(m.causes).reduce((a, v) => a + v, 0) || 1;
        const ci = m.shareCi;
        return (
          <li key={m.id}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
              <span className={cn('truncate', m.id === primaryId && 'font-semibold')}>
                <span className="font-mono text-2xs text-muted">{m.code}</span> {m.name}
                {m.id === primaryId && (
                  <Badge tone="bottleneck" className="ml-2">
                    Primary
                  </Badge>
                )}
              </span>
              <span className="whitespace-nowrap font-mono text-2xs">
                {pct(m.share)}
                <span className="text-muted"> in replication 1</span>
                {ci && replications > 1 && (
                  <span className="text-muted">
                    {' '}
                    · mean {pct(ci.mean)} ({pct(Math.max(0, ci.lo))}–{pct(Math.min(1, ci.hi))})
                  </span>
                )}
              </span>
            </div>
            <div
              className="flex h-3 overflow-hidden rounded-sm bg-surface2"
              role="img"
              aria-label={`${m.code} ${m.name}: bottleneck ${pct(m.share)} of the shift; ${CAUSE_VALUES.filter(
                (c) => m.causes[c] > 0,
              )
                .map((c) => `${CAUSE_LABELS[c]} ${pct(m.causes[c] / total)}`)
                .join(', ')}`}
              style={{ width: `${Math.max((100 * m.share) / max, 0.5)}%` }}
            >
              {CAUSE_VALUES.map((c) =>
                m.causes[c] > 0 ? (
                  <span
                    key={c}
                    className={CAUSE_BG[c]}
                    style={{ width: `${(100 * m.causes[c]) / total}%` }}
                  />
                ) : null,
              )}
            </div>
            {replications > 1 && (
              <p className="mt-0.5 text-2xs text-muted">
                Primary bottleneck in {m.primaryIn} of {replications} replications
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function sourceLink(source, lineId) {
  if (!source?.id || source.exists === false) return null;
  if (source.model === 'Machine') return `/line-designer/${source.record?.lineId ?? lineId}`;
  if (source.model === 'Product') return `/products/${source.id}`;
  if (source.model === 'Batch') return `/orders-schedule?line=${source.record?.lineId ?? lineId}`;
  if (source.model === 'WorkOrder') return `/maintenance?wo=${source.id}`;
  if (source.model === 'QcInspection' && source.record?.batchId) {
    return `/trace/${source.record.batchId}`;
  }
  return null;
}

const SOURCE_LINK_TEXT = {
  Machine: 'Open in Line Designer',
  Product: 'Open product',
  Batch: 'Open in the schedule',
  WorkOrder: 'Open the work order',
  QcInspection: 'Trace the batch',
};

const SOURCE_MODEL_LABELS = {
  Machine: 'Machine',
  Product: 'Product',
  Batch: 'Batch',
  WorkOrder: 'Work order',
  QcInspection: 'QC inspection',
};

function EvidenceList({ shift, stations }) {
  const ev = shift.evidence;
  const name = (id) => machineName(stations.find((s) => s.id === id)) || id;
  const rows = [
    ['Moved', `${shift.from.code} → ${shift.to.code}`],
    ['At', formatSimClock(shift.t)],
    ['Held for', formatSimDuration(shift.durationSec)],
    ['Shifting phase', formatSimDuration(shift.overlapSec)],
  ];
  if (ev?.type === 'breakdown') {
    rows.push(['Breakdown', `${formatSimClock(ev.t)}, ${formatSimDuration(ev.durationSec)}`]);
  } else if (ev?.type === 'changeover') {
    rows.push(['Changeover', `${ev.fromProduct} → ${ev.toProduct}`]);
    rows.push(['Changeover time', formatSimDuration(ev.durationSec)]);
  } else if (ev?.type === 'rework') {
    rows.push(['Rejects sent back', `${ev.count} from ${name(ev.fromMachineId)}`]);
  }
  return (
    <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="font-mono text-2xs leading-5">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One shift: its sentence, cause split, evidence and the source record it links to. */
export function ShiftDrawer({ shiftId, onClose, stations }) {
  const {
    data: shift,
    error,
    isLoading,
    refetch,
  } = useGetShiftQuery(shiftId, {
    skip: !shiftId,
  });
  const total = shift ? Object.values(shift.causes).reduce((a, v) => a + v, 0) || 1 : 1;
  const link = shift && sourceLink(shift.source, shift.lineId);
  return (
    <Drawer
      open={Boolean(shiftId)}
      onOpenChange={(open) => !open && onClose()}
      title={shift ? `Shift ${shift.seq}` : 'Shift'}
      description={shift?.scenarioName}
      className="w-[28rem]"
    >
      {isLoading && <Skeleton label="Loading shift" className="h-48" />}
      {error && (
        <ErrorState
          title="Could not load the shift"
          message={errorMessage(error)}
          onRetry={refetch}
        />
      )}
      {shift && (
        <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
          <p className="text-sm leading-relaxed">{shift.summary}</p>
          <CauseChip cause={shift.cause} share={shift.causeShare} />
          <section aria-labelledby="split">
            <h3
              id="split"
              className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted"
            >
              {shift.to.code} active time while bottleneck
            </h3>
            <ul className="space-y-1">
              {CAUSE_VALUES.map((c) => (
                <li key={c} className="flex items-center gap-2 text-sm">
                  <span className={cn('h-2.5 w-2.5 rounded-sm', CAUSE_BG[c])} aria-hidden="true" />
                  <span className="flex-1">{CAUSE_LABELS[c]}</span>
                  <span className="font-mono text-2xs">{pct(shift.causes[c] / total)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="evidence">
            <h3
              id="evidence"
              className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted"
            >
              Evidence
            </h3>
            <EvidenceList shift={shift} stations={stations} />
          </section>
          <section aria-labelledby="source">
            <h3
              id="source"
              className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted"
            >
              Source record
            </h3>
            {shift.source ? (
              <div className="rounded border p-3 text-sm">
                <p className="text-2xs text-muted">
                  {SOURCE_MODEL_LABELS[shift.source.model] ?? shift.source.model}
                </p>
                <p className="font-medium">{shift.source.label}</p>
                {shift.source.exists === false && (
                  <p className="mt-1 text-2xs text-muted">This record no longer exists.</p>
                )}
                {link && (
                  <Link to={link} className="mt-2 inline-block text-sm underline">
                    {SOURCE_LINK_TEXT[shift.source.model]}
                  </Link>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted">No linked record.</p>
            )}
          </section>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </Drawer>
  );
}

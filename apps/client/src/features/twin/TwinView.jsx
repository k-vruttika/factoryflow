import { Component, Suspense, lazy, useMemo, useState } from 'react';
import { Skeleton } from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { CauseLegend } from '../bottlenecks/parts.jsx';
import { flowAt, trackIndex, tracksAt } from '@factoryflow/shared';
import { ACTIVE_STATES, STATE_LABELS, frameAt, productTypeOf, sceneLayout } from './frames.js';
import { useTokenColors } from './useTokenColors.js';

const TwinScene = lazy(() => import('./TwinScene.jsx'));

/** True when the browser can create a WebGL context. */
export function canUseWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Shows `fallback` when the 3D scene throws (for example, WebGL lost). */
export class SceneBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const STATE_DOT = {
  process: 'bg-cause-process',
  rework: 'bg-cause-rework',
  changeover: 'bg-cause-changeover',
  breakdown: 'bg-cause-breakdown',
};

/**
 * Machines in flow order with their state and queue at this moment: the keyboard and screen
 * reader way into the twin (and the whole view when WebGL is not available).
 */
export function MachineStrip({ machines, frames, bottleneckId, selectedId, onSelect }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Machines">
      {machines.map((m) => {
        const f = frames.get(m.id);
        const state = f?.state ?? 'idle';
        const isBottleneck = m.id === bottleneckId;
        return (
          <li key={m.id}>
            <button
              type="button"
              onClick={() => onSelect?.(m.id === selectedId ? null : m.id)}
              aria-pressed={m.id === selectedId}
              aria-label={`${m.code} ${m.name}: ${STATE_LABELS[state]}, queue ${f?.queue ?? 0}${isBottleneck ? ', current bottleneck' : ''}`}
              className={cn(
                'flex items-center gap-1.5 rounded border bg-surface/90 px-2 py-1 text-2xs hover:bg-surface2',
                isBottleneck && 'border-bottleneck',
                m.id === selectedId && 'outline outline-2 outline-text',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'h-2 w-2 rounded-full',
                  ACTIVE_STATES.has(state) ? STATE_DOT[state] : 'border border-muted',
                )}
              />
              <span className="font-mono">{m.code}</span>
              <span className="text-muted">{STATE_LABELS[state]}</span>
              <span className="font-mono text-muted">q{Math.round(f?.queue ?? 0)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The 3D twin of a line at simulated second `t` of a run's playback.
 * props: line, playback (or null: the line idle), t, bottleneckId, selectedId, onSelect,
 * animate (live glow), flow (the run's unit flow: units travel and become cartons), followId
 * (a followed unit, drawn larger), className, children (extra controls drawn over the scene).
 */
export function TwinView({
  line,
  playback,
  t,
  bottleneckId,
  selectedId,
  onSelect,
  animate = false,
  flow = null,
  followId = null,
  className,
  children,
}) {
  const colors = useTokenColors();
  const [webgl] = useState(canUseWebGL);
  const layout = useMemo(() => sceneLayout(line), [line]);
  const productType = productTypeOf(line, flow);
  const frame = useMemo(() => frameAt(playback, t ?? 0), [playback, t]);
  // Units of the run's flow (tracked ones) and the cases packed so far.
  const index = useMemo(() => (flow ? trackIndex(flow) : null), [flow]);
  const units = useMemo(() => {
    if (!flow || !index || t === null || t === undefined) return null;
    return {
      stationIds: flow.machines.map((m) => m.id),
      tracks: tracksAt(index, t, flow.machines.length - 1),
      cases: flowAt(flow, t).cases,
      followId,
    };
  }, [flow, index, t, followId]);
  const reduceMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const bottleneck = layout.machines.find((m) => m.id === bottleneckId);
  const label = `3D twin of ${line?.name ?? 'the line'}${
    bottleneck ? `; bottleneck ${bottleneck.code} ${bottleneck.name}` : ''
  }`;

  const fallback = (
    <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted">
      3D view is not available in this browser (WebGL is off). The machine list below shows the same
      states.
    </div>
  );

  return (
    <div
      className={cn(
        'relative flex min-h-0 flex-col overflow-hidden rounded-md border bg-bg',
        className,
      )}
    >
      <div className="relative min-h-0 flex-1">
        {webgl ? (
          <SceneBoundary fallback={fallback}>
            <Suspense
              fallback={<Skeleton label="Loading 3D twin" className="h-full rounded-none" />}
            >
              <TwinScene
                layout={layout}
                frames={frame.machines}
                bottleneckId={bottleneckId}
                selectedId={selectedId}
                onSelect={onSelect}
                colors={colors}
                animate={animate && !reduceMotion}
                label={label}
                units={units}
                productType={productType}
              />
            </Suspense>
          </SceneBoundary>
        ) : (
          fallback
        )}
        {children}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-surface px-3 py-2">
        <MachineStrip
          machines={layout.machines}
          frames={frame.machines}
          bottleneckId={bottleneckId}
          selectedId={selectedId}
          onSelect={onSelect}
        />
        <div className="flex items-center gap-3">
          <CauseLegend />
          <span className="flex items-center gap-1.5 text-2xs text-muted">
            <span
              className="h-2.5 w-2.5 rounded-full border-2 border-bottleneck"
              aria-hidden="true"
            />
            Bottleneck
          </span>
        </div>
      </div>
    </div>
  );
}

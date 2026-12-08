import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useState } from 'react';
import { flowAt, trackIndex, tracksAt } from '@factoryflow/shared';
import { Skeleton } from '../../components/ui';
import { cn } from '../../lib/cn.js';
import { CauseLegend, intervalAt } from '../bottlenecks/parts.jsx';
import { frameAt, plantPlacement, productTypeOf, sceneLayout } from './frames.js';
import { MachineStrip, SceneBoundary, canUseWebGL } from './TwinView.jsx';
import { useLineTwin } from './useLineTwin.js';
import { useTokenColors } from './useTokenColors.js';

const PlantScene = lazy(() => import('./PlantScene.jsx'));

export const PRODUCT_LABELS = {
  liquid: 'Liquid bottling · bottles',
  solid: 'Solid · biscuit boxes',
  powder: 'Powder · pouches',
};

/** Loads a line that is not selected (its latest finished run) and hands it up. */
const LineSource = memo(function LineSource({ lineId, onData }) {
  const data = useLineTwin(lineId);
  useEffect(() => {
    onData(lineId, data);
  }, [lineId, onData, data.line, data.analysis, data.playback, data.flow]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
});

// Per line, things that change only with its data (not with the clock).
const layoutOf = new WeakMap();
const indexOf = new WeakMap();
const cached = (map, key, make) => {
  if (!key) return null;
  if (!map.has(key)) map.set(key, make(key));
  return map.get(key);
};

/**
 * The factory floor with every line. `lines` are the plant's lines (in order); `selected` is
 * the selected line's data { line, playback, flow, analysis } (its chosen or live run); the
 * other lines load their latest finished run here. `t` is the shared clock.
 */
export function PlantView({
  lines,
  selectedLineId,
  selected,
  onSelectLine,
  t,
  bottleneckId,
  selectedId,
  onSelect,
  animate = false,
  className,
  children,
}) {
  const colors = useTokenColors();
  const [webgl] = useState(canUseWebGL);
  const [others, setOthers] = useState({});
  const onData = useCallback((id, data) => setOthers((prev) => ({ ...prev, [id]: data })), []);
  const reduceMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  // Each line at this moment. Lines whose layout has not loaded yet are left out.
  const shown = useMemo(() => {
    const at = t ?? 0;
    return lines
      .map((l) => {
        const data = l.id === selectedLineId ? selected : others[l.id];
        if (!data?.line) return null;
        const layout = cached(layoutOf, data.line, sceneLayout);
        if (layout.machines.length === 0) return null;
        const frames = frameAt(data.playback, at).machines;
        const flow = data.flow;
        const index = cached(indexOf, flow, trackIndex);
        const units =
          flow && t !== null && t !== undefined
            ? {
                stationIds: flow.machines.map((m) => m.id),
                tracks: tracksAt(index, at, flow.machines.length - 1),
                cases: flowAt(flow, at).cases,
                followId: null,
              }
            : null;
        const intervals = data.analysis?.bottleneck?.intervals;
        const lineBottleneck =
          l.id === selectedLineId
            ? bottleneckId
            : t === null || t === undefined || !intervals
              ? (data.analysis?.bottleneck?.primaryId ?? null)
              : (intervalAt(intervals, at)?.machineId ?? null);
        const productType = productTypeOf(data.line, flow);
        return {
          id: l.id,
          name: l.name,
          subtitle: `${PRODUCT_LABELS[productType]}${data.playback ? '' : ' · no finished run'}`,
          layout,
          frames,
          units,
          productType,
          bottleneckId: lineBottleneck,
        };
      })
      .filter(Boolean);
  }, [lines, selectedLineId, selected, others, t, bottleneckId]);

  const placement = useMemo(() => plantPlacement(shown.map((l) => l.layout)), [shown]);
  const focus = shown.find((l) => l.id === selectedLineId);
  const label = `3D factory with ${shown.length} lines; ${focus?.name ?? 'no line'} selected`;

  const fallback = (
    <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted">
      3D view is not available in this browser (WebGL is off). The machine list below shows the
      selected line&apos;s states.
    </div>
  );

  return (
    <div
      className={cn(
        'relative flex min-h-0 flex-col overflow-hidden rounded-md border bg-bg',
        className,
      )}
    >
      {lines
        .filter((l) => l.id !== selectedLineId)
        .map((l) => (
          <LineSource key={l.id} lineId={l.id} onData={onData} />
        ))}
      <div className="relative min-h-0 flex-1">
        {webgl && shown.length > 0 ? (
          <SceneBoundary fallback={fallback}>
            <Suspense
              fallback={<Skeleton label="Loading 3D factory" className="h-full rounded-none" />}
            >
              <PlantScene
                lines={shown}
                placement={placement}
                selectedLineId={selectedLineId}
                onSelectLine={onSelectLine}
                selectedId={selectedId}
                onSelect={onSelect}
                colors={colors}
                animate={animate && !reduceMotion}
                reduceMotion={reduceMotion}
                label={label}
              />
            </Suspense>
          </SceneBoundary>
        ) : webgl ? (
          <Skeleton label="Loading 3D factory" className="h-full rounded-none" />
        ) : (
          fallback
        )}
        {children}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-surface px-3 py-2">
        {focus ? (
          <MachineStrip
            machines={focus.layout.machines}
            frames={focus.frames}
            bottleneckId={focus.bottleneckId}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-3 text-2xs text-muted">
          <CauseLegend />
          <span className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full border-2 border-bottleneck"
              aria-hidden="true"
            />
            Bottleneck
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-cause-rework" aria-hidden="true" />
            Rejected into bin
          </span>
          <span>Each machine changes the product it lets out · click a machine to zoom in</span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-good" aria-hidden="true" />
            Packed case
          </span>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { SOCKET_EVENTS as E } from '@factoryflow/shared';
import { useGetPlaybackQuery, useGetRunAnalysisQuery } from '../../store/analysisApi.js';
import { useGetLineQuery, useListLinesInfiniteQuery } from '../../store/factoryApi.js';
import { useGetSimulationQuery } from '../../store/simulationApi.js';
import { useLineRoom, useRealtimeEvent } from '../../realtime/hooks.js';

/**
 * Everything a twin view needs for one line: the lines to choose from, the saved layout, the
 * run shown (the one asked for, else the latest analysed run of the line), its bottleneck
 * analysis, full results and playback frames.
 *
 * Live: the line's room is watched; when a run of this line computes its first replication
 * (`sim:tick`), the view switches to it and `live` is set (cleared by `endLive`); progress of a
 * run on this line is in `progress`.
 */
export function useTwinData({ lineId: wantedLine, runId: wantedRun }) {
  const lines = useListLinesInfiniteQuery({ limit: 50 });
  const lineList = useMemo(() => lines.data?.pages.flatMap((p) => p.data) ?? [], [lines.data]);
  const lineId = wantedLine || lineList[0]?.id || null;

  const [live, setLive] = useState(null); // { runId, playback }
  const [progress, setProgress] = useState(null); // { runId, completed, total }
  useEffect(() => {
    setLive(null);
    setProgress(null);
  }, [lineId]);

  useLineRoom(lineId);
  useRealtimeEvent(E.SIM_TICK, (p) => {
    if (p.lineId !== lineId) return;
    const n = p.machines[0]?.states.length ?? 0;
    setLive({
      runId: p.runId,
      playback: { ...p, shiftSec: n * p.bucketSec, events: [], status: 'running' },
    });
  });
  useRealtimeEvent(E.SIM_PROGRESS, (p) => {
    if (p.lineId === lineId) setProgress(p.completed >= p.total ? null : p);
  });
  useRealtimeEvent(E.SIM_STATUS, (p) => {
    if (p.lineId === lineId && !['queued', 'running'].includes(p.status)) setProgress(null);
  });

  const runId = live?.runId ?? wantedRun ?? null;
  const line = useGetLineQuery(lineId, { skip: !lineId });
  const analysis = useGetRunAnalysisQuery(runId ? { runId } : { lineId }, { skip: !lineId });
  const shownRun = runId ?? analysis.data?.run.id ?? null;
  const run = useGetSimulationQuery(shownRun, { skip: !shownRun });
  // Stored frames exist once the run has finished; until then the live ones are used.
  const stored = useGetPlaybackQuery(shownRun, {
    skip: !shownRun || (live?.runId === shownRun && run.data?.status !== 'succeeded'),
  });
  const playback =
    stored.data && stored.data.machines?.[0]?.states.length
      ? stored.data
      : live?.runId === shownRun
        ? live.playback
        : null;

  return {
    lines: lineList,
    linesLoading: lines.isLoading,
    linesError: lines.error,
    lineId,
    line: line.data ?? null,
    lineError: line.error,
    lineLoading: line.isLoading,
    analysis: analysis.data ?? null,
    analysisError: analysis.error,
    analysisLoading: analysis.isLoading,
    run: run.data ?? null,
    runId: shownRun,
    playback,
    playbackLoading: stored.isLoading,
    live,
    endLive: () => setLive(null),
    progress,
  };
}

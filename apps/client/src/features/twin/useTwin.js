import { useEffect, useMemo, useRef, useState } from 'react';
import { intervalAt, useReplay } from '../bottlenecks/parts.jsx';
import { frameAt } from './frames.js';
import { useTwinData } from './useTwinData.js';

/**
 * The twin's state for a page: data (useTwinData), one playback clock shared by the twin, the
 * timeline and the KPI tiles, the selected machine, and what is true at the playhead (frame,
 * bottleneck). A run that arrives live starts playing from the beginning.
 */
export function useTwin({ lineId, runId, defaultSpeed = 300 }) {
  const data = useTwinData({ lineId, runId });
  const [speed, setSpeed] = useState(defaultSpeed);
  const [selectedId, setSelectedId] = useState(null);
  const endSec = data.playback?.shiftSec ?? (data.analysis?.run.shiftMinutes ?? 480) * 60;
  const replay = useReplay(endSec, { durationMs: (endSec * 1000) / speed });

  // A new live run: play it from the start.
  const liveRun = data.live?.runId;
  const playRef = useRef(replay);
  playRef.current = replay;
  useEffect(() => {
    if (!liveRun) return;
    playRef.current.reset();
    playRef.current.play();
  }, [liveRun]);

  // Another line: forget the selection and the playhead.
  useEffect(() => {
    setSelectedId(null);
    playRef.current.reset();
  }, [data.lineId]);

  const t = replay.t;
  const frame = useMemo(() => frameAt(data.playback, t ?? 0), [data.playback, t]);
  const intervals = data.analysis?.bottleneck?.intervals;
  const bottleneckId =
    t === null || !intervals
      ? (data.analysis?.bottleneck?.primaryId ?? null)
      : (intervalAt(intervals, t)?.machineId ?? null);
  const liveOn = Boolean(data.live) && replay.playing;

  return {
    ...data,
    replay,
    speed,
    setSpeed,
    endSec,
    selectedId,
    setSelectedId,
    frame,
    bottleneckId,
    liveOn,
  };
}

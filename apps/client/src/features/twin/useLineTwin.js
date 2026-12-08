import { useGetPlaybackQuery, useGetRunAnalysisQuery } from '../../store/analysisApi.js';
import { useGetLineQuery } from '../../store/factoryApi.js';
import { useRunFlow } from '../flow/useRunFlow.js';

/**
 * One line's latest finished run for the factory floor: the line (layout), its bottleneck
 * analysis, the per-minute frames and the unit flow. Lines with no finished run come back
 * with only the line (shown idle).
 */
export function useLineTwin(lineId, { skip = false } = {}) {
  const line = useGetLineQuery(lineId, { skip: skip || !lineId });
  const analysis = useGetRunAnalysisQuery({ lineId }, { skip: skip || !lineId });
  const runId = analysis.data?.run.id ?? null;
  const playback = useGetPlaybackQuery(runId, { skip: skip || !runId });
  const flow = useRunFlow({ runId, lineId, ready: !skip && Boolean(runId) });
  return {
    line: line.data ?? null,
    analysis: analysis.data ?? null,
    playback: playback.data ?? null,
    flow: flow.flow,
    error: line.error ?? null,
  };
}

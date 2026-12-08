import { useEffect, useState } from 'react';
import { SOCKET_EVENTS as E, mergeFlowChunk } from '@factoryflow/shared';
import { useGetRunFlowQuery } from '../../store/analysisApi.js';
import { useRealtimeEvent } from '../../realtime/hooks.js';

/**
 * The unit flow of a run: the stored one once the run has finished (`ready`), else the live
 * chunks (`sim:flow`) streamed while it computes. The caller watches the line's room.
 *
 * Returns { flow, live, complete, knownSec, isLoading, error, refetch }: `knownSec` is how far
 * the flow is known (all of it once complete).
 */
export function useRunFlow({ runId, lineId, ready, shiftSec }) {
  const [live, setLive] = useState(null); // { runId, flow }
  useEffect(() => setLive(null), [lineId]);

  // Every new run of the line is kept (the page may switch to it a moment after its first
  // chunk); only the run shown is returned.
  useRealtimeEvent(E.SIM_FLOW, (chunk) => {
    if (chunk.lineId !== lineId) return;
    setLive((prev) => {
      if (chunk.index === 0) return { runId: chunk.runId, flow: mergeFlowChunk(null, chunk) };
      return prev?.runId === chunk.runId && prev.flow.cases.length === chunk.from
        ? { runId: prev.runId, flow: mergeFlowChunk(prev.flow, chunk) }
        : prev;
    });
  });

  const stored = useGetRunFlowQuery(runId, { skip: !runId || !ready });
  const liveFlow = live && (!runId || live.runId === runId) ? live.flow : null;
  const flow = stored.data?.flow ?? liveFlow;
  const complete = Boolean(stored.data) || Boolean(liveFlow?.complete);
  const end = stored.data?.shiftSec ?? shiftSec ?? (flow ? flow.cases.length * flow.bucketSec : 0);
  return {
    flow,
    live: !stored.data && Boolean(liveFlow),
    complete,
    shiftSec: end,
    knownSec: complete ? end : (liveFlow?.upToSec ?? 0),
    isLoading: stored.isLoading,
    error: stored.error,
    refetch: stored.refetch,
  };
}

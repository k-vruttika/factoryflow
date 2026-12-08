import { useSearchParams } from 'react-router-dom';
import { Boxes } from 'lucide-react';
import { ButtonLink, EmptyState, ErrorState, Panel, Skeleton } from '../components/ui';
import { errorMessage } from '../store/api.js';
import { LineRunPicker, LinePicker } from '../features/twin/pickers.jsx';
import { EventFeed, LiveBadge, MachineInspector, PlaybackBar } from '../features/twin/parts.jsx';
import { PlantView } from '../features/twin/PlantView.jsx';
import { useTwin } from '../features/twin/useTwin.js';
import { useRunFlow } from '../features/flow/useRunFlow.js';
import { useCurrentLine } from '../features/lines/useCurrentLine.js';
import { PageTitle } from '../layout/PageTitle.jsx';

/**
 * /factory-3d?line=&run=: the whole factory floor, every line side by side, with floating
 * controls, the selected line's event feed and a machine inspector. The selected line (and run)
 * is in focus; the other lines play their latest finished run on the same clock.
 */
/** Page heading kept in loading, empty and error states. */
function Page({ title, children }) {
  return (
    <div className="space-y-4">
      <PageTitle pageId="factory-3d">{title}</PageTitle>
      {children}
    </div>
  );
}

export default function Factory3D() {
  const [params] = useSearchParams();
  const current = useCurrentLine();
  // 60× by default: slow enough to watch units move from machine to machine.
  const twin = useTwin({ lineId: current.lineId, runId: params.get('run'), defaultSpeed: 60 });
  const flow = useRunFlow({
    runId: twin.runId,
    lineId: twin.lineId,
    ready: twin.run?.status === 'succeeded',
    shiftSec: twin.endSec,
  });
  const set = ({ line, run }) => current.setLine(line, { run });

  if (twin.linesLoading) {
    return (
      <Page title="3D Factory">
        <Skeleton label="Loading 3D factory" className="h-[36rem]" />
      </Page>
    );
  }
  if (twin.linesError) {
    return (
      <Page title="3D Factory">
        <Panel>
          <ErrorState title="Could not load the lines" message={errorMessage(twin.linesError)} />
        </Panel>
      </Page>
    );
  }
  if (twin.lines.length === 0) {
    return (
      <Page title="3D Factory">
        <Panel>
          <EmptyState
            icon={Boxes}
            title="No lines yet"
            description="Design a line first; the 3D factory is built from its layout."
            action={<ButtonLink to="/line-designer">Open Line Designer</ButtonLink>}
          />
        </Panel>
      </Page>
    );
  }

  const selected = twin.line?.machines.find((m) => m.id === twin.selectedId) ?? null;
  const noRun = !twin.analysisLoading && !twin.runId;
  return (
    <div className="flex h-[calc(100vh-7.5rem)] min-h-[34rem] flex-col gap-3">
      <header className="flex flex-wrap items-center gap-3">
        <PageTitle pageId="factory-3d">3D Factory</PageTitle>
        <LiveBadge on={twin.liveOn} />
        {twin.progress && (
          <span className="text-sm text-muted" role="status">
            Run in progress: replication {twin.progress.completed} of {twin.progress.total}
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <LinePicker lines={twin.lines} value={twin.lineId} onChange={(line) => set({ line })} />
          <LineRunPicker
            lineId={twin.lineId}
            value={params.get('run')}
            onChange={(run) => {
              twin.endLive();
              set({ line: twin.lineId, run });
            }}
          />
        </div>
      </header>

      {twin.lineError ? (
        <Panel>
          <ErrorState title="Could not load the line" message={errorMessage(twin.lineError)} />
        </Panel>
      ) : !twin.line ? (
        <Skeleton label="Loading line" className="flex-1" />
      ) : (
        <PlantView
          className="flex-1"
          lines={twin.lines}
          selectedLineId={twin.lineId}
          selected={{
            line: twin.line,
            playback: twin.playback,
            flow: flow.flow,
            analysis: twin.analysis,
          }}
          onSelectLine={(line) => set({ line })}
          t={twin.replay.t}
          bottleneckId={twin.bottleneckId}
          selectedId={twin.selectedId}
          onSelect={twin.setSelectedId}
          animate={twin.replay.playing}
        >
          {noRun && (
            <div className="absolute left-4 top-4 z-20 max-w-sm rounded-md border bg-surface/95 p-4 text-sm">
              <p className="font-medium">No finished run for this line yet</p>
              <p className="mt-1 text-muted">
                The line is shown idle. Run a simulation to see machine states, queues and the
                bottleneck.
              </p>
              <ButtonLink size="sm" className="mt-3" to="/simulation-runs">
                Open Simulation Runs
              </ButtonLink>
            </div>
          )}
          {twin.runId && (
            <div className="absolute inset-x-4 bottom-4 z-20 max-w-2xl rounded-md border bg-surface/95 px-3 py-2 backdrop-blur">
              <PlaybackBar
                replay={twin.replay}
                endSec={twin.endSec}
                speed={twin.speed}
                onSpeed={twin.setSpeed}
              />
            </div>
          )}
          {selected && (
            <div className="absolute right-4 top-4 z-20 max-h-[calc(100%-2rem)] overflow-y-auto">
              <MachineInspector
                machine={selected}
                frame={twin.frame.machines.get(selected.id)}
                run={twin.run}
                bottleneck={twin.analysis?.bottleneck}
                isBottleneck={selected.id === twin.bottleneckId}
                onClose={() => twin.setSelectedId(null)}
              />
            </div>
          )}
          {twin.runId && !selected && (
            <section
              aria-label="What is happening"
              className="absolute right-4 top-4 z-20 w-80 rounded-md border bg-surface/95 p-3"
            >
              <h2 className="mb-2 text-sm font-semibold">What is happening on {twin.line.name}</h2>
              <EventFeed
                events={twin.playback?.events}
                shifts={twin.analysis?.shifts}
                t={twin.replay.t}
                stations={twin.analysis?.stations ?? []}
              />
            </section>
          )}
        </PlantView>
      )}
    </div>
  );
}

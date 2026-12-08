import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Boxes, Maximize2, Sparkles } from 'lucide-react';
import {
  CAUSE_LABELS,
  formatSimClock,
  formatSimDuration,
  runRejectRate,
  simulatedOee,
} from '@factoryflow/shared';
import {
  ButtonLink,
  EmptyState,
  ErrorState,
  KpiTile,
  Panel,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui';
import { FlowView } from '../features/flow/LazyFlowView.jsx';
import { useRunFlow } from '../features/flow/useRunFlow.js';
import { errorMessage } from '../store/api.js';
import { useListSuggestionsQuery } from '../store/aiApi.js';
import { bestVerified, formatGain, formatGainCi } from '../features/ai/format.js';
import { BottleneckTimeline } from '../features/bottlenecks/parts.jsx';
import { formatHalfWidth, formatKpi, formatPercent } from '../features/simulations/format.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { EventFeed, LiveBadge, MachineInspector, PlaybackBar } from '../features/twin/parts.jsx';
import { TwinView } from '../features/twin/TwinView.jsx';
import { useTwin } from '../features/twin/useTwin.js';
import { PageTitle } from '../layout/PageTitle.jsx';
import { GettingStarted } from '../features/onboarding/GettingStarted.jsx';
import { LinesOverview } from '../features/lines/LinesOverview.jsx';
import { useCurrentLine } from '../features/lines/useCurrentLine.js';

/**
 * Where disruptions hurt most in this run: the machine and cause whose shifts held the
 * bottleneck longest (the AI insight card's stand-in until module 09).
 */
function topDisruption(shifts) {
  const byKey = new Map();
  for (const s of shifts ?? []) {
    if (s.cause === 'process') continue;
    const key = `${s.to.id}|${s.cause}`;
    const g = byKey.get(key) ?? { machine: s.to, cause: s.cause, sec: 0, count: 0 };
    g.sec += s.durationSec;
    g.count += 1;
    byKey.set(key, g);
  }
  return [...byKey.values()].sort((a, b) => b.sec - a.sec)[0] ?? null;
}

function InsightCard({ analysis }) {
  const top = topDisruption(analysis?.shifts);
  const runId = analysis?.run?.id;
  const suggestions = useListSuggestionsQuery({ runId }, { skip: !runId });
  const best = bestVerified(suggestions.data?.data);
  return (
    <Panel
      title="Insight"
      info="From this run's bottleneck analysis"
      actions={<Sparkles className="h-4 w-4 text-muted" aria-hidden="true" />}
    >
      {top ? (
        <p className="text-sm leading-relaxed">
          <strong className="font-semibold">
            {CAUSE_LABELS[top.cause]} at {top.machine.code} {top.machine.name}
          </strong>{' '}
          took the bottleneck {top.count} time{top.count === 1 ? '' : 's'}, for{' '}
          <span className="font-mono">{formatSimDuration(top.sec)}</span> of the shift. Reducing it
          is the first lever to try.
        </p>
      ) : (
        <p className="text-sm text-muted">
          No disruption moved the bottleneck in this run: the line is limited by normal processing
          at its slowest machine.
        </p>
      )}
      {best ? (
        <div className="mt-3 rounded border border-good/60 p-2 text-sm">
          <p className="text-2xs font-medium uppercase tracking-wide text-muted">Verified fix</p>
          <p className="font-medium">{best.title}</p>
          <p>
            <strong className="font-mono">{formatGain(best.gain)}</strong>{' '}
            <span className="text-2xs text-muted">{formatGainCi(best.gain)}</span>
          </p>
        </div>
      ) : (
        <p className="mt-3 text-2xs text-muted">No verified AI fix for this run yet.</p>
      )}
      {runId && (
        <Link className="mt-2 inline-block text-sm underline" to={`/ai-analysis?run=${runId}`}>
          {best ? 'See all suggestions' : 'Ask the AI assistant'}
        </Link>
      )}
    </Panel>
  );
}

/** / : the Command Center (SYNOPSIS 11.3). */
/** Page heading kept in loading, empty and error states. */
function Page({ title, children }) {
  return (
    <div className="space-y-4">
      <PageTitle pageId="command-center">{title}</PageTitle>
      {children}
    </div>
  );
}

export default function CommandCenter() {
  const [params] = useSearchParams();
  const current = useCurrentLine();
  const twin = useTwin({ lineId: current.lineId, runId: params.get('run') });
  const chooseLine = (line) => current.setLine(line, {}); // another line: drop the run
  const { run, analysis, replay } = twin;
  const [view, setView] = useState('twin');
  const [followId, setFollowId] = useState(null);
  const flow = useRunFlow({
    runId: twin.runId,
    lineId: twin.lineId,
    ready: run?.status === 'succeeded',
    shiftSec: twin.endSec,
  });

  const oee = useMemo(() => (run?.status === 'succeeded' ? simulatedOee(run) : null), [run]);
  const rejectRate = run?.status === 'succeeded' ? runRejectRate(run) : null;
  const stations = analysis?.stations ?? [];
  const bottleneckStation = stations.find((s) => s.id === twin.bottleneckId);
  const primary = analysis?.bottleneck?.machines.find(
    (m) => m.id === analysis.bottleneck.primaryId,
  );

  if (twin.linesLoading) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading Command Center">
        <PageTitle pageId="command-center">Command Center</PageTitle>
        <div className="grid grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <KpiTile key={i} label="…" loading />
          ))}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (twin.linesError) {
    return (
      <Page title="Command Center">
        <Panel>
          <ErrorState title="Could not load the plant" message={errorMessage(twin.linesError)} />
        </Panel>
      </Page>
    );
  }
  if (twin.lines.length === 0) {
    return (
      <Page title="Command Center">
        <GettingStarted lineCount={0} />
        <Panel>
          <EmptyState
            icon={Boxes}
            title="No lines yet"
            description="Design a production line, then run a simulation to fill the Command Center."
            action={<ButtonLink to="/line-designer">Open Line Designer</ButtonLink>}
          />
        </Panel>
      </Page>
    );
  }

  const status = twin.liveOn
    ? null
    : twin.progress
      ? 'Run in progress'
      : replay.playing
        ? 'Replay'
        : 'Paused';
  return (
    <div className="space-y-4">
      {/* 1. What is happening? */}
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border bg-surface px-4 py-2.5">
        <PageTitle pageId="command-center" className="text-lg">
          Command Center
        </PageTitle>
        <LinePicker lines={twin.lines} value={twin.lineId} onChange={chooseLine} />
        <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <div className="flex gap-1.5">
            <dt className="text-muted">Run</dt>
            <dd className="font-mono text-2xs leading-5">
              {twin.runId ? twin.runId.slice(-8) : '—'}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-muted">Simulated time</dt>
            <dd className="font-mono text-2xs leading-5">{formatSimClock(replay.t ?? 0)}</dd>
          </div>
        </dl>
        <div className="ml-auto flex items-center gap-3" role="status">
          <LiveBadge on={twin.liveOn} />
          {status && <span className="text-sm text-muted">{status}</span>}
          {twin.progress && (
            <span className="font-mono text-2xs text-muted">
              {twin.progress.completed}/{twin.progress.total}
            </span>
          )}
        </div>
      </header>

      <GettingStarted lineCount={twin.lines.length} />

      <LinesOverview selectedId={twin.lineId} onSelect={chooseLine} />

      {/* 2. How is it performing? */}
      <div className="grid grid-cols-4 gap-4">
        <KpiTile
          label="Throughput"
          loading={twin.analysisLoading}
          value={run?.ci ? formatKpi('throughputPerHour', run.ci.throughputPerHour.mean) : '—'}
          unit="units/h"
          trend={
            run?.ci ? formatHalfWidth('throughputPerHour', run.ci.throughputPerHour) : undefined
          }
        />
        <KpiTile
          label="OEE (simulated)"
          loading={twin.analysisLoading}
          value={oee ? formatPercent(oee.oee) : '—'}
          trend={
            oee
              ? `A ${formatPercent(oee.availability, 0)} × P ${formatPercent(oee.performance, 0)} × Q ${formatPercent(oee.quality, 0)}`
              : undefined
          }
        />
        <KpiTile
          label={replay.t === null ? 'Primary bottleneck' : 'Current bottleneck'}
          loading={twin.analysisLoading}
          value={bottleneckStation?.code ?? '—'}
          unit={bottleneckStation?.name}
          bottleneck={replay.playing && Boolean(bottleneckStation)}
          trend={
            primary
              ? replay.t === null
                ? `${formatPercent(primary.share, 0)} of the shift`
                : `Primary ${primary.code}: ${formatPercent(primary.share, 0)} of the shift`
              : undefined
          }
        />
        <KpiTile
          label="Reject rate"
          loading={twin.analysisLoading}
          value={rejectRate === null ? '—' : formatPercent(rejectRate)}
          trend={
            run?.ci ? `${formatKpi('rejects', run.ci.rejects.mean)} rejects per shift` : undefined
          }
        />
      </div>

      {/* 3. Where is the problem?  5. What should I do? */}
      <div className="grid grid-cols-[minmax(0,1fr)_22rem] gap-4">
        <Tabs value={view} onValueChange={setView} className="min-w-0">
          <TabsList aria-label="Line views">
            <TabsTrigger value="twin">3D twin</TabsTrigger>
            <TabsTrigger value="flow">Flow</TabsTrigger>
          </TabsList>
          <TabsContent value="twin">
            {!twin.line ? (
              twin.lineError ? (
                <Panel>
                  <ErrorState
                    title="Could not load the line"
                    message={errorMessage(twin.lineError)}
                  />
                </Panel>
              ) : (
                <Skeleton label="Loading 3D twin" className="h-[30rem]" />
              )
            ) : (
              <TwinView
                className="h-[30rem]"
                line={twin.line}
                playback={twin.playback}
                t={replay.t}
                bottleneckId={twin.bottleneckId}
                selectedId={twin.selectedId}
                onSelect={twin.setSelectedId}
                animate={replay.playing}
                flow={flow.flow}
                followId={followId}
              >
                <div className="absolute right-3 top-3 z-20">
                  <ButtonLink
                    size="sm"
                    variant="secondary"
                    to={`/factory-3d?line=${twin.lineId}${params.get('run') ? `&run=${params.get('run')}` : ''}`}
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Full screen
                  </ButtonLink>
                </div>
                {twin.selectedId && (
                  <div className="absolute left-3 top-3 z-20 max-h-[calc(100%-1.5rem)] overflow-y-auto">
                    <MachineInspector
                      machine={twin.line.machines.find((m) => m.id === twin.selectedId)}
                      frame={twin.frame.machines.get(twin.selectedId)}
                      run={run}
                      bottleneck={analysis?.bottleneck}
                      isBottleneck={twin.selectedId === twin.bottleneckId}
                      onClose={() => twin.setSelectedId(null)}
                    />
                  </div>
                )}
                {!twin.runId && !twin.analysisLoading && (
                  <div className="absolute bottom-3 left-3 z-20 max-w-sm rounded-md border bg-surface/95 p-3 text-sm">
                    No finished run for this line yet.{' '}
                    <ButtonLink
                      size="sm"
                      variant="secondary"
                      className="ml-1"
                      to="/simulation-runs"
                    >
                      Run a simulation
                    </ButtonLink>
                  </div>
                )}
              </TwinView>
            )}
          </TabsContent>
          <TabsContent value="flow">
            <FlowView
              data={flow}
              hasRun={Boolean(twin.runId)}
              followId={followId}
              onFollow={setFollowId}
              emptyAction={<ButtonLink to="/simulation-runs">Run a simulation</ButtonLink>}
            />
          </TabsContent>
        </Tabs>
        <div className="space-y-4">
          <InsightCard analysis={analysis} />
          <Panel title="Live event feed" info="The last simulated hour before the playhead">
            <EventFeed
              events={twin.playback?.events}
              shifts={analysis?.shifts}
              t={replay.t}
              stations={stations}
            />
          </Panel>
        </div>
      </div>

      {/* 4. Why did it happen? */}
      {analysis?.bottleneck ? (
        <Panel
          title="Bottleneck timeline"
          subtitle={`${analysis.run.scenarioName} · seed ${analysis.run.seed} · replication 1`}
          actions={
            <PlaybackBar
              className="w-[34rem]"
              replay={replay}
              endSec={twin.endSec}
              speed={twin.speed}
              onSpeed={twin.setSpeed}
            />
          }
        >
          <BottleneckTimeline
            stations={stations}
            intervals={analysis.bottleneck.intervals}
            shifts={analysis.shifts}
            endSec={twin.endSec}
            selectedShiftId={null}
            onSelectShift={(id) => {
              const shift = analysis.shifts.find((x) => x.id === id);
              if (shift) replay.seek(shift.t);
            }}
            replay={replay}
            controls={false}
          />
        </Panel>
      ) : (
        twin.runId && (
          <Panel title="Bottleneck timeline">
            <p className="text-sm text-muted">
              {twin.progress || twin.live
                ? 'The timeline appears when the run finishes.'
                : 'This run has no bottleneck analysis; run it again from Simulation Runs.'}
            </p>
          </Panel>
        )
      )}
    </div>
  );
}

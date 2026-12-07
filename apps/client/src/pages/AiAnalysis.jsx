import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bot, CheckCircle2, FlaskConical, Send, Sparkles, Trash2, XCircle } from 'lucide-react';
import {
  AI_PROVIDER_LABELS,
  CAUSE_LABELS,
  PERMISSIONS,
  SUGGESTION_STATUS_LABELS,
  formatSimClock,
} from '@factoryflow/shared';
import {
  Badge,
  Button,
  ButtonLink,
  EmptyState,
  ErrorState,
  Panel,
  Skeleton,
  StatusChip,
  useToast,
} from '../components/ui';
import { canAccess } from '../auth/access.js';
import { useCurrentUser } from '../auth/hooks.js';
import { cn } from '../lib/cn.js';
import { errorMessage } from '../store/api.js';
import { useGetRunAnalysisQuery } from '../store/analysisApi.js';
import { useListSimulationsInfiniteQuery } from '../store/simulationApi.js';
import {
  useApplySuggestionMutation,
  useAskAiMutation,
  useClearConversationMutation,
  useCreateSuggestionsMutation,
  useGetConversationQuery,
  useListSuggestionsQuery,
  useVerifySuggestionMutation,
} from '../store/aiApi.js';
import { formatChange, formatGain, formatGainCi } from '../features/ai/format.js';
import { inputClass } from '../features/line-designer/parts.jsx';
import { useCurrentLine } from '../features/lines/useCurrentLine.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

const P = PERMISSIONS;
const PROMPTS = [
  'Why did the bottleneck shift?',
  'What limits throughput?',
  'Which fix should I try first?',
];
const n0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

function Page({ actions, children }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle pageId="ai-analysis">AI Analysis</PageTitle>
        {actions}
      </div>
      {children}
    </div>
  );
}

/** The chat beside the run: streamed answers grounded in the run's data. */
function ChatPanel({ runId }) {
  const conv = useGetConversationQuery(runId);
  const [ask, askState] = useAskAiMutation();
  const [clear, clearState] = useClearConversationMutation();
  const [text, setText] = useState('');
  const { toast } = useToast();
  const logRef = useRef(null);
  const messages = conv.data?.messages ?? [];
  const last = messages.at(-1)?.content;

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, last]);

  async function send(message) {
    const q = message.trim();
    if (!q || askState.isLoading) return;
    setText('');
    const r = await ask({ runId, message: q });
    if (r.error) {
      setText(q);
      toast({
        title: 'The assistant could not answer',
        description: errorMessage(r.error),
        tone: 'alert',
      });
    }
  }

  return (
    <Panel
      title="Ask about this run"
      subtitle={
        conv.data
          ? `${AI_PROVIDER_LABELS[conv.data.ai.provider]} · answers use only this run’s data`
          : 'Answers use only this run’s data'
      }
      actions={
        messages.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => clear(runId)}
            disabled={clearState.isLoading || askState.isLoading}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </Button>
        )
      }
      className="flex h-[calc(100vh-11rem)] min-h-[520px] flex-col"
    >
      <div
        ref={logRef}
        role="log"
        aria-label="Conversation"
        aria-live="polite"
        className="-mx-1 flex-1 space-y-3 overflow-y-auto px-1"
      >
        {conv.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : conv.error ? (
          <ErrorState message={errorMessage(conv.error)} onRetry={conv.refetch} />
        ) : messages.length === 0 ? (
          <EmptyState
            icon={Bot}
            title="Ask anything about this run"
            description="Why the bottleneck moved, what limits throughput, or where to start."
          />
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                'max-w-[92%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm leading-relaxed',
                m.role === 'user' ? 'ml-auto bg-text text-bg' : 'border bg-surface2',
              )}
            >
              <span className="sr-only">{m.role === 'user' ? 'You: ' : 'Assistant: '}</span>
              {m.content || (m.streaming && <span className="text-muted">Thinking…</span>)}
            </div>
          ))
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {PROMPTS.map((p) => (
          <Button
            key={p}
            variant="secondary"
            size="sm"
            onClick={() => send(p)}
            disabled={askState.isLoading}
          >
            {p}
          </Button>
        ))}
      </div>
      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <label className="flex-1">
          <span className="sr-only">Your question</span>
          <textarea
            rows={2}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            placeholder="Ask about this run…"
            className={cn(inputClass, 'h-auto resize-none py-2')}
          />
        </label>
        <Button type="submit" disabled={!text.trim() || askState.isLoading}>
          <Send className="h-4 w-4" aria-hidden="true" />
          Send
        </Button>
      </form>
    </Panel>
  );
}

function SuggestionCard({ s, canRun, canApprove }) {
  const [verify, verifyState] = useVerifySuggestionMutation();
  const [apply, applyState] = useApplySuggestionMutation();
  const { toast } = useToast();
  const proven = s.status === 'verified' || s.status === 'applied';
  const run = async (fn, title) => {
    const r = await fn(s.id);
    if (r.error) toast({ title, description: errorMessage(r.error), tone: 'alert' });
    return r;
  };
  return (
    <article
      aria-label={s.title}
      className={cn('space-y-2 rounded-lg border p-3', proven && 'border-good/60')}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">{s.title}</h3>
          <p className="text-2xs text-muted">
            For {CAUSE_LABELS[s.cause].toLowerCase()} at{' '}
            <span className="font-mono">{s.target.code}</span> {s.target.name}
          </p>
        </div>
        <Badge tone={proven ? 'good' : s.cause}>{SUGGESTION_STATUS_LABELS[s.status]}</Badge>
      </header>
      <p className="text-sm text-muted">{s.rationale}</p>
      <ul className="space-y-0.5 text-sm" aria-label="Changes">
        {s.changes.map((c) => {
          const f = formatChange(c);
          return (
            <li key={`${c.machineId}-${c.field}`}>
              <span className="font-mono">{c.machineCode}</span> {f.label}:{' '}
              <span className="font-mono">{f.from}</span> →{' '}
              <span className="font-mono">{f.to}</span>
            </li>
          );
        })}
      </ul>
      {proven && (
        <p className="text-sm">
          <CheckCircle2 className="mr-1 inline h-4 w-4 text-good" aria-hidden="true" />
          <strong className="font-mono">{formatGain(s.gain)}</strong>{' '}
          <span className="text-2xs text-muted">{formatGainCi(s.gain)}</span>
        </p>
      )}
      {s.status === 'rejected' && (
        <p className="text-sm text-muted">
          <XCircle className="mr-1 inline h-4 w-4" aria-hidden="true" />
          {s.reason} Measured: <span className="font-mono">{formatGain(s.gain)}</span>{' '}
          <span className="text-2xs">{formatGainCi(s.gain)}</span>
        </p>
      )}
      {s.status === 'proposed' && (
        <p className="text-2xs text-muted">Gain unknown until re-simulation proves it.</p>
      )}
      {s.status === 'failed' && <p className="text-2xs text-muted">{s.reason}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {canRun && (s.status === 'proposed' || s.status === 'failed') && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => run(verify, 'Could not start the re-simulation')}
            disabled={verifyState.isLoading}
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            Verify by re-simulation
          </Button>
        )}
        {s.status === 'verifying' && (
          <StatusChip status="live">Re-simulating with the same seed…</StatusChip>
        )}
        {canApprove && s.status === 'verified' && (
          <Button
            size="sm"
            onClick={async () => {
              const r = await run(apply, 'Could not apply the fix');
              if (r.data)
                toast({
                  title: `Scenario ${r.data.scenario.name} created`,
                  description: 'Run it from Simulation Runs.',
                  tone: 'good',
                });
            }}
            disabled={applyState.isLoading}
          >
            Apply as new scenario
          </Button>
        )}
        {s.appliedScenarioId && (
          <Link
            className="text-sm underline"
            to={`/simulation-runs/scenarios/${s.appliedScenarioId}`}
          >
            Open the scenario
          </Link>
        )}
        {s.verifyRunId && (
          <Link
            className="text-2xs text-muted underline"
            to={`/simulation-runs/runs/${s.verifyRunId}`}
          >
            Re-simulation run
          </Link>
        )}
      </div>
    </article>
  );
}

function SuggestionsPanel({ runId, shifts }) {
  const user = useCurrentUser();
  const canRun = canAccess(user?.role, P.RUN_SIMULATIONS);
  const canApprove = canAccess(user?.role, P.APPROVE_CHANGES);
  const list = useListSuggestionsQuery({ runId });
  const [create, createState] = useCreateSuggestionsMutation();
  const [shiftId, setShiftId] = useState('');
  const { toast } = useToast();
  const disruptions = (shifts ?? []).filter((s) => s.cause !== 'process');
  const all = list.data?.data ?? [];
  const groups = [
    ['Verified', all.filter((s) => s.status === 'verified' || s.status === 'applied')],
    [
      'Waiting for verification',
      all.filter((s) => ['proposed', 'verifying', 'failed'].includes(s.status)),
    ],
    ['Rejected: no proven gain', all.filter((s) => s.status === 'rejected')],
  ];

  async function suggest() {
    const r = await create({ runId, shiftId: shiftId || null });
    if (r.error) {
      toast({
        title: 'Could not get suggestions',
        description: errorMessage(r.error),
        tone: 'alert',
      });
    } else if (r.data.data.length === 0) {
      toast({
        title: 'No usable fix this time',
        description: r.data.dropped.map((d) => `${d.title}: ${d.issues.join('; ')}`).join(' · '),
      });
    }
  }

  return (
    <Panel
      title="Suggestions"
      info="Each fix is re-simulated with the same seed; a gain is shown only when it is proven"
      actions={
        canRun && (
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="ai-shift">
              Fix for
            </label>
            <select
              id="ai-shift"
              className={cn(inputClass, 'w-64')}
              value={shiftId}
              onChange={(e) => setShiftId(e.target.value)}
            >
              <option value="">The biggest disruption</option>
              {disruptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatSimClock(s.t)} · {CAUSE_LABELS[s.cause]} at {s.to.code}
                </option>
              ))}
            </select>
            <Button onClick={suggest} disabled={createState.isLoading}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {createState.isLoading ? 'Thinking…' : 'Suggest fixes'}
            </Button>
          </div>
        )
      }
    >
      {list.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : list.error ? (
        <ErrorState message={errorMessage(list.error)} onRetry={list.refetch} />
      ) : all.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No suggestions for this run yet"
          description={
            canRun
              ? 'Ask for fixes: they target the cause behind the bottleneck and are verified by re-simulation.'
              : 'Someone who runs simulations can ask for fixes.'
          }
        />
      ) : (
        <div className="space-y-5">
          {groups.map(([title, items]) =>
            items.length ? (
              <section key={title} aria-label={title} className="space-y-2">
                <h3 className="text-2xs font-medium uppercase tracking-wide text-muted">
                  {title} ({items.length})
                </h3>
                {items.map((s) => (
                  <SuggestionCard key={s.id} s={s} canRun={canRun} canApprove={canApprove} />
                ))}
              </section>
            ) : null,
          )}
        </div>
      )}
    </Panel>
  );
}

/** /ai-analysis: chat beside the run, verified vs rejected suggestions (module 09). */
export default function AiAnalysis() {
  const [params, setParams] = useSearchParams();
  const current = useCurrentLine();
  const asked = params.get('run');
  const linked = useGetRunAnalysisQuery({ runId: asked }, { skip: !asked });
  // A linked run shows its own line.
  const lineId = (asked && linked.data?.run.lineId) || current.lineId;
  const runs = useListSimulationsInfiniteQuery(
    { status: 'succeeded', lineId: lineId ?? undefined, limit: 50 },
    { skip: current.isLoading || (asked && linked.isLoading) },
  );
  const runList = runs.data?.pages.flatMap((p) => p.data) ?? [];
  const runId = asked || runList[0]?.id || '';
  const analysis = useGetRunAnalysisQuery({ runId }, { skip: !runId });
  const linePicker = (
    <LinePicker
      lines={current.lines}
      value={lineId}
      onChange={(line) => current.setLine(line, {})}
    />
  );

  if (current.isLoading || runs.isLoading || (asked && linked.isLoading)) {
    return (
      <Page>
        <Skeleton className="h-96 w-full" />
      </Page>
    );
  }
  if (runs.error) {
    return (
      <Page>
        <ErrorState message={errorMessage(runs.error)} onRetry={runs.refetch} />
      </Page>
    );
  }
  if (!runId) {
    return (
      <Page actions={linePicker}>
        <Panel>
          <EmptyState
            icon={Bot}
            title="No finished runs yet"
            description="The assistant explains a finished simulation run of this line. Run a scenario first."
            action={<ButtonLink to="/simulation-runs">Go to Simulation Runs</ButtonLink>}
          />
        </Panel>
      </Page>
    );
  }
  const a = analysis.data;
  const primary = a?.stations.find((s) => s.id === a?.bottleneck?.primaryId);
  const tp = a?.run.ci?.throughputPerHour;

  return (
    <Page
      actions={
        <div className="flex items-center gap-3">
          {linePicker}
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted">Run</span>
            <select
              className={cn(inputClass, 'w-80')}
              value={runId}
              onChange={(e) => setParams({ line: lineId, run: e.target.value }, { replace: true })}
            >
              {!runList.some((r) => r.id === runId) && <option value={runId}>Selected run</option>}
              {runList.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.scenarioName} · seed {r.seed} · {new Date(r.createdAt).toLocaleString('en-IN')}
                </option>
              ))}
            </select>
          </label>
        </div>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(380px,440px)] gap-4">
        <div className="min-w-0 space-y-4">
          <Panel title="The run" subtitle={a ? a.run.scenarioName : undefined}>
            {analysis.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : analysis.error ? (
              <ErrorState message={errorMessage(analysis.error)} onRetry={analysis.refetch} />
            ) : (
              <dl className="grid grid-cols-4 gap-4 text-sm">
                <div>
                  <dt className="text-2xs text-muted">Throughput</dt>
                  <dd className="font-mono text-lg">
                    {n0.format(a.run.kpis?.throughputPerHour ?? 0)}
                    <span className="text-2xs text-muted">
                      {' '}
                      units/h{tp?.halfWidth != null && ` ±${n0.format(tp.halfWidth)}`}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-2xs text-muted">Primary bottleneck</dt>
                  <dd className="font-mono text-lg">
                    {primary ? `${primary.code}` : '–'}
                    <span className="font-sans text-2xs text-muted"> {primary?.name}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-2xs text-muted">Bottleneck shifts</dt>
                  <dd className="font-mono text-lg">{a.bottleneck?.shiftCount ?? 0}</dd>
                </div>
                <div>
                  <dt className="text-2xs text-muted">Seed · replications</dt>
                  <dd className="font-mono text-lg">
                    {a.run.seed} · {a.run.replications}
                  </dd>
                </div>
              </dl>
            )}
          </Panel>
          <SuggestionsPanel runId={runId} shifts={a?.shifts} />
        </div>
        <ChatPanel key={runId} runId={runId} />
      </div>
    </Page>
  );
}

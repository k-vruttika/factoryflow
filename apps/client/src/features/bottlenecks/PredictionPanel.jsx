import { BrainCircuit } from 'lucide-react';
import { CAUSE_LABELS, PERMISSIONS, formatSimClock } from '@factoryflow/shared';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Panel,
  Skeleton,
  useToast,
} from '../../components/ui';
import { canAccess } from '../../auth/access.js';
import { useCurrentUser } from '../../auth/hooks.js';
import { errorMessage } from '../../store/api.js';
import {
  useGetPredictionModelQuery,
  useGetRunPredictionQuery,
  useTrainPredictionMutation,
} from '../../store/analysisApi.js';
import { formatDateTime } from '../../lib/format.js';

const pct = (v) => (v == null ? '–' : `${(v * 100).toFixed(0)}%`);

function Metric({ label, value, baseline }) {
  return (
    <div>
      <dt className="text-2xs text-muted">{label}</dt>
      <dd className="font-mono text-lg">
        {value}
        {baseline != null && (
          <span className="ml-1 text-2xs text-muted">vs {baseline} baseline</span>
        )}
      </dd>
    </div>
  );
}

/**
 * Bottleneck prediction (module 07) for the run on screen: the line's model and how it scored
 * on hold-out runs, and the run's early warnings checked against what happened.
 */
export function PredictionPanel({ run }) {
  const user = useCurrentUser();
  const canTrain = canAccess(user?.role, PERMISSIONS.RUN_SIMULATIONS);
  const model = useGetPredictionModelQuery(run.lineId);
  const m = model.data?.model;
  const prediction = useGetRunPredictionQuery(run.id, { skip: !m });
  const [train, trainState] = useTrainPredictionMutation();
  const { toast } = useToast();

  async function onTrain() {
    const r = await train(run.lineId);
    toast(
      r.error
        ? { title: 'Could not train the model', description: errorMessage(r.error), tone: 'alert' }
        : {
            title: `Prediction model v${r.data.model.version} trained`,
            description: `On ${r.data.model.runs.train} runs, tested on ${r.data.model.runs.test}.`,
            tone: 'good',
          },
    );
  }

  const actions = canTrain && (
    <Button size="sm" variant="secondary" onClick={onTrain} disabled={trainState.isLoading}>
      <BrainCircuit className="h-3.5 w-3.5" aria-hidden="true" />
      {trainState.isLoading ? 'Training…' : m ? 'Retrain' : 'Train model'}
    </Button>
  );

  if (model.isLoading) {
    return (
      <Panel title="Prediction">
        <Skeleton className="h-24 w-full" />
      </Panel>
    );
  }
  if (model.error) {
    return (
      <Panel title="Prediction">
        <ErrorState message={errorMessage(model.error)} onRetry={model.refetch} />
      </Panel>
    );
  }
  if (!m) {
    const { runs, needed } = model.data;
    return (
      <Panel
        title="Prediction"
        info="Which machine becomes the bottleneck next, and why"
        actions={actions}
      >
        <EmptyState
          icon={BrainCircuit}
          title="No prediction model for this line yet"
          description={
            runs >= needed
              ? `${runs} finished runs are ready to learn from.`
              : `It learns from finished runs of this line: ${runs} of at least ${needed} so far.`
          }
        />
      </Panel>
    );
  }

  const mt = m.metrics;
  const p = prediction.data?.prediction;
  return (
    <Panel
      title="Prediction"
      subtitle={`Model v${m.version} · ${m.horizonMin} min ahead · trained ${formatDateTime(m.trainedAt)} on ${m.runs.train} runs, tested on ${m.runs.test}`}
      actions={actions}
    >
      <dl className="grid grid-cols-4 gap-4">
        <Metric
          label="Next bottleneck right"
          value={pct(mt.machineAccuracy)}
          baseline={pct(mt.baselineMachineAccuracy)}
        />
        <Metric
          label="Cause right"
          value={pct(mt.causeAccuracy)}
          baseline={pct(mt.baselineCauseAccuracy)}
        />
        <Metric label="Shifts warned in advance" value={pct(mt.warnedShare)} />
        <Metric
          label="Mean warning lead"
          value={mt.meanLeadMin == null ? '–' : `${mt.meanLeadMin.toFixed(1)} min`}
        />
      </dl>
      <p className="mt-1 text-2xs text-muted">
        On hold-out runs. Baseline: no prediction (the current bottleneck stays).
      </p>
      <h3 className="mb-2 mt-4 text-2xs font-medium uppercase tracking-wide text-muted">
        Early warnings in this run
      </h3>
      {prediction.isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : prediction.error?.data?.error?.details?.modelMachines ? (
        <OtherMachines details={prediction.error.data?.error?.details} />
      ) : prediction.error ? (
        <ErrorState message={errorMessage(prediction.error)} onRetry={prediction.refetch} />
      ) : (
        <DataTable
          caption="Early warnings"
          rows={p?.alerts.map((a, i) => ({ ...a, id: String(i) }))}
          emptyTitle="No early warnings in this run"
          columns={[
            { key: 't', header: 'At', mono: true, render: (a) => formatSimClock(a.t * 60) },
            {
              key: 'machine',
              header: 'Predicted bottleneck',
              render: (a) => (
                <span>
                  <span className="font-mono">{a.machine.code}</span> {a.machine.name}
                </span>
              ),
            },
            {
              key: 'cause',
              header: 'Likely cause',
              render: (a) => <Badge tone={a.cause}>{CAUSE_LABELS[a.cause]}</Badge>,
            },
            {
              key: 'probability',
              header: 'Probability',
              align: 'right',
              mono: true,
              render: (a) => pct(a.probability),
            },
            {
              key: 'happened',
              header: 'Outcome',
              render: (a) =>
                a.happened ? (
                  <span>
                    Happened <span className="font-mono">{a.leadMin} min</span> later
                  </span>
                ) : (
                  <span className="text-muted">Did not happen</span>
                ),
            },
          ]}
        />
      )}
      {p && (
        <p className="mt-2 text-2xs text-muted">
          {p.summary.warned} of {p.summary.shifts} bottleneck shifts in this run were warned in
          advance.
        </p>
      )}
    </Panel>
  );
}

/** A run of the line as it was before a machine was added or removed: not an error. */
function OtherMachines({ details }) {
  const list = (codes) => (codes?.length ? codes.join(' → ') : null);
  const run = list(details?.runMachines);
  const model = list(details?.modelMachines);
  return (
    <EmptyState
      title="This run is of a different line layout"
      description={
        <>
          The model knows the line as{' '}
          {model ? <span className="font-mono">{model}</span> : 'it was'}, but this run was
          simulated with {run ? <span className="font-mono">{run}</span> : 'other machines'}. Pick a
          run of the current line. After changing the line, run it at least twice, then retrain.
        </>
      }
    />
  );
}

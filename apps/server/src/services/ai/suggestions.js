import mongoose from 'mongoose';
import {
  RUN_KPIS,
  RUN_STATUSES,
  SOCKET_EVENTS,
  SUGGESTION_STATUSES as S,
  VERIFY_KPI,
  VERIFY_MIN_RELATIVE_GAIN,
  aiFixProposalSchema,
  applyFix,
  describeChange,
  resolveFix,
  scenarioConfigSchema,
} from '@factoryflow/shared';
import { summarize } from '@factoryflow/sim-engine';
import { AppError, conflict, notFound } from '../../errors.js';
import {
  AiSuggestion,
  BottleneckShift,
  Scenario,
  SimulationRun,
  toScenarioDto,
} from '../../models/index.js';
import { publishToPlant } from '../../realtime/bus.js';
import { writeAudit } from '../audit.js';
import { createVerificationRun, runSettledListeners } from '../simulations.js';
import { buildRunContext, fixPrompt, pickTarget } from './context.js';

const SHIFT_LIMIT = 500;

/** A finished run in scope with its shifts, ready for grounding. */
export async function loadFinishedRun(scope, runId) {
  const run = await SimulationRun.scoped(scope).findById(runId).lean();
  if (!run) throw notFound('Simulation not found');
  if (run.status !== RUN_STATUSES.SUCCEEDED) {
    throw conflict('The AI works on finished runs; wait for this run to finish');
  }
  const shifts = await BottleneckShift.find({ runId: run._id })
    .sort({ sec: 1 })
    .limit(SHIFT_LIMIT)
    .lean();
  return { run, shifts, context: buildRunContext(run, shifts) };
}

const announce = (s) =>
  publishToPlant(s.plantId, SOCKET_EVENTS.AI_SUGGESTION, {
    id: String(s._id),
    runId: String(s.runId),
    status: s.status,
  });

/**
 * Ask the AI for fixes for a shift's cause (or the run's biggest disruption) and keep the
 * valid ones as proposed. A fix must change only fields that address the cause, improve them
 * within realistic bounds, and give a valid config; the rest are dropped with the reasons.
 */
export async function proposeSuggestions(req, { runId, shiftId }, ai) {
  const { run, context } = await loadFinishedRun(req.plantScope, runId);
  let shift = null;
  if (shiftId) {
    shift = await BottleneckShift.findOne({ _id: shiftId, runId: run._id }).lean();
    if (!shift) throw notFound('Shift not found in this run');
  }
  const target = pickTarget(context, shift);
  if (!target.machine) throw conflict('The run has no machine to improve');
  const ctrl = new AbortController();
  req.on?.('close', () => ctrl.abort());
  const raw = await ai.proposeFixes({
    ...fixPrompt(context, target),
    context,
    target,
    signal: ctrl.signal,
  });
  const parsed = aiFixProposalSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(502, 'AI_UNAVAILABLE', 'The AI returned fixes in an unexpected shape');
  }
  const dropped = [];
  const docs = [];
  for (const proposal of parsed.data.suggestions) {
    const { changes, issues } = resolveFix(run.config, target.cause, proposal.changes);
    const config = issues.length ? null : applyFix(run.config, changes);
    if (config && !scenarioConfigSchema.safeParse(config).success) {
      issues.push('The changed configuration is not valid');
    }
    if (issues.length) {
      dropped.push({ title: proposal.title, issues });
      continue;
    }
    docs.push({
      plantId: run.plantId,
      lineId: run.lineId,
      runId: run._id,
      scenarioId: run.scenarioId,
      shiftId: target.shiftId,
      cause: target.cause,
      target: { id: target.machine.id, code: target.machine.code, name: target.machine.name },
      title: proposal.title,
      rationale: proposal.rationale,
      changes,
      provider: ai.provider,
      status: S.PROPOSED,
      createdBy: req.user.id,
    });
  }
  const saved = docs.length ? await AiSuggestion.insertMany(docs) : [];
  saved.forEach(announce);
  req.log?.info({ runId, proposed: saved.length, dropped: dropped.length }, 'AI fixes proposed');
  return { suggestions: saved.map((d) => d.toObject()), dropped };
}

/** Start (or restart after a failure) the re-simulation of a proposed fix. */
export async function verifySuggestion(req, id, jobs) {
  const suggestion = await AiSuggestion.scoped(req.plantScope).findById(id).lean();
  if (!suggestion) throw notFound('Suggestion not found');
  if (![S.PROPOSED, S.FAILED].includes(suggestion.status)) {
    throw conflict(`This fix is already ${suggestion.status}`);
  }
  const baseRun = await SimulationRun.findById(suggestion.runId).lean();
  if (!baseRun) throw conflict('The run this fix is for no longer exists');
  const claimed = await AiSuggestion.findOneAndUpdate(
    { _id: suggestion._id, status: suggestion.status },
    { $set: { status: S.VERIFYING, reason: null, gain: null, kpis: null } },
    { returnDocument: 'after' },
  ).lean();
  if (!claimed) throw conflict('The fix changed; reload it');
  try {
    const run = await createVerificationRun({
      baseRun,
      config: applyFix(baseRun.config, suggestion.changes),
      suggestionId: suggestion._id,
      userId: req.user.id,
      jobs,
    });
    const updated = await AiSuggestion.findByIdAndUpdate(
      suggestion._id,
      { $set: { verifyRunId: run._id } },
      { returnDocument: 'after' },
    ).lean();
    announce(updated);
    return updated;
  } catch (err) {
    await AiSuggestion.updateOne(
      { _id: suggestion._id },
      { $set: { status: suggestion.status, reason: 'Could not queue the re-simulation' } },
    );
    throw err;
  }
}

/**
 * The gain of a fix from paired replications (same seeds, common random numbers): the mean of
 * the per-replication differences in the verify KPI with its 95% interval.
 */
export function pairedGain(baseRun, verifyRun, kpi = VERIFY_KPI) {
  const before = (baseRun.perReplication ?? []).map((r) => r.kpis?.[kpi]);
  const after = (verifyRun.perReplication ?? []).map((r) => r.kpis?.[kpi]);
  const n = Math.min(before.length, after.length);
  const diffs = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(before[i]) && Number.isFinite(after[i])) diffs.push(after[i] - before[i]);
  }
  const d = summarize(diffs);
  const baseline = baseRun.kpis?.[kpi] ?? 0;
  const afterMean = verifyRun.kpis?.[kpi] ?? 0;
  return {
    kpi,
    baseline,
    after: afterMean,
    delta: d.mean ?? afterMean - baseline,
    lo: d.lo,
    hi: d.hi,
    relative: baseline ? (d.mean ?? afterMean - baseline) / baseline : null,
    n: d.n,
  };
}

/**
 * Proven: the 95% interval of the paired gain is above zero (with one replication, the
 * difference is positive) and the mean gain is at least VERIFY_MIN_RELATIVE_GAIN of the
 * baseline, so a statistically real but negligible gain is not shown as a win.
 */
export function isProven(gain) {
  const significant = gain.lo === null ? gain.n === 1 && gain.delta > 0 : gain.lo > 0;
  const worthwhile =
    gain.baseline > 0 ? gain.delta / gain.baseline >= VERIFY_MIN_RELATIVE_GAIN : gain.delta > 0;
  return significant && worthwhile;
}

/** Settle a fix when its verification run ends (registered as a run-settled listener). */
export async function settleVerification(run) {
  if (run.purpose !== 'verification' || !run.suggestionId) return;
  const suggestion = await AiSuggestion.findById(run.suggestionId).lean();
  if (!suggestion || String(suggestion.verifyRunId) !== String(run._id)) return;
  if (suggestion.status !== S.VERIFYING) return;
  let update;
  if (run.status === RUN_STATUSES.SUCCEEDED) {
    const [baseRun, verifyRun] = await Promise.all([
      SimulationRun.findById(suggestion.runId).lean(),
      SimulationRun.findById(run._id).lean(),
    ]);
    if (!baseRun || !verifyRun) return;
    const gain = pairedGain(baseRun, verifyRun);
    const proven = isProven(gain);
    update = {
      status: proven ? S.VERIFIED : S.REJECTED,
      gain,
      kpis: RUN_KPIS.map(({ key }) => ({
        key,
        before: baseRun.kpis?.[key] ?? null,
        after: verifyRun.kpis?.[key] ?? null,
      })),
      reason: proven
        ? null
        : 'Re-simulation showed no proven throughput gain of at least 0.5% (the 95% interval includes zero, or the gain is negligible)',
      verifiedAt: new Date(),
    };
  } else {
    update = {
      status: S.FAILED,
      reason:
        run.status === RUN_STATUSES.CANCELLED
          ? 'The re-simulation was cancelled'
          : `The re-simulation failed${run.error ? `: ${run.error}` : ''}`,
    };
  }
  const saved = await AiSuggestion.findOneAndUpdate(
    { _id: suggestion._id, status: S.VERIFYING, verifyRunId: run._id },
    { $set: update },
    { returnDocument: 'after' },
  ).lean();
  if (saved) announce(saved);
}
runSettledListeners.add(settleVerification);

/** "Line A baseline + M02 fix", then "... 2", ...: the first name free on the line. */
async function freeScenarioName(source, base) {
  const stem = base.slice(0, 74);
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? stem : `${stem} ${n}`;
    const taken = await Scenario.exists({
      plantId: source.plantId,
      lineId: source.lineId,
      name,
    }).collation({ locale: 'en', strength: 2 });
    if (!taken) return name;
  }
  return `${stem} ${Date.now()}`.slice(0, 80);
}

/**
 * Apply a verified fix: a new scenario under the run's scenario with the verified config (the
 * run's config plus the fix, exactly what was re-simulated). Audited, in one transaction.
 */
export async function applySuggestion(req, id) {
  const suggestion = await AiSuggestion.scoped(req.plantScope).findById(id).lean();
  if (!suggestion) throw notFound('Suggestion not found');
  if (suggestion.status !== S.VERIFIED) {
    throw conflict('Only a verified fix can be applied');
  }
  const [baseRun, source] = await Promise.all([
    SimulationRun.findById(suggestion.runId).lean(),
    Scenario.findById(suggestion.scenarioId).lean(),
  ]);
  if (!baseRun || !source) throw conflict('The run or scenario of this fix no longer exists');
  const config = applyFix(baseRun.config, suggestion.changes);
  const changes = suggestion.changes.map(describeChange);
  const name = await freeScenarioName(source, `${source.name} + ${suggestion.target.code} fix`);
  let scenario;
  let applied;
  await mongoose.connection.transaction(async (session) => {
    [scenario] = await Scenario.create(
      [
        {
          plantId: source.plantId,
          lineId: source.lineId,
          name,
          description: `AI fix (verified): ${suggestion.title}`.slice(0, 500),
          config,
          parentId: source._id,
          history: [{ version: 1, at: new Date(), by: req.user.id, action: 'clone', changes }],
          createdBy: req.user.id,
          updatedBy: req.user.id,
        },
      ],
      { session },
    );
    applied = await AiSuggestion.findOneAndUpdate(
      { _id: suggestion._id, status: S.VERIFIED },
      {
        $set: {
          status: S.APPLIED,
          appliedScenarioId: scenario._id,
          appliedBy: req.user.id,
          appliedAt: new Date(),
        },
      },
      { returnDocument: 'after', session },
    ).lean();
    if (!applied) throw conflict('The fix was applied by someone else; reload it');
    await writeAudit(
      req,
      {
        action: 'scenario.create',
        entityType: 'scenario',
        entityId: scenario._id,
        plantId: scenario.plantId,
        summary: `Created scenario ${scenario.name} from a verified AI fix`,
        after: { name: scenario.name, parentId: String(source._id), changes },
      },
      { session },
    );
    await writeAudit(
      req,
      {
        action: 'aiSuggestion.apply',
        entityType: 'aiSuggestion',
        entityId: suggestion._id,
        plantId: suggestion.plantId,
        summary: `Applied verified AI fix "${suggestion.title}" as scenario ${scenario.name}`,
        before: { status: S.VERIFIED, scenarioId: String(source._id) },
        after: { status: S.APPLIED, scenarioId: String(scenario._id), changes },
      },
      { session },
    );
  });
  announce(applied);
  return { suggestion: applied, scenario: toScenarioDto(scenario.toObject()) };
}

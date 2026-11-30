import {
  CAUSE_LABELS,
  FIX_FIELDS,
  RUN_KPIS,
  fieldsForCause,
  formatSimClock,
  formatSimDuration,
} from '@factoryflow/shared';

const r = (v, d = 2) => (typeof v === 'number' ? Number(v.toFixed(d)) : v);

/**
 * The grounding of every AI call: a compact, structured summary of one finished run (KPIs with
 * their 95% intervals, machines with parameters and results, bottleneck shares and the longest
 * cause-attributed shifts). The model only sees this, so answers stay tied to the run's data.
 */
export function buildRunContext(run, shifts = []) {
  const results = new Map((run.machines ?? []).map((m) => [m.id, m]));
  const shares = new Map((run.bottleneck?.machines ?? []).map((m) => [m.id, m]));
  const stations = (run.config?.stations ?? []).map((s) => {
    const m = results.get(s.id);
    const b = shares.get(s.id);
    return {
      id: s.id,
      code: s.code,
      name: s.name,
      type: s.type,
      speedPerMin: s.speed,
      mtbfMin: s.mtbfMin,
      mttrMin: s.mttrMin,
      changeoverMin: { sameType: s.changeover.sameTypeMin, crossType: s.changeover.crossTypeMin },
      rejectRate: s.rejectRate,
      bufferInFront: s.bufferCapacity,
      utilisation: r(m?.utilisation?.mean, 3),
      stateShare: m?.stateShare
        ? Object.fromEntries(Object.entries(m.stateShare).map(([k, v]) => [k, r(v, 3)]))
        : null,
      bottleneckShare: r(b?.share ?? 0, 3),
      bottleneckCauseSec: b?.causes ?? null,
    };
  });
  const primary = stations.find((s) => s.id === run.bottleneck?.primaryId) ?? null;
  const kpis = Object.fromEntries(
    RUN_KPIS.map(({ key }) => [
      key,
      { mean: r(run.ci?.[key]?.mean ?? run.kpis?.[key]), ci95: r(run.ci?.[key]?.halfWidth) },
    ]),
  );
  const disruptions = shifts
    .filter((s) => s.cause !== 'process')
    .sort((a, b) => b.durationSec - a.durationSec)
    .slice(0, 12)
    .map((s) => ({
      id: String(s._id ?? s.id),
      at: formatSimClock(s.sec ?? s.t),
      from: s.from.code,
      to: s.to.code,
      toId: s.to.id,
      cause: s.cause,
      causeShare: r(s.causeShare),
      held: formatSimDuration(s.durationSec),
      durationSec: s.durationSec,
      summary: s.summary,
    }));
  return {
    run: {
      scenario: run.scenarioName,
      seed: run.seed,
      replications: run.replications,
      shiftMinutes: run.shiftMinutes,
    },
    kpis,
    stations,
    primary: primary ? { id: primary.id, code: primary.code, name: primary.name } : null,
    shiftCount: run.bottleneck?.shiftCount ?? shifts.length,
    disruptions,
  };
}

/** The disruption a fix is for: a given shift, else the machine and cause that held longest. */
export function pickTarget(context, shift = null) {
  if (shift) {
    return {
      shiftId: String(shift._id),
      cause: shift.cause,
      machine: context.stations.find((s) => s.id === shift.to.id) ?? null,
    };
  }
  const totals = new Map();
  for (const d of context.disruptions) {
    const key = `${d.toId}|${d.cause}`;
    totals.set(key, (totals.get(key) ?? 0) + d.durationSec);
  }
  const best = [...totals.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) {
    const [id, cause] = best[0].split('|');
    return { shiftId: null, cause, machine: context.stations.find((s) => s.id === id) ?? null };
  }
  // No disruption moved the bottleneck: normal processing at the primary bottleneck.
  const id = context.primary?.id;
  const machine =
    context.stations.find((s) => s.id === id) ??
    [...context.stations].sort((a, b) => a.speedPerMin - b.speedPerMin)[0] ??
    null;
  return { shiftId: null, cause: 'process', machine };
}

const dataBlock = (context) => {
  const { stations, ...rest } = context;
  return JSON.stringify({
    ...rest,
    disruptions: rest.disruptions.map(({ toId, durationSec, id, ...d }) => d),
    stations: stations.map(({ id, ...s }) => s),
  });
};

export function chatSystemPrompt(context) {
  return [
    "You are FactoryFlow's production-line analyst. Answer questions about one simulation run.",
    'Use only the run data below. Cite machine codes and numbers from it. If the data does not',
    'answer the question, say so. Bottleneck causes are: process (normal processing), rework,',
    'changeover and breakdown. Never promise a gain for a fix: any gain is unknown until the fix',
    'is re-simulated in the Suggestions panel. Answer in plain text, at most 180 words, short',
    'paragraphs or "- " bullets, no markdown headings.',
    '',
    `RUN DATA: ${dataBlock(context)}`,
  ].join('\n');
}

export function fixPrompt(context, target) {
  const fields = fieldsForCause(target.cause)
    .map((f) => `${f} (${FIX_FIELDS[f].label}, ${FIX_FIELDS[f].better} is better)`)
    .join('; ');
  return {
    system: [
      'You propose configuration fixes for a production line simulation. Every fix will be',
      're-simulated with the same seed and kept only if throughput rises measurably. Return JSON:',
      '{"suggestions":[{"title":string,"rationale":string,"changes":[{"machineCode":string,"field":string,"to":number}]}]}',
      `Propose 1 to 2 fixes, each with 1 to 3 changes. Allowed fields for this cause: ${fields}.`,
      'Speed may rise at most 50%, MTBF at most triple, MTTR fall at most 75%, buffers at most',
      'tenfold. reject rate is a fraction 0-1. Ground the rationale in the run data.',
      '',
      `RUN DATA: ${dataBlock(context)}`,
    ].join('\n'),
    prompt:
      `Target: ${CAUSE_LABELS[target.cause].toLowerCase()} at ` +
      `${target.machine?.code} ${target.machine?.name}. Propose fixes for it.`,
  };
}

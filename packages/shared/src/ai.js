import { z } from 'zod';
import { isoDateSchema, listQuerySchema, objectIdSchema, sortSchema } from './common.js';
import { CAUSE_VALUES } from './analysis.js';

// AI assistant and verified suggestions (module 09, SYNOPSIS 9.3). The AI explains a run and
// proposes fixes; a fix is a configuration change that is re-simulated with the same seed and
// shown with its gain only when the gain is proven (95% interval above zero).

export const AI_PROVIDERS = Object.freeze(['mock', 'gemini']);
export const AI_PROVIDER_LABELS = Object.freeze({
  mock: 'Offline assistant',
  gemini: 'Gemini',
});

export const AI_LIMITS = Object.freeze({
  messageChars: 2000,
  /** Messages kept per conversation (user and assistant). */
  conversationMessages: 40,
  /** Past messages sent to the model with a new question. */
  historyToModel: 12,
  suggestionsPerRequest: 3,
  changesPerFix: 3,
});

/** The KPI a fix must improve to be verified. */
export const VERIFY_KPI = 'throughputPerHour';
/** A verified gain must also be worth having: at least this share of the baseline. */
export const VERIFY_MIN_RELATIVE_GAIN = 0.005;

export const SUGGESTION_STATUSES = Object.freeze({
  PROPOSED: 'proposed',
  VERIFYING: 'verifying',
  VERIFIED: 'verified',
  /** Re-simulated, no proven gain. Kept and shown as rejected (SYNOPSIS 9.3: "otherwise logged"). */
  REJECTED: 'rejected',
  /** The verification run failed or was cancelled; it can be verified again. */
  FAILED: 'failed',
  APPLIED: 'applied',
});
export const SUGGESTION_STATUS_VALUES = Object.freeze(Object.values(SUGGESTION_STATUSES));
export const SUGGESTION_STATUS_LABELS = Object.freeze({
  proposed: 'Not verified',
  verifying: 'Re-simulating',
  verified: 'Verified',
  rejected: 'No gain',
  failed: 'Verification failed',
  applied: 'Applied',
});

const round = (v, digits) => Number(v.toFixed(digits));
const pct = (v) => `${Number((v * 100).toFixed(2))}%`;

/**
 * What a fix may change, per machine. `causes` ties a field to the bottleneck causes it can
 * address (the fix must match the cause it is for); a buffer helps with any cause. `better`
 * is the direction of an improvement and `bound(from)` the furthest a single fix may go, so
 * proposals stay realistic (a filler does not become three times faster).
 */
export const FIX_FIELDS = Object.freeze({
  speed: {
    label: 'speed',
    causes: ['process'],
    better: 'higher',
    bound: (from) => Math.min(10_000, from * 1.5),
    digits: 1,
    format: (v) => `${v}/min`,
    get: (s) => s.speed,
    set: (s, v) => ({ ...s, speed: v }),
  },
  mtbfMin: {
    label: 'MTBF',
    causes: ['breakdown'],
    better: 'higher',
    bound: (from) => Math.min(1_000_000, from * 3),
    digits: 0,
    format: (v) => `${v} min`,
    get: (s) => s.mtbfMin,
    set: (s, v) => ({ ...s, mtbfMin: v }),
  },
  mttrMin: {
    label: 'MTTR',
    causes: ['breakdown'],
    better: 'lower',
    bound: (from) => from * 0.25,
    digits: 1,
    format: (v) => `${v} min`,
    get: (s) => s.mttrMin,
    set: (s, v) => ({ ...s, mttrMin: v }),
  },
  rejectRate: {
    label: 'reject rate',
    causes: ['rework'],
    better: 'lower',
    bound: () => 0,
    digits: 4,
    format: pct,
    get: (s) => s.rejectRate,
    set: (s, v) => ({ ...s, rejectRate: v }),
  },
  changeoverSameMin: {
    label: 'changeover (same type)',
    causes: ['changeover'],
    better: 'lower',
    bound: () => 0,
    digits: 1,
    format: (v) => `${v} min`,
    get: (s) => s.changeover.sameTypeMin,
    set: (s, v) => ({ ...s, changeover: { ...s.changeover, sameTypeMin: v } }),
  },
  changeoverCrossMin: {
    label: 'changeover (cross type)',
    causes: ['changeover'],
    better: 'lower',
    bound: () => 0,
    digits: 1,
    format: (v) => `${v} min`,
    get: (s) => s.changeover.crossTypeMin,
    set: (s, v) => ({ ...s, changeover: { ...s.changeover, crossTypeMin: v } }),
  },
  bufferCapacity: {
    label: 'buffer in front',
    causes: CAUSE_VALUES,
    better: 'higher',
    bound: (from) => Math.min(100_000, Math.max(from * 10, from + 200)),
    digits: 0,
    format: (v) => `${v} units`,
    get: (s) => s.bufferCapacity,
    set: (s, v) => ({ ...s, bufferCapacity: v }),
  },
});
export const FIX_FIELD_VALUES = Object.freeze(Object.keys(FIX_FIELDS));

/** Fields that can address a cause, for prompts and the offline assistant. */
export const fieldsForCause = (cause) =>
  FIX_FIELD_VALUES.filter((f) => FIX_FIELDS[f].causes.includes(cause));

/** "M02 Filler · MTBF: 600 min → 900 min" */
export function describeChange(change) {
  const field = FIX_FIELDS[change.field];
  const name = [change.machineCode, change.machineName].filter(Boolean).join(' ');
  return `${name} · ${field.label}: ${field.format(change.from)} → ${field.format(change.to)}`;
}

/**
 * Check a proposed fix against a run's config and the cause it is for. Changes name machines
 * by code (what the AI sees); they come back resolved with the machine id, name and the value
 * before. Returns { changes, issues }: a fix with any issue is not used.
 */
export function resolveFix(config, cause, proposed) {
  const stations = config?.stations ?? [];
  const byCode = new Map(stations.map((s) => [String(s.code).toUpperCase(), s]));
  const issues = [];
  const changes = [];
  const seen = new Set();
  if (!proposed?.length) issues.push('The fix changes nothing');
  if ((proposed?.length ?? 0) > AI_LIMITS.changesPerFix) {
    issues.push(`At most ${AI_LIMITS.changesPerFix} changes per fix`);
  }
  for (const p of (proposed ?? []).slice(0, AI_LIMITS.changesPerFix)) {
    const station = byCode.get(String(p.machineCode ?? '').toUpperCase());
    const field = FIX_FIELDS[p.field];
    if (!station) {
      issues.push(`Unknown machine ${p.machineCode}`);
      continue;
    }
    if (!field) {
      issues.push(`${station.code}: ${p.field} cannot be changed by a fix`);
      continue;
    }
    if (!field.causes.includes(cause)) {
      issues.push(`${station.code}: ${field.label} does not address ${cause}`);
      continue;
    }
    const key = `${station.id}|${p.field}`;
    if (seen.has(key)) {
      issues.push(`${station.code}: ${field.label} is changed twice`);
      continue;
    }
    seen.add(key);
    const from = field.get(station);
    const to = round(Number(p.to), field.digits);
    if (!Number.isFinite(to)) {
      issues.push(`${station.code}: ${field.label} needs a number`);
      continue;
    }
    const improves = field.better === 'higher' ? to > from : to < from;
    if (!improves) {
      issues.push(`${station.code}: ${field.label} ${field.format(to)} is not an improvement`);
      continue;
    }
    const limit = round(field.bound(from), field.digits);
    const beyond = field.better === 'higher' ? to > limit : to < limit;
    if (beyond) {
      issues.push(`${station.code}: ${field.label} beyond ${field.format(limit)} is not realistic`);
      continue;
    }
    if (p.field === 'mttrMin' && to <= 0) {
      issues.push(`${station.code}: MTTR must stay above 0`);
      continue;
    }
    changes.push({
      machineId: station.id,
      machineCode: station.code,
      machineName: station.name,
      field: p.field,
      from,
      to,
    });
  }
  return { changes, issues };
}

/** The config with a fix applied (pure). Changes are resolved ones (machineId, field, to). */
export function applyFix(config, changes) {
  const stations = config.stations.map((s) =>
    changes
      .filter((c) => c.machineId === s.id)
      .reduce((acc, c) => FIX_FIELDS[c.field].set(acc, c.to), s),
  );
  return { ...config, stations };
}

// ---- API ----

const message = z
  .string()
  .trim()
  .min(1, 'Type a question')
  .max(AI_LIMITS.messageChars, `At most ${AI_LIMITS.messageChars} characters`);

/** POST /ai/chat: one question about a finished run. The answer streams back (SSE). */
export const aiChatSchema = z.object({ runId: objectIdSchema, message }).strict();
/** GET and DELETE /ai/chat?runId= : your conversation about a run. */
export const aiChatQuerySchema = z.object({ runId: objectIdSchema });

/** POST /ai/suggestions: fixes for a shift's cause, or for the run's biggest disruption. */
export const createSuggestionsSchema = z
  .object({ runId: objectIdSchema, shiftId: objectIdSchema.nullable().optional() })
  .strict();

export const SUGGESTION_SORT_FIELDS = Object.freeze(['createdAt']);
export const suggestionListQuerySchema = listQuerySchema.extend({
  sort: sortSchema(SUGGESTION_SORT_FIELDS).default('-createdAt'),
  runId: objectIdSchema.optional(),
  lineId: objectIdSchema.optional(),
  status: z.enum(SUGGESTION_STATUS_VALUES).optional(),
  plantId: objectIdSchema.optional(),
});

/** What the model must return when asked for fixes (validated before anything is saved). */
export const aiFixProposalSchema = z.object({
  suggestions: z
    .array(
      z.object({
        title: z.string().trim().min(3).max(100),
        rationale: z.string().trim().min(3).max(600),
        changes: z
          .array(
            z.object({
              machineCode: z.string().trim().min(1).max(10),
              field: z.string().trim().min(1).max(40),
              to: z.coerce.number(),
            }),
          )
          .min(1)
          .max(AI_LIMITS.changesPerFix),
      }),
    )
    .max(AI_LIMITS.suggestionsPerRequest),
});

// ---- response shapes ----

const userRef = z.object({ id: objectIdSchema, name: z.string() }).nullable();

export const aiChangeSchema = z.object({
  machineId: objectIdSchema,
  machineCode: z.string(),
  machineName: z.string(),
  field: z.enum(FIX_FIELD_VALUES),
  from: z.number(),
  to: z.number(),
});

export const aiGainSchema = z.object({
  kpi: z.string(),
  baseline: z.number(),
  after: z.number(),
  /** Mean of the paired differences (same seeds), with its 95% interval. */
  delta: z.number(),
  lo: z.number().nullable(),
  hi: z.number().nullable(),
  relative: z.number().nullable(),
  n: z.number().int(),
});

export const aiSuggestionSchema = z.object({
  id: objectIdSchema,
  plantId: objectIdSchema,
  lineId: objectIdSchema,
  runId: objectIdSchema,
  scenarioId: objectIdSchema,
  shiftId: objectIdSchema.nullable(),
  cause: z.enum(CAUSE_VALUES),
  target: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  title: z.string(),
  rationale: z.string(),
  changes: z.array(aiChangeSchema),
  provider: z.enum(AI_PROVIDERS),
  status: z.enum(SUGGESTION_STATUS_VALUES),
  verifyRunId: objectIdSchema.nullable(),
  /** Set once verified or rejected: never shown before the re-simulation. */
  gain: aiGainSchema.nullable(),
  kpis: z
    .array(
      z.object({ key: z.string(), before: z.number().nullable(), after: z.number().nullable() }),
    )
    .nullable(),
  reason: z.string().nullable(),
  appliedScenarioId: objectIdSchema.nullable(),
  createdBy: userRef,
  appliedBy: userRef,
  verifiedAt: isoDateSchema.nullable(),
  appliedAt: isoDateSchema.nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});

export const aiMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  provider: z.enum(AI_PROVIDERS).nullable(),
  at: isoDateSchema,
});

export const aiConversationSchema = z.object({
  runId: objectIdSchema,
  messages: z.array(aiMessageSchema),
  ai: z.object({ provider: z.enum(AI_PROVIDERS), model: z.string() }),
});

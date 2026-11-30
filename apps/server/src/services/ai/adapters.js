import { CAUSE_LABELS, ERROR_CODES } from '@factoryflow/shared';
import { AppError } from '../../errors.js';

const unavailable = (message) => new AppError(502, ERROR_CODES.AI_UNAVAILABLE, message);

/**
 * All AI calls go through one adapter (SYNOPSIS 9.3): Gemini, or the offline mock.
 *   chat({ system, messages, context, signal }) -> async iterable of text chunks
 *   proposeFixes({ system, prompt, context, target, signal }) -> raw JSON object
 * `context` is the structured run summary; Gemini reads it from the system prompt, the mock
 * reads it directly. `fetchImpl` is injectable for tests.
 */
export function createAiAdapter(config, { fetchImpl = globalThis.fetch } = {}) {
  if (config.AI_PROVIDER === 'gemini') {
    return createGeminiAdapter({
      apiKey: config.GEMINI_API_KEY,
      model: config.GEMINI_MODEL,
      timeoutMs: config.AI_TIMEOUT,
      fetchImpl,
    });
  }
  return createMockAdapter();
}

// ---- Gemini ----

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export function createGeminiAdapter({ apiKey, model, timeoutMs = 60_000, fetchImpl = fetch }) {
  const call = async (method, body, signal, sse = false) => {
    const url = `${GEMINI_BASE}/models/${model}:${method}${sse ? '?alt=sse' : ''}`;
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.any([
          signal ?? new AbortController().signal,
          AbortSignal.timeout(timeoutMs),
        ]),
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw unavailable(
        `The AI service did not answer (${err.name === 'TimeoutError' ? 'timeout' : err.message})`,
      );
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let detail = '';
      try {
        detail = JSON.parse(text)?.error?.message ?? '';
      } catch {
        /* not JSON */
      }
      throw unavailable(`The AI service returned ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    return res;
  };
  const textOf = (data) =>
    (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  const toContents = (messages) =>
    messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  return {
    provider: 'gemini',
    model,
    async *chat({ system, messages, signal }) {
      const res = await call(
        'streamGenerateContent',
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: toContents(messages),
          generationConfig: { temperature: 0.3, maxOutputTokens: 1024 },
        },
        signal,
        true,
      );
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          const text = textOf(JSON.parse(payload));
          if (text) yield text;
        }
      }
    },
    async proposeFixes({ system, prompt, signal }) {
      const res = await call(
        'generateContent',
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        },
        signal,
      );
      const text = textOf(await res.json());
      try {
        return JSON.parse(text);
      } catch {
        throw unavailable('The AI service returned fixes that are not valid JSON');
      }
    },
  };
}

// ---- offline mock ----

const pct = (v) => `${Math.round((v ?? 0) * 100)}%`;
const num = (v, d = 0) => (typeof v === 'number' ? v.toFixed(d) : '?');

/** Deterministic answers built from the run summary: works offline, in tests and in e2e. */
export function answerFromContext(context, question) {
  const q = question.toLowerCase();
  const p = context.stations.find((s) => s.id === context.primary?.id);
  const top = context.disruptions[0];
  const tp = context.kpis.throughputPerHour;
  if (/why|shift|move|cause/.test(q)) {
    if (!top) {
      return `No disruption moved the bottleneck in this run. ${p ? `${p.code} ${p.name} limits the line at normal processing speed (${p.speedPerMin}/min), holding the bottleneck ${pct(p.bottleneckShare)} of the time.` : ''}`;
    }
    return [
      `The bottleneck shifted ${context.shiftCount} times. The longest disruption: ${top.summary}`,
      `It held the bottleneck at ${top.to} for ${top.held}; ${CAUSE_LABELS[top.cause].toLowerCase()} took ${pct(top.causeShare)} of ${top.to}'s active time.`,
    ].join('\n\n');
  }
  if (/fix|improve|should|recommend|try|increase|raise/.test(q)) {
    const target = top
      ? `${CAUSE_LABELS[top.cause].toLowerCase()} at ${top.to}`
      : `processing speed at ${p?.code ?? 'the slowest machine'}`;
    return [
      `The first lever is ${target}.`,
      top?.cause === 'breakdown'
        ? '- Raise its MTBF (preventive maintenance) or cut its MTTR (spares at the line).'
        : top?.cause === 'changeover'
          ? '- Shorten its changeovers (prepare the next product while the line runs).'
          : top?.cause === 'rework'
            ? '- Lower the reject rate at the station sending units back.'
            : '- Raise the speed of the bottleneck machine.',
      '- A larger buffer in front of it can absorb short stops.',
      'Use "Suggest fixes" to get concrete changes; each gain is shown only after re-simulation proves it.',
    ].join('\n');
  }
  return [
    `This run (${context.run.replications} replications, ${context.run.shiftMinutes} min shifts) makes ${num(tp.mean)} units/h (±${num(tp.ci95)} at 95%).`,
    p
      ? `${p.code} ${p.name} is the primary bottleneck, holding it ${pct(p.bottleneckShare)} of the time at ${pct(p.utilisation)} utilisation.`
      : 'No primary bottleneck was detected.',
    top ? `The longest disruption: ${top.summary}` : 'No disruption moved the bottleneck.',
  ].join('\n\n');
}

/** Rule-based fixes for the target's cause (what a careful engineer would try first). */
export function fixesFromContext(context, target) {
  const m = target.machine;
  if (!m) return { suggestions: [] };
  const buffer = {
    title: `Larger buffer in front of ${m.code}`,
    rationale: `${CAUSE_LABELS[target.cause]} at ${m.code} starves or blocks its neighbours; a larger buffer (${m.bufferInFront} → ${m.bufferInFront * 3} units) lets the line ride through short stops.`,
    changes: [{ machineCode: m.code, field: 'bufferCapacity', to: m.bufferInFront * 3 }],
  };
  const byCause = {
    breakdown: {
      title: `Preventive maintenance on ${m.code}`,
      rationale: `Breakdowns at ${m.code} moved the bottleneck. Raising MTBF ${m.mtbfMin} → ${Math.round(m.mtbfMin * 2)} min and cutting MTTR ${m.mttrMin} → ${Number((m.mttrMin * 0.6).toFixed(1))} min (spares at the line) shortens the time it stands still.`,
      changes: [
        { machineCode: m.code, field: 'mtbfMin', to: Math.round(m.mtbfMin * 2) },
        { machineCode: m.code, field: 'mttrMin', to: Number((m.mttrMin * 0.6).toFixed(1)) },
      ],
    },
    changeover: {
      title: `Quicker changeovers on ${m.code}`,
      rationale: `Changeovers at ${m.code} held the bottleneck. Preparing the next product while the line runs halves them (${m.changeoverMin.crossType} → ${m.changeoverMin.crossType / 2} min across types).`,
      changes: [
        { machineCode: m.code, field: 'changeoverCrossMin', to: m.changeoverMin.crossType / 2 },
        { machineCode: m.code, field: 'changeoverSameMin', to: m.changeoverMin.sameType / 2 },
      ].filter(
        (c) =>
          c.to <
          (c.field === 'changeoverCrossMin' ? m.changeoverMin.crossType : m.changeoverMin.sameType),
      ),
    },
    rework: (() => {
      const sender =
        [...context.stations]
          .filter((s) => s.rejectRate > 0)
          .sort((a, b) => b.rejectRate - a.rejectRate)[0] ?? m;
      return {
        title: `Fewer rejects at ${sender.code}`,
        rationale: `Rework sent back from ${sender.code} loads ${m.code}. Halving the reject rate (${pct(sender.rejectRate)} → ${pct(sender.rejectRate / 2)}) through better upstream settings removes that load.`,
        changes: [
          {
            machineCode: sender.code,
            field: 'rejectRate',
            to: Number((sender.rejectRate / 2).toFixed(4)),
          },
        ],
      };
    })(),
    process: {
      title: `Speed up ${m.code}`,
      rationale: `${m.code} ${m.name} limits the line at normal processing (${m.speedPerMin}/min, ${pct(m.utilisation)} utilisation). Raising its speed by 20% lifts the line's ceiling.`,
      changes: [
        { machineCode: m.code, field: 'speed', to: Number((m.speedPerMin * 1.2).toFixed(1)) },
      ],
    },
  };
  const main = byCause[target.cause];
  return { suggestions: [main, buffer].filter((s) => s?.changes.length) };
}

export function createMockAdapter() {
  return {
    provider: 'mock',
    model: 'factoryflow-offline',
    async *chat({ messages, context, signal }) {
      const question = messages.at(-1)?.content ?? '';
      const answer = answerFromContext(context, question);
      // Stream word by word, like a real model.
      for (const part of answer.match(/\S+\s*/g) ?? []) {
        if (signal?.aborted) return;
        yield part;
      }
    },
    async proposeFixes({ context, target }) {
      return fixesFromContext(context, target);
    },
  };
}

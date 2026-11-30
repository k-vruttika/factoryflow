import { Router } from 'express';
import mongoose from 'mongoose';
import {
  AI_LIMITS,
  PERMISSIONS,
  aiChatQuerySchema,
  aiChatSchema,
  createSuggestionsSchema,
  idParamsSchema,
  suggestionListQuerySchema,
} from '@factoryflow/shared';
import { notFound } from '../errors.js';
import { paginate } from '../lib/pagination.js';
import { plantScope, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  AiConversation,
  AiSuggestion,
  SimulationRun,
  toMessageDto,
  toSuggestionDto,
} from '../models/index.js';
import { chatSystemPrompt } from '../services/ai/context.js';
import {
  applySuggestion,
  loadFinishedRun,
  proposeSuggestions,
  verifySuggestion,
} from '../services/ai/suggestions.js';

export const AI_MOUNT = '/ai';

const POPULATE = [
  { path: 'createdBy', select: 'name' },
  { path: 'appliedBy', select: 'name' },
];

/**
 * AI assistant and verified suggestions (module 09).
 * - GET/POST/DELETE /ai/chat: your conversation about a finished run; POST streams the answer
 *   as server-sent events (meta, delta, done, error). Everyone with dashboards may ask.
 * - /ai/suggestions: fixes for a run's cause (propose and verify need runSimulations; applying
 *   a verified fix needs approveChanges).
 */
export function createAiRouter({ config, jobs, ai, limiters }) {
  const router = Router();
  router.use(requireAuth(config), plantScope);
  const canView = requireRole(PERMISSIONS.VIEW_DASHBOARDS);
  const canRun = requireRole(PERMISSIONS.RUN_SIMULATIONS);
  const canApprove = requireRole(PERMISSIONS.APPROVE_CHANGES);
  const info = { provider: ai.provider, model: ai.model };

  const conversationOf = (req, runId) =>
    AiConversation.scoped(req.plantScope).findOne({ userId: req.user.id, runId }).lean();

  router.get('/chat', canView, validate({ query: aiChatQuerySchema }), async (req, res) => {
    const { runId } = req.valid.query;
    const run = await SimulationRun.scoped(req.plantScope).exists({ _id: runId });
    if (!run) throw notFound('Simulation not found');
    const conv = await conversationOf(req, runId);
    res.json({ runId, messages: (conv?.messages ?? []).map(toMessageDto), ai: info });
  });

  router.delete('/chat', canView, validate({ query: aiChatQuerySchema }), async (req, res) => {
    await AiConversation.scoped(req.plantScope).deleteOne({
      userId: req.user.id,
      runId: req.valid.query.runId,
    });
    res.status(204).end();
  });

  router.post('/chat', canView, limiters.ai, validate({ body: aiChatSchema }), async (req, res) => {
    const { runId, message } = req.valid.body;
    const { run, context } = await loadFinishedRun(req.plantScope, runId);
    const conv = await conversationOf(req, runId);
    const history = (conv?.messages ?? []).slice(-AI_LIMITS.historyToModel);
    const userMessage = { role: 'user', content: message, at: new Date() };
    const messages = [...history, userMessage].map((m) => ({ role: m.role, content: m.content }));

    const ctrl = new AbortController();
    let finished = false;
    res.on('close', () => {
      if (!finished) ctrl.abort();
    });
    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send('meta', { runId, ai: info });

    let answer = '';
    try {
      for await (const text of ai.chat({
        system: chatSystemPrompt(context),
        messages,
        context,
        signal: ctrl.signal,
      })) {
        answer += text;
        send('delta', { text });
      }
      if (ctrl.signal.aborted) return;
      answer = answer.trim() || 'I could not find an answer in this run’s data.';
      const assistant = {
        role: 'assistant',
        content: answer,
        provider: ai.provider,
        at: new Date(),
      };
      const saved = await AiConversation.findOneAndUpdate(
        { userId: req.user.id, runId: run._id },
        {
          $setOnInsert: { plantId: run.plantId },
          $push: {
            messages: { $each: [userMessage, assistant], $slice: -AI_LIMITS.conversationMessages },
          },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean();
      const [u, a] = saved.messages.slice(-2);
      send('done', { user: toMessageDto(u), message: toMessageDto(a) });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      req.log?.warn({ err }, 'AI chat failed');
      send('error', {
        code: err.code ?? 'AI_UNAVAILABLE',
        message: err.status ? err.message : 'The AI assistant failed; try again',
      });
    } finally {
      finished = true;
      res.end();
    }
  });

  router.get(
    '/suggestions',
    canView,
    validate({ query: suggestionListQuerySchema }),
    async (req, res) => {
      const { cursor, limit, sort, runId, lineId, status, plantId } = req.valid.query;
      const page = await paginate(AiSuggestion.scoped(req.plantScope, { plantId }), {
        filter: { ...(runId && { runId }), ...(lineId && { lineId }), ...(status && { status }) },
        sort,
        limit,
        cursor,
      });
      const users = await mongoose
        .model('User')
        .find(
          { _id: { $in: page.data.flatMap((s) => [s.createdBy, s.appliedBy]).filter(Boolean) } },
          { name: 1 },
        )
        .lean();
      const byId = new Map(users.map((u) => [String(u._id), u]));
      res.json({
        data: page.data.map((s) =>
          toSuggestionDto({
            ...s,
            createdBy: byId.get(String(s.createdBy)) ?? null,
            appliedBy: byId.get(String(s.appliedBy)) ?? null,
          }),
        ),
        nextCursor: page.nextCursor,
      });
    },
  );

  const loadDto = async (req, id) => {
    const s = await AiSuggestion.scoped(req.plantScope).findById(id).populate(POPULATE).lean();
    if (!s) throw notFound('Suggestion not found');
    return toSuggestionDto(s);
  };

  router.post(
    '/suggestions',
    canRun,
    limiters.ai,
    validate({ body: createSuggestionsSchema }),
    async (req, res) => {
      const { suggestions, dropped } = await proposeSuggestions(req, req.valid.body, ai);
      res.status(201).json({
        data: await Promise.all(suggestions.map((s) => loadDto(req, s._id))),
        dropped,
        ai: info,
      });
    },
  );

  router.get(
    '/suggestions/:id',
    canView,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      res.json({ suggestion: await loadDto(req, req.valid.params.id) });
    },
  );

  router.post(
    '/suggestions/:id/verify',
    canRun,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      await verifySuggestion(req, req.valid.params.id, jobs);
      res.status(202).json({ suggestion: await loadDto(req, req.valid.params.id) });
    },
  );

  router.post(
    '/suggestions/:id/apply',
    canApprove,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { scenario } = await applySuggestion(req, req.valid.params.id);
      res.json({ suggestion: await loadDto(req, req.valid.params.id), scenario });
    },
  );

  return router;
}

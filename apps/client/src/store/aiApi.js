import { baseApi, API_PREFIX } from './api.js';
import { refreshSession } from './baseQuery.js';

const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Parse one server-sent-events block ("event: x\ndata: {...}"). */
function parseEvent(block) {
  let event = 'message';
  let data = '';
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data += line.slice(5).trim();
  }
  return data ? { event, data: JSON.parse(data) } : null;
}

const postChat = (body, token) =>
  fetch(`${window.location.origin}${API_PREFIX}/ai/chat`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      accept: 'text/event-stream',
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });

/** AI assistant and verified suggestions (module 09). Refreshed live by `ai:suggestion`. */
export const aiApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getConversation: build.query({
      query: (runId) => ({ url: '/ai/chat', params: { runId } }),
      providesTags: (_r, _e, runId) => [{ type: 'Ai', id: `chat-${runId}` }],
    }),
    clearConversation: build.mutation({
      query: (runId) => ({ url: '/ai/chat', method: 'DELETE', params: { runId } }),
      invalidatesTags: (_r, _e, runId) => [{ type: 'Ai', id: `chat-${runId}` }],
    }),
    /**
     * Ask a question. The answer streams in (SSE) and is written into the cached conversation
     * as it arrives: the user's message at once, then the assistant's text chunk by chunk.
     */
    askAi: build.mutation({
      async queryFn({ runId, message }, api) {
        const patch = (fn) =>
          api.dispatch(aiApi.util.updateQueryData('getConversation', runId, fn));
        const pendingId = `pending-${Date.now()}`;
        patch((conv) => {
          conv.messages.push(
            { id: `${pendingId}-u`, role: 'user', content: message, at: new Date().toISOString() },
            {
              id: pendingId,
              role: 'assistant',
              content: '',
              streaming: true,
              at: new Date().toISOString(),
            },
          );
        });
        const fail = (error) => {
          patch((conv) => {
            conv.messages = conv.messages.filter((m) => !String(m.id).startsWith(pendingId));
          });
          return { error };
        };
        try {
          let res = await postChat({ runId, message }, api.getState().auth?.accessToken);
          if (res.status === 401) {
            const refreshed = await refreshSession(api);
            if (refreshed.data)
              res = await postChat({ runId, message }, api.getState().auth?.accessToken);
          }
          if (!res.ok || !res.body) {
            const body = await res.json().catch(() => null);
            return fail({ status: res.status, data: body });
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let result = null;
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const blocks = buffer.split(/\r?\n\r?\n/);
            buffer = blocks.pop();
            for (const block of blocks) {
              const e = parseEvent(block);
              if (!e) continue;
              if (e.event === 'delta') {
                patch((conv) => {
                  const m = conv.messages.find((x) => x.id === pendingId);
                  if (m) m.content += e.data.text;
                });
              } else if (e.event === 'done') {
                result = e.data;
                patch((conv) => {
                  conv.messages = conv.messages
                    .filter((m) => !String(m.id).startsWith(pendingId))
                    .concat([e.data.user, e.data.message]);
                });
              } else if (e.event === 'error') {
                return fail({ status: 502, data: { error: { ...e.data, details: null } } });
              }
            }
          }
          return result
            ? { data: result }
            : fail({ status: 'FETCH_ERROR', error: 'The answer was cut off' });
        } catch (err) {
          return fail({ status: 'FETCH_ERROR', error: String(err?.message ?? err) });
        }
      },
    }),
    listSuggestions: build.query({
      query: (params) => ({ url: '/ai/suggestions', params: clean({ limit: 50, ...params }) }),
      providesTags: [{ type: 'Ai', id: 'SUGGESTIONS' }],
    }),
    createSuggestions: build.mutation({
      query: (body) => ({ url: '/ai/suggestions', method: 'POST', body }),
      invalidatesTags: [{ type: 'Ai', id: 'SUGGESTIONS' }],
    }),
    verifySuggestion: build.mutation({
      query: (id) => ({ url: `/ai/suggestions/${id}/verify`, method: 'POST' }),
      invalidatesTags: [{ type: 'Ai', id: 'SUGGESTIONS' }],
    }),
    applySuggestion: build.mutation({
      query: (id) => ({ url: `/ai/suggestions/${id}/apply`, method: 'POST' }),
      invalidatesTags: [{ type: 'Ai', id: 'SUGGESTIONS' }, 'Scenarios'],
    }),
  }),
});

export const {
  useGetConversationQuery,
  useClearConversationMutation,
  useAskAiMutation,
  useListSuggestionsQuery,
  useCreateSuggestionsMutation,
  useVerifySuggestionMutation,
  useApplySuggestionMutation,
} = aiApi;

import { baseApi } from './api.js';

const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Cause-attributed bottleneck analysis (module 06). Refreshed live by `bottleneck:detected`. */
export const analysisApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    /** A run's analysis, or the latest finished run's when `runId` is empty. */
    getRunAnalysis: build.query({
      query: ({ runId, lineId } = {}) =>
        runId ? `/analysis/runs/${runId}` : { url: '/analysis/latest', params: clean({ lineId }) },
      providesTags: ['Analysis'],
    }),
    listShifts: build.infiniteQuery({
      infiniteQueryOptions: {
        initialPageParam: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => ({
        url: '/analysis/shifts',
        params: clean({ ...queryArg, cursor: pageParam }),
      }),
      providesTags: ['Analysis'],
    }),
    /** Per-minute frames of a run for the 3D twin (same shape as `sim:tick`). */
    getPlayback: build.query({
      query: (runId) => `/analysis/runs/${runId}/playback`,
      providesTags: (_r, _e, runId) => [{ type: 'Analysis', id: `playback-${runId}` }],
    }),
    /** Unit flow of a finished run: counters over time, packing into cases, unit journeys. */
    getRunFlow: build.query({
      query: (runId) => `/analysis/runs/${runId}/flow`,
      providesTags: (_r, _e, runId) => [{ type: 'Analysis', id: `flow-${runId}` }],
    }),
    /** Bottleneck prediction (module 07): the line's model, training, a run's predictions. */
    getPredictionModel: build.query({
      query: (lineId) => ({ url: '/predictions/models', params: { lineId } }),
      providesTags: (_r, _e, lineId) => [{ type: 'Prediction', id: `model-${lineId}` }],
    }),
    trainPrediction: build.mutation({
      query: (lineId) => ({ url: '/predictions/models', method: 'POST', body: { lineId } }),
      invalidatesTags: ['Prediction'],
    }),
    getRunPrediction: build.query({
      query: (runId) => `/predictions/runs/${runId}`,
      providesTags: (_r, _e, runId) => [{ type: 'Prediction', id: `run-${runId}` }, 'Prediction'],
    }),
    getShift: build.query({
      query: (id) => `/analysis/shifts/${id}`,
      transformResponse: (body) => body.shift,
      providesTags: ['Analysis'],
    }),
  }),
});

export const {
  useGetRunAnalysisQuery,
  useListShiftsInfiniteQuery,
  useGetShiftQuery,
  useGetPlaybackQuery,
  useGetRunFlowQuery,
  useGetPredictionModelQuery,
  useTrainPredictionMutation,
  useGetRunPredictionQuery,
} = analysisApi;

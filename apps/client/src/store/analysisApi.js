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
    getShift: build.query({
      query: (id) => `/analysis/shifts/${id}`,
      transformResponse: (body) => body.shift,
      providesTags: ['Analysis'],
    }),
  }),
});

export const { useGetRunAnalysisQuery, useListShiftsInfiniteQuery, useGetShiftQuery } = analysisApi;

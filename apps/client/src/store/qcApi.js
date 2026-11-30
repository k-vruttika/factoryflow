import { baseApi } from './api.js';

const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Quality control and traceability (module 15). Refreshed live by qc:inspection. */
export const qcApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getQcBatches: build.query({
      query: (params = {}) => ({ url: '/qc/batches', params: clean(params) }),
      transformResponse: (body) => body.data,
      providesTags: ['Qc'],
    }),
    listInspections: build.query({
      query: (params = {}) => ({ url: '/qc/inspections', params: clean({ limit: 50, ...params }) }),
      transformResponse: (body) => body.data,
      providesTags: ['Qc'],
    }),
    recordInspection: build.mutation({
      query: (body) => ({ url: '/qc/inspections', method: 'POST', body }),
      invalidatesTags: (_r, error) => (error ? [] : ['Qc', 'Schedule']),
    }),
    syncInspections: build.mutation({
      query: (inspections) => ({
        url: '/qc/inspections/sync',
        method: 'POST',
        body: { inspections },
      }),
      invalidatesTags: ['Qc', 'Schedule'],
    }),
    releaseHold: build.mutation({
      query: (batchId) => ({ url: `/qc/batches/${batchId}/release-hold`, method: 'POST' }),
      invalidatesTags: ['Qc', 'Schedule'],
    }),
    getTrace: build.query({
      query: (batchId) => `/trace/${batchId}`,
      providesTags: ['Qc'],
    }),
  }),
});

export const {
  useGetQcBatchesQuery,
  useListInspectionsQuery,
  useRecordInspectionMutation,
  useSyncInspectionsMutation,
  useReleaseHoldMutation,
  useGetTraceQuery,
} = qcApi;

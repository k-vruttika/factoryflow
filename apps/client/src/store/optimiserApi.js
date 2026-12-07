import { baseApi } from './api.js';

/** Cost-aware optimiser (module 08). Progress arrives live (optimiser:progress). */
export const optimiserApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listOptimiserJobs: build.query({
      query: () => ({ url: '/optimiser/jobs', params: { limit: 20 } }),
      transformResponse: (body) => body.data,
      providesTags: [{ type: 'Optimiser', id: 'LIST' }],
    }),
    getOptimiserJob: build.query({
      query: (id) => `/optimiser/jobs/${id}`,
      transformResponse: (body) => body.job,
      providesTags: (_r, _e, id) => [{ type: 'Optimiser', id }],
    }),
    startOptimiserJob: build.mutation({
      query: (body) => ({ url: '/optimiser/jobs', method: 'POST', body }),
      transformResponse: (body) => body.job,
      invalidatesTags: ['Optimiser'],
    }),
    cancelOptimiserJob: build.mutation({
      query: (id) => ({ url: `/optimiser/jobs/${id}/cancel`, method: 'POST' }),
      transformResponse: (body) => body.job,
      invalidatesTags: ['Optimiser'],
    }),
    applyOptimiserJob: build.mutation({
      query: (id) => ({ url: `/optimiser/jobs/${id}/apply`, method: 'POST' }),
      invalidatesTags: ['Optimiser', { type: 'Scenarios', id: 'LIST' }],
    }),
  }),
});

export const {
  useListOptimiserJobsQuery,
  useGetOptimiserJobQuery,
  useStartOptimiserJobMutation,
  useCancelOptimiserJobMutation,
  useApplyOptimiserJobMutation,
} = optimiserApi;

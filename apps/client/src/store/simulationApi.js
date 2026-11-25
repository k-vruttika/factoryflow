import { baseApi } from './api.js';

const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

const cursorPages = {
  initialPageParam: null,
  getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
};

const runTags = (id) => [
  { type: 'Simulations', id },
  { type: 'Simulations', id: 'LIST' },
];

/** Scenarios (module 05) and simulation runs (module 04). */
export const simulationApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // ---- scenarios ----
    /** Up to 100 scenarios (a plant has a handful per line), newest edit first. */
    listScenarios: build.query({
      query: (params = {}) => ({
        url: '/scenarios',
        params: clean({ limit: 100, sort: '-updatedAt', ...params }),
      }),
      transformResponse: (body) => body.data,
      providesTags: (data = []) => [
        { type: 'Scenarios', id: 'LIST' },
        ...data.map((s) => ({ type: 'Scenarios', id: s.id })),
      ],
    }),
    getScenario: build.query({
      query: (id) => `/scenarios/${id}`,
      transformResponse: (body) => body.scenario,
      providesTags: (_r, _e, id) => [{ type: 'Scenarios', id }],
    }),
    createScenario: build.mutation({
      query: (body) => ({ url: '/scenarios', method: 'POST', body }),
      invalidatesTags: [{ type: 'Scenarios', id: 'LIST' }],
    }),
    updateScenario: build.mutation({
      query: ({ id, ...body }) => ({ url: `/scenarios/${id}`, method: 'PUT', body }),
      invalidatesTags: (_r, error, { id }) =>
        error
          ? []
          : [
              { type: 'Scenarios', id },
              { type: 'Scenarios', id: 'LIST' },
            ],
    }),
    cloneScenario: build.mutation({
      query: ({ id, ...body }) => ({ url: `/scenarios/${id}/clone`, method: 'POST', body }),
      invalidatesTags: [{ type: 'Scenarios', id: 'LIST' }],
    }),
    deleteScenario: build.mutation({
      query: (id) => ({ url: `/scenarios/${id}`, method: 'DELETE' }),
      invalidatesTags: [
        { type: 'Scenarios', id: 'LIST' },
        { type: 'Simulations', id: 'LIST' },
      ],
    }),

    // ---- simulation runs ----
    listSimulations: build.infiniteQuery({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({
        url: '/simulations',
        params: clean({ ...queryArg, cursor: pageParam }),
      }),
      providesTags: [{ type: 'Simulations', id: 'LIST' }],
    }),
    getSimulation: build.query({
      query: (id) => `/simulations/${id}`,
      transformResponse: (body) => body.simulation,
      providesTags: (_r, _e, id) => [{ type: 'Simulations', id }],
    }),
    createSimulation: build.mutation({
      query: (body) => ({ url: '/simulations', method: 'POST', body }),
      invalidatesTags: [{ type: 'Simulations', id: 'LIST' }],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({}));
        const run = data?.simulation;
        if (run) dispatch(simulationApi.util.upsertQueryData('getSimulation', run.id, run));
      },
    }),
    cancelSimulation: build.mutation({
      query: (id) => ({ url: `/simulations/${id}`, method: 'DELETE' }),
      invalidatesTags: (_r, _e, id) => runTags(id),
    }),
    retrySimulation: build.mutation({
      query: (id) => ({ url: `/simulations/${id}/retry`, method: 'POST' }),
      invalidatesTags: (_r, _e, id) => runTags(id),
    }),
  }),
});

export const {
  useListScenariosQuery,
  useGetScenarioQuery,
  useCreateScenarioMutation,
  useUpdateScenarioMutation,
  useCloneScenarioMutation,
  useDeleteScenarioMutation,
  useListSimulationsInfiniteQuery,
  useGetSimulationQuery,
  useCreateSimulationMutation,
  useCancelSimulationMutation,
  useRetrySimulationMutation,
} = simulationApi;

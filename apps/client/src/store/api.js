import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth, refreshSession } from './baseQuery.js';
import { credentialsReceived, loggedOut, userUpdated } from './authSlice.js';

export { API_PREFIX, errorMessage } from './baseQuery.js';

/** Base API. Feature phases add endpoints with baseApi.injectEndpoints and add tag types here. */
export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: [
    'Users',
    'Plants',
    'Sessions',
    'Lines',
    'Products',
    'Scenarios',
    'Simulations',
    'Analysis',
    'Orders',
    'Schedule',
    'Inventory',
    'Qc',
    'WorkOrders',
    'Machines',
    'Technicians',
    'Preventive',
    'Notifications',
    'Oee',
    'ProductionLogs',
    'Reports',
    'Audit',
    'Ai',
    'Prediction',
    'Optimiser',
  ],
  endpoints: (build) => ({
    // 503 means the API is up but degraded; its body still describes the problem.
    getHealth: build.query({
      query: () => '/health',
      transformErrorResponse: (response) =>
        response.status === 503 && response.data?.status ? response.data : response,
    }),

    /** Command palette record search (GET /search). */
    searchRecords: build.query({
      query: (q) => ({ url: '/search', params: { q } }),
      keepUnusedDataFor: 30,
    }),

    // ---- auth ----
    login: build.mutation({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({}));
        if (data) dispatch(credentialsReceived(data));
      },
    }),
    /** Restores the session from the refresh cookie (app start). Shares the in-flight refresh. */
    restoreSession: build.mutation({
      queryFn: (_arg, api) => refreshSession(api),
    }),
    logout: build.mutation({
      query: () => ({ url: '/auth/logout', method: 'POST' }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        await queryFulfilled.catch(() => {});
        dispatch(loggedOut());
        dispatch(baseApi.util.resetApiState());
      },
    }),
    updateMe: build.mutation({
      query: (body) => ({ url: '/auth/me', method: 'PATCH', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({}));
        if (data) dispatch(userUpdated(data.user));
      },
    }),
    getInvite: build.query({ query: (token) => `/auth/invites/${encodeURIComponent(token)}` }),
    acceptInvite: build.mutation({
      query: (body) => ({ url: '/auth/accept-invite', method: 'POST', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({}));
        if (data) dispatch(credentialsReceived(data));
      },
    }),
    forgotPassword: build.mutation({
      query: (body) => ({ url: '/auth/forgot-password', method: 'POST', body }),
    }),
    resetPassword: build.mutation({
      query: (body) => ({ url: '/auth/reset-password', method: 'POST', body }),
    }),

    // ---- sessions ----
    listSessions: build.query({
      query: () => '/auth/sessions',
      transformResponse: (body) => body.data,
      providesTags: ['Sessions'],
    }),
    revokeSession: build.mutation({
      query: (id) => ({ url: `/auth/sessions/${encodeURIComponent(id)}`, method: 'DELETE' }),
      invalidatesTags: ['Sessions'],
    }),
    revokeOtherSessions: build.mutation({
      query: () => ({ url: '/auth/sessions', method: 'DELETE' }),
      invalidatesTags: ['Sessions'],
    }),

    // ---- users (admin) ----
    listUsers: build.infiniteQuery({
      infiniteQueryOptions: {
        initialPageParam: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => ({
        url: '/users',
        params: clean({ ...queryArg, cursor: pageParam }),
      }),
      providesTags: ['Users'],
    }),
    inviteUser: build.mutation({
      query: (body) => ({ url: '/auth/invite', method: 'POST', body }),
      invalidatesTags: ['Users'],
    }),
    updateUser: build.mutation({
      query: ({ id, ...body }) => ({ url: `/users/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Users'],
    }),

    // ---- plants ----
    listPlants: build.query({
      query: (params = {}) => ({ url: '/plants', params: clean({ limit: 100, ...params }) }),
      providesTags: ['Plants'],
    }),
    createPlant: build.mutation({
      query: (body) => ({ url: '/plants', method: 'POST', body }),
      invalidatesTags: ['Plants'],
    }),
    updatePlant: build.mutation({
      query: ({ id, ...body }) => ({ url: `/plants/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Plants'],
    }),
    deletePlant: build.mutation({
      query: (id) => ({ url: `/plants/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Plants'],
    }),
  }),
});

/** Drop empty query params so the server's Zod schemas see "absent", not "". */
function clean(params) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
}

export const {
  useGetHealthQuery,
  useSearchRecordsQuery,
  useLoginMutation,
  useRestoreSessionMutation,
  useLogoutMutation,
  useUpdateMeMutation,
  useGetInviteQuery,
  useAcceptInviteMutation,
  useForgotPasswordMutation,
  useResetPasswordMutation,
  useListSessionsQuery,
  useRevokeSessionMutation,
  useRevokeOtherSessionsMutation,
  useListUsersInfiniteQuery,
  useInviteUserMutation,
  useUpdateUserMutation,
  useListPlantsQuery,
  useCreatePlantMutation,
  useUpdatePlantMutation,
  useDeletePlantMutation,
} = baseApi;

/** Collapse the health query result into one state for the UI. */
export function healthState({ data, error, isLoading }) {
  if (isLoading) return { state: 'loading', label: 'Checking API' };
  if (data?.db === 'connected') {
    return { state: 'ok', label: 'API healthy, DB connected', detail: `v${data.version}` };
  }
  if (error?.status === 'degraded' || error?.db) {
    return { state: 'degraded', label: `API degraded: database ${error.db}` };
  }
  return { state: 'down', label: 'API unreachable' };
}

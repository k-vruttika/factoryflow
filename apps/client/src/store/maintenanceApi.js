import { baseApi } from './api.js';

const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Maintenance (module 16) and notifications (module 17). */
export const maintenanceApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    /** The board: open work, plus what was finished in the last week. */
    getBoard: build.query({
      query: () => ({
        url: '/work-orders',
        params: { board: 'true', limit: 200, sort: 'createdAt' },
      }),
      transformResponse: (body) => body.data,
      providesTags: ['WorkOrders'],
    }),
    createWorkOrder: build.mutation({
      query: (body) => ({ url: '/work-orders', method: 'POST', body }),
      invalidatesTags: ['WorkOrders', 'Machines'],
    }),
    /**
     * Drag on the board: the card moves at once (optimistic) and goes back if the server says
     * no; a 409 because someone else changed it loads their version.
     */
    moveWorkOrder: build.mutation({
      // `assignee` ({ id, name }) only drives the optimistic card; the server gets assigneeId.
      query: ({ id, assignee, ...body }) => ({
        url: `/work-orders/${id}/move`,
        method: 'POST',
        body,
      }),
      async onQueryStarted({ id, status, assignee }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          maintenanceApi.util.updateQueryData('getBoard', undefined, (draft) => {
            const wo = draft.find((w) => w.id === id);
            if (!wo) return;
            wo.status = status;
            if (assignee !== undefined) wo.assignee = assignee;
          }),
        );
        try {
          const { data } = await queryFulfilled;
          dispatch(
            maintenanceApi.util.updateQueryData('getBoard', undefined, (draft) => {
              const i = draft.findIndex((w) => w.id === id);
              if (i >= 0) draft[i] = data.workOrder;
            }),
          );
        } catch (err) {
          patch.undo();
          const current = err?.error?.data?.error?.details?.current;
          if (current) {
            dispatch(
              maintenanceApi.util.updateQueryData('getBoard', undefined, (draft) => {
                const i = draft.findIndex((w) => w.id === id);
                if (i >= 0) draft[i] = current;
              }),
            );
          }
        }
      },
      invalidatesTags: (_r, error) => (error ? [] : ['Machines', 'Technicians']),
    }),
    getMachineStatus: build.query({
      query: () => '/maintenance/machines',
      transformResponse: (body) => body.data,
      providesTags: ['Machines'],
    }),
    reportBreakdown: build.mutation({
      query: ({ machineId, reason }) => ({
        url: `/maintenance/machines/${machineId}/breakdown`,
        method: 'POST',
        body: { reason },
      }),
      invalidatesTags: ['Machines', 'WorkOrders'],
    }),
    getTechnicians: build.query({
      query: () => '/maintenance/technicians',
      transformResponse: (body) => body.data,
      providesTags: ['Technicians'],
    }),
    getPreventive: build.query({
      query: () => '/maintenance/preventive',
      transformResponse: (body) => body.data,
      providesTags: ['Preventive'],
    }),
    planPreventive: build.mutation({
      query: () => ({ url: '/maintenance/preventive/plan', method: 'POST' }),
      invalidatesTags: ['Preventive', 'WorkOrders'],
    }),

    // ---- notifications ----
    listNotifications: build.query({
      query: (params = {}) => ({ url: '/notifications', params: clean({ limit: 30, ...params }) }),
      providesTags: ['Notifications'],
    }),
    getUnreadCount: build.query({
      query: () => '/notifications/unread-count',
      transformResponse: (body) => body.unread,
      providesTags: ['Notifications'],
    }),
    markRead: build.mutation({
      query: (id) => ({ url: `/notifications/${id}/read`, method: 'POST' }),
      invalidatesTags: ['Notifications'],
    }),
    markAllRead: build.mutation({
      query: () => ({ url: '/notifications/read-all', method: 'POST' }),
      invalidatesTags: ['Notifications'],
    }),
  }),
});

export const {
  useGetBoardQuery,
  useCreateWorkOrderMutation,
  useMoveWorkOrderMutation,
  useGetMachineStatusQuery,
  useReportBreakdownMutation,
  useGetTechniciansQuery,
  useGetPreventiveQuery,
  usePlanPreventiveMutation,
  useListNotificationsQuery,
  useGetUnreadCountQuery,
  useMarkReadMutation,
  useMarkAllReadMutation,
} = maintenanceApi;

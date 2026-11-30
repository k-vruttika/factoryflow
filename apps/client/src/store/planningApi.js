import { moveItem, planTimeline } from '@factoryflow/shared';
import { baseApi } from './api.js';

const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
const cursorPages = {
  initialPageParam: null,
  getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
};

/** An order action changes the order, maybe a schedule and stock. */
const ORDER_TAGS = ['Orders', 'Schedule', 'Inventory'];

/**
 * The schedule with `batchId` moved to `toIndex` and every batch re-timed, as the server will
 * compute it (same shared maths), for the optimistic update.
 */
export function previewMove(schedule, batchId, toIndex) {
  const from = schedule.batches.findIndex((b) => b.id === batchId);
  if (from < 0) return schedule;
  const moved = moveItem(schedule.batches, from, toIndex);
  const plan = planTimeline(moved, {
    start: schedule.startAt,
    ratePerHour: schedule.ratePerHour,
    line: { changeover: schedule.changeover },
  });
  return {
    ...schedule,
    batches: plan.batches.map((b, i) => ({ ...b, sequence: i })),
    changeoverMin: plan.changeoverMin,
    end: plan.end,
    lateCount: plan.lateCount,
  };
}

/** Production orders and schedules (module 10), packaging inventory (module 11). */
export const planningApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // ---- orders ----
    listOrders: build.infiniteQuery({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({
        url: '/orders',
        params: clean({ ...queryArg, cursor: pageParam }),
      }),
      providesTags: ['Orders'],
    }),
    createOrder: build.mutation({
      query: (body) => ({ url: '/orders', method: 'POST', body }),
      invalidatesTags: ['Orders'],
    }),
    updateOrder: build.mutation({
      query: ({ id, ...body }) => ({ url: `/orders/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Orders'],
    }),
    deleteOrder: build.mutation({
      query: (id) => ({ url: `/orders/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Orders'],
    }),
    scheduleOrder: build.mutation({
      query: ({ id, lineId }) => ({
        url: `/orders/${id}/schedule`,
        method: 'POST',
        body: { lineId },
      }),
      invalidatesTags: ORDER_TAGS,
    }),
    /** action: unschedule | reserve | release | complete | cancel */
    orderAction: build.mutation({
      query: ({ id, action }) =>
        action === 'unschedule'
          ? { url: `/orders/${id}/schedule`, method: 'DELETE' }
          : { url: `/orders/${id}/${action}`, method: 'POST' },
      invalidatesTags: ORDER_TAGS,
    }),

    // ---- schedules ----
    getSchedule: build.query({
      query: (lineId) => `/schedules/${lineId}`,
      transformResponse: (body) => body.schedule,
      providesTags: (_r, _e, lineId) => [{ type: 'Schedule', id: lineId }],
    }),
    /**
     * Drag to reschedule: the Gantt changes at once (optimistic) and rolls back when the server
     * refuses (a 409 means someone else changed the schedule: theirs is loaded).
     */
    moveBatch: build.mutation({
      query: ({ lineId, ...body }) => ({
        url: `/schedules/${lineId}/move`,
        method: 'POST',
        body,
      }),
      async onQueryStarted({ lineId, batchId, toIndex }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          planningApi.util.updateQueryData('getSchedule', lineId, (draft) =>
            previewMove(draft, batchId, toIndex),
          ),
        );
        try {
          const { data } = await queryFulfilled;
          dispatch(planningApi.util.upsertQueryData('getSchedule', lineId, data.schedule));
        } catch (err) {
          patch.undo();
          const current = err?.error?.data?.error?.details?.current;
          if (current) dispatch(planningApi.util.upsertQueryData('getSchedule', lineId, current));
        }
      },
    }),
    resequence: build.mutation({
      query: ({ lineId, version }) => ({
        url: `/schedules/${lineId}/resequence`,
        method: 'POST',
        body: { version },
      }),
      async onQueryStarted({ lineId }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({}));
        if (data) dispatch(planningApi.util.upsertQueryData('getSchedule', lineId, data.schedule));
      },
    }),
    simulateSchedule: build.mutation({
      query: ({ lineId, ...body }) => ({
        url: `/schedules/${lineId}/simulate`,
        method: 'POST',
        body,
      }),
      invalidatesTags: [{ type: 'Simulations', id: 'LIST' }],
    }),

    // ---- inventory ----
    listItems: build.query({
      query: (params = {}) => ({ url: '/inventory', params: clean({ limit: 100, ...params }) }),
      transformResponse: (body) => body.data,
      providesTags: ['Inventory'],
    }),
    getReorderList: build.query({
      query: () => '/inventory/reorder-list',
      providesTags: ['Inventory'],
    }),
    createItem: build.mutation({
      query: (body) => ({ url: '/inventory', method: 'POST', body }),
      invalidatesTags: ['Inventory'],
    }),
    updateItem: build.mutation({
      query: ({ id, ...body }) => ({ url: `/inventory/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Inventory'],
    }),
    deleteItem: build.mutation({
      query: (id) => ({ url: `/inventory/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Inventory'],
    }),
    /** kind: receipts | adjustments */
    moveStock: build.mutation({
      query: ({ id, kind, ...body }) => ({ url: `/inventory/${id}/${kind}`, method: 'POST', body }),
      invalidatesTags: ['Inventory'],
    }),
    listMovements: build.infiniteQuery({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({
        url: '/stock-movements',
        params: clean({ limit: 50, ...queryArg, cursor: pageParam }),
      }),
      providesTags: ['Inventory'],
    }),
  }),
});

export const {
  useListOrdersInfiniteQuery,
  useCreateOrderMutation,
  useUpdateOrderMutation,
  useDeleteOrderMutation,
  useScheduleOrderMutation,
  useOrderActionMutation,
  useGetScheduleQuery,
  useMoveBatchMutation,
  useResequenceMutation,
  useSimulateScheduleMutation,
  useListItemsQuery,
  useGetReorderListQuery,
  useCreateItemMutation,
  useUpdateItemMutation,
  useDeleteItemMutation,
  useMoveStockMutation,
  useListMovementsInfiniteQuery,
} = planningApi;

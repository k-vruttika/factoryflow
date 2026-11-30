import { baseApi } from './api.js';
import { baseQueryWithReauth } from './baseQuery.js';

const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

const cursorPages = {
  initialPageParam: null,
  getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
};

/** Hand a downloaded file to the browser as a save. */
function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** OEE analytics and shift logs (module 12), reports and the audit log (module 18). */
export const analyticsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getOee: build.query({
      query: (params) => ({ url: '/analytics/oee', params: clean(params) }),
      providesTags: ['Oee'],
    }),
    listProductionLogs: build.query({
      query: (params = {}) => ({
        url: '/production-logs',
        params: clean({ limit: 100, ...params }),
      }),
      providesTags: ['ProductionLogs'],
    }),
    getProductionDraft: build.query({
      query: (params) => ({ url: '/production-logs/draft', params: clean(params) }),
      transformResponse: (body) => body.draft,
      keepUnusedDataFor: 0,
    }),
    createProductionLog: build.mutation({
      query: (body) => ({ url: '/production-logs', method: 'POST', body }),
      invalidatesTags: ['Oee', 'ProductionLogs'],
    }),
    updateProductionLog: build.mutation({
      query: ({ id, ...body }) => ({ url: `/production-logs/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Oee', 'ProductionLogs'],
    }),

    // ---- reports ----
    listReports: build.query({
      query: (params = {}) => ({ url: '/reports', params: clean({ limit: 50, ...params }) }),
      providesTags: ['Reports'],
    }),
    createReport: build.mutation({
      query: (body) => ({ url: '/reports', method: 'POST', body }),
      transformResponse: (body) => body.report,
      invalidatesTags: ['Reports'],
    }),
    sendWeeklyReports: build.mutation({
      query: () => ({ url: '/reports/weekly/send', method: 'POST', body: {} }),
      invalidatesTags: ['Reports'],
    }),
    /** Fetch the file with the session (it is not a public link) and save it. */
    downloadReport: build.mutation({
      async queryFn(report, api, extra) {
        const result = await baseQueryWithReauth(
          {
            url: `/reports/${report.id}/download`,
            responseHandler: (response) => (response.ok ? response.blob() : response.json()),
            cache: 'no-store',
          },
          api,
          extra,
        );
        if (result.error) return { error: result.error };
        saveBlob(result.data, report.fileName);
        return { data: { fileName: report.fileName } };
      },
    }),

    // ---- audit log ----
    listAudit: build.infiniteQuery({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({
        url: '/audit',
        params: clean({ ...queryArg, cursor: pageParam }),
      }),
      providesTags: ['Audit'],
    }),
    getAuditFacets: build.query({
      query: () => '/audit/facets',
      providesTags: ['Audit'],
    }),
  }),
});

export const {
  useGetOeeQuery,
  useListProductionLogsQuery,
  useGetProductionDraftQuery,
  useCreateProductionLogMutation,
  useUpdateProductionLogMutation,
  useListReportsQuery,
  useCreateReportMutation,
  useSendWeeklyReportsMutation,
  useDownloadReportMutation,
  useListAuditInfiniteQuery,
  useGetAuditFacetsQuery,
} = analyticsApi;

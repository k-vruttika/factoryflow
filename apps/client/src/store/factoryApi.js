import { baseApi } from './api.js';
import { baseQueryWithReauth } from './baseQuery.js';

/** Drop empty query params so the server's Zod schemas see "absent", not "". */
const clean = (params) =>
  Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

const cursorPages = {
  initialPageParam: null,
  getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
};

/** Lines (module 01) and product profiles (module 14). */
export const factoryApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // ---- lines ----
    listLines: build.infiniteQuery({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({
        url: '/lines',
        params: clean({ ...queryArg, cursor: pageParam }),
      }),
      providesTags: [{ type: 'Lines', id: 'LIST' }],
    }),
    /** One compact row per line (status, latest throughput, bottleneck) for the Command Center. */
    getLineOverview: build.query({
      query: () => '/lines/overview',
      transformResponse: (body) => body.data,
      providesTags: [
        { type: 'Lines', id: 'LIST' },
        { type: 'Lines', id: 'OVERVIEW' },
      ],
    }),
    getLine: build.query({
      query: (id) => `/lines/${id}`,
      transformResponse: (body) => body.line,
      providesTags: (_r, _e, id) => [{ type: 'Lines', id }],
    }),
    createLine: build.mutation({
      query: (body) => ({ url: '/lines', method: 'POST', body }),
      invalidatesTags: [{ type: 'Lines', id: 'LIST' }],
    }),
    /**
     * Autosave. It does not invalidate the line itself (the designer owns the live copy and a
     * refetch would fight it); it writes the saved line into the cache instead.
     */
    saveLine: build.mutation({
      query: ({ id, ...body }) => ({ url: `/lines/${id}`, method: 'PUT', body }),
      invalidatesTags: [{ type: 'Lines', id: 'LIST' }],
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled.catch(() => ({}));
        if (data?.line) dispatch(factoryApi.util.upsertQueryData('getLine', id, data.line));
      },
    }),
    deleteLine: build.mutation({
      query: (id) => ({ url: `/lines/${id}`, method: 'DELETE' }),
      invalidatesTags: [{ type: 'Lines', id: 'LIST' }],
    }),
    importMachines: build.mutation({
      query: ({ id, csv, mode = 'validate', version }) => ({
        url: `/lines/${id}/import`,
        method: 'POST',
        params: clean({ mode, version }),
        body: csv,
        headers: { 'content-type': 'text/csv' },
      }),
      invalidatesTags: (_r, _e, { mode }) =>
        mode === 'commit' ? [{ type: 'Lines', id: 'LIST' }] : [],
    }),

    // ---- products ----
    listProducts: build.infiniteQuery({
      infiniteQueryOptions: cursorPages,
      query: ({ queryArg, pageParam }) => ({
        url: '/products',
        params: clean({ ...queryArg, cursor: pageParam }),
      }),
      providesTags: [{ type: 'Products', id: 'LIST' }],
    }),
    getProduct: build.query({
      query: (id) => `/products/${id}`,
      transformResponse: (body) => body.product,
      providesTags: (_r, _e, id) => [{ type: 'Products', id }],
    }),
    createProduct: build.mutation({
      query: (body) => ({ url: '/products', method: 'POST', body }),
      invalidatesTags: [{ type: 'Products', id: 'LIST' }],
    }),
    updateProduct: build.mutation({
      query: ({ id, ...body }) => ({ url: `/products/${id}`, method: 'PUT', body }),
      invalidatesTags: (_r, _e, { id }) => [
        { type: 'Products', id: 'LIST' },
        { type: 'Products', id },
      ],
    }),
    deleteProduct: build.mutation({
      query: (id) => ({ url: `/products/${id}`, method: 'DELETE' }),
      invalidatesTags: [{ type: 'Products', id: 'LIST' }],
    }),
    uploadProductImage: build.mutation({
      query: ({ id, file }) => ({
        url: `/products/${id}/image`,
        method: 'PUT',
        body: file,
        headers: { 'content-type': file.type },
      }),
      invalidatesTags: (_r, _e, { id }) => [
        { type: 'Products', id: 'LIST' },
        { type: 'Products', id },
      ],
    }),
    deleteProductImage: build.mutation({
      query: (id) => ({ url: `/products/${id}/image`, method: 'DELETE' }),
      invalidatesTags: (_r, _e, id) => [
        { type: 'Products', id: 'LIST' },
        { type: 'Products', id },
      ],
    }),
    /**
     * The image needs the bearer token, so <img src> cannot load it directly. It is fetched as
     * a blob and kept as an object URL, revoked when the cache entry goes away. The image id is
     * part of the argument, so a new upload is a new cache entry.
     */
    getProductImage: build.query({
      async queryFn({ productId }, api, extra) {
        const result = await baseQueryWithReauth(
          {
            url: `/products/${productId}/image`,
            responseHandler: async (res) =>
              res.ok ? URL.createObjectURL(await res.blob()) : res.json(),
          },
          api,
          extra,
        );
        return result.error ? { error: result.error } : { data: result.data };
      },
      keepUnusedDataFor: 300,
      async onCacheEntryAdded(_arg, { cacheDataLoaded, cacheEntryRemoved }) {
        const { data } = await cacheDataLoaded.catch(() => ({}));
        await cacheEntryRemoved;
        if (data) URL.revokeObjectURL(data);
      },
    }),
  }),
});

export const {
  useListLinesInfiniteQuery,
  useGetLineOverviewQuery,
  useGetLineQuery,
  useCreateLineMutation,
  useSaveLineMutation,
  useDeleteLineMutation,
  useImportMachinesMutation,
  useListProductsInfiniteQuery,
  useGetProductQuery,
  useCreateProductMutation,
  useUpdateProductMutation,
  useDeleteProductMutation,
  useUploadProductImageMutation,
  useDeleteProductImageMutation,
  useGetProductImageQuery,
} = factoryApi;

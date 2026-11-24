import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

// Absolute URL so fetch works in browsers, the Vite proxy and jsdom alike.
export const API_PREFIX = '/api/v1';
const baseUrl = () => `${window.location.origin}${API_PREFIX}`;

/** Base API. Feature phases add endpoints with baseApi.injectEndpoints and add tag types here. */
export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: (args, api, extra) => fetchBaseQuery({ baseUrl: baseUrl() })(args, api, extra),
  tagTypes: [],
  endpoints: (build) => ({
    // 503 means the API is up but degraded; its body still describes the problem.
    getHealth: build.query({
      query: () => '/health',
      transformErrorResponse: (response) =>
        response.status === 503 && response.data?.status ? response.data : response,
    }),
  }),
});

export const { useGetHealthQuery } = baseApi;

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

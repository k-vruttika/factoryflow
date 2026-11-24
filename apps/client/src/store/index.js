import { configureStore } from '@reduxjs/toolkit';
import { baseApi } from './api.js';
import uiReducer from './uiSlice.js';

export function createStore(preloadedState) {
  return configureStore({
    reducer: { ui: uiReducer, [baseApi.reducerPath]: baseApi.reducer },
    middleware: (getDefault) => getDefault().concat(baseApi.middleware),
    preloadedState,
  });
}

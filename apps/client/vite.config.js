import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * A browser tab that navigates or closes aborts its Socket.IO connection; the proxy can still be
 * writing to it. Without an error listener on both sockets that write error (ECONNABORTED,
 * ECONNRESET, EPIPE) is uncaught and the whole dev server exits, which also broke npm run e2e.
 */
function quietSockets(proxy) {
  const ignore = () => {};
  proxy.on('proxyReqWs', (_proxyReq, _req, socket) => socket.on('error', ignore));
  proxy.on('open', (proxySocket) => proxySocket.on('error', ignore));
  proxy.on('error', (_err, _req, res) => {
    if (res && typeof res.destroy === 'function') res.destroy();
  });
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here, 'VITE_');
  const apiTarget =
    process.env.VITE_API_PROXY_TARGET || env.VITE_API_PROXY_TARGET || 'http://localhost:4000';
  const proxy = {
    '/api': { target: apiTarget, changeOrigin: true },
    // Socket.IO (live progress, bottleneck shifts, presence).
    '/socket.io': { target: apiTarget, changeOrigin: true, ws: true, configure: quietSockets },
  };

  return {
    plugins: [
      react(),
      // Offline-capable app (SYNOPSIS 8.3, module 15): the app shell is precached so the QC
      // station opens without a network; its batch list is cached network-first; inspections
      // made offline wait in IndexedDB (src/features/qc/offlineQueue.js). Off in dev and tests.
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'script-defer',
        includeAssets: ['pwa-icon.svg'],
        manifest: {
          name: 'FactoryFlow',
          short_name: 'FactoryFlow',
          description: 'Production-line digital twin and QC station',
          start_url: '/qc-station',
          display: 'standalone',
          background_color: '#101112',
          theme_color: '#101112',
          icons: [{ src: '/pwa-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
        },
        workbox: {
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//],
          globPatterns: ['**/*.{js,css,html,svg,woff2}'],
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          runtimeCaching: [
            {
              // What the QC station needs to open offline: the lines, their batches and the
              // latest inspections (so unit ids continue and the recent list shows).
              urlPattern: ({ url, request }) =>
                request.method === 'GET' &&
                (url.pathname.startsWith('/api/v1/qc/') || url.pathname === '/api/v1/lines'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'qc-batches',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 20, maxAgeSeconds: 7 * 24 * 3600 },
              },
            },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
    server: {
      port: 5173,
      proxy,
      // Needed for file watching on Docker bind mounts from Windows.
      watch: { usePolling: process.env.CHOKIDAR_USEPOLLING === 'true' },
    },
    // vite preview (the production build, with the service worker) proxies the API the same way.
    preview: { port: 4173, proxy },
    test: {
      server: { deps: { inline: ['@testing-library/jest-dom'] } },
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.js'],
    },
  };
});

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here, 'VITE_');
  const apiTarget =
    process.env.VITE_API_PROXY_TARGET || env.VITE_API_PROXY_TARGET || 'http://localhost:4000';

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        // Socket.IO (live progress, bottleneck shifts, presence).
        '/socket.io': { target: apiTarget, changeOrigin: true, ws: true },
      },
      // Needed for file watching on Docker bind mounts from Windows.
      watch: { usePolling: process.env.CHOKIDAR_USEPOLLING === 'true' },
    },
    test: {
      server: { deps: { inline: ['@testing-library/jest-dom'] } },
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.js'],
    },
  };
});

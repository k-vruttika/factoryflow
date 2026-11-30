import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';

/**
 * Serve the built web client (apps/client/dist) from the API in production, so the app, the
 * API and Socket.IO share one origin (the refresh cookie stays first-party, no CORS). Unknown
 * GET paths outside /api and /socket.io get index.html (client-side routes). Hashed assets are
 * cached for a year; index.html and the service worker are never cached.
 *
 * The page gets a strict Content-Security-Policy: scripts only from this origin plus the
 * inline theme script, allowed by its hash (computed from the built index.html).
 */
export function clientApp(dir) {
  const indexFile = path.join(dir, 'index.html');
  if (!existsSync(indexFile)) return null;
  const html = readFileSync(indexFile, 'utf8');
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`,
  );
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${inline.join(' ')}`.trim(),
    // Inline styles: React style props, Framer Motion and Radix positioning.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // The API and Socket.IO on this origin (wss on HTTPS); Sentry ingest when configured.
    "connect-src 'self' ws: wss: https://*.ingest.sentry.io https://*.ingest.de.sentry.io",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');

  const router = express.Router();
  const noCache = (res) => res.set('Cache-Control', 'no-cache');
  const page = (req, res) => {
    noCache(res);
    res.set('Content-Security-Policy', csp);
    res.type('html').send(html);
  };
  // index.html itself too: the service worker precaches it as the offline app shell.
  router.get('/index.html', page);
  router.use(
    express.static(dir, {
      index: false,
      setHeaders(res, file) {
        const name = path.basename(file);
        if (file.includes(`${path.sep}assets${path.sep}`)) {
          res.set('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (
          name === 'sw.js' ||
          name.startsWith('workbox-') ||
          name.endsWith('.webmanifest')
        ) {
          noCache(res);
        }
      },
    }),
  );
  router.get(/^\/(?!api\/|socket\.io\/).*/, page);
  return { router, csp };
}

# FactoryFlow — Progress

## Phase 1 — Repo and tooling

**Built**

- npm workspaces monorepo: `apps/client`, `apps/server`, `packages/shared`, `packages/sim-engine`.
- Root tooling: ESLint 9 flat config, Prettier, `.editorconfig`, `.nvmrc` (20), `.gitattributes` (LF), `.gitignore`.
- Root scripts: `dev`, `build`, `lint`, `test`, `format`, `check` (lint, then test). No CI by design.
- Server skeleton: `app.js` / `server.js` split, Zod env validation (fails fast), Mongoose connect with retry,
  pino logger with request ID on every request, helmet, CORS allow-list, JSON body limit, 404 and central
  error handler using `{ error: { code, message, details } }`, `GET /api/v1/health`.
- Client skeleton: Vite + React 18, dev proxy to the API, health page with loading / error / success states,
  design tokens (dark and light) as CSS variables.
- Shared package: error codes, roles, cause enum, error and health Zod schemas.
- Tests: Jest + Supertest + mongodb-memory-server (replica set) for the server; Vitest + React Testing Library
  for the client; `node --test` for the two packages.
- `docker-compose.yml` (server, client, single-node Mongo replica set) for offline development.

**How to run**

See README.md. In short: `npm install`, create `apps/server/.env` from `.env.example`, `npm run dev`
(client http://localhost:5173, API http://localhost:4000/api/v1/health), and `npm run check` before pushing.

**Known gaps**

- ~~Tailwind, Redux Toolkit / RTK Query, React Router and fonts are not installed yet~~ (done in Phase 2).
- Health reports only the database; job queue and AI adapter checks come with their phases.
- The first server test run downloads a MongoDB binary (cached afterwards).
- Docker Compose setup has not been exercised on every OS; Atlas remains the default.
- No auth, plant scoping, audit log or OpenAPI spec yet (later phases).

## Phase 2 — Design system and app shell

**Built**

- Server: the HTTP request log is now one line per request (method, url, status, response time, request ID).
  Headers are never logged; 4xx log at `warn`, 5xx at `error`. Covered by `apps/server/test/request-log.test.js`.
- Tailwind 3 with the section 11.2 colour tokens as CSS variables (RGB channels, so `bg-bottleneck/20` works),
  dark and light values switched by `data-theme`. Tailwind names: `bg`, `surface`, `surface2`, `border`, `text`,
  `muted`, `bottleneck`, `good`, `cause-process|rework|changeover|breakdown`. Raw colour values live only in
  `src/styles/tokens.css`. Space Grotesk and JetBrains Mono are self-hosted through `@fontsource`.
- Theme toggle: follows the system setting on first visit (and live OS changes until the user chooses), the
  choice is saved in `localStorage` (`ff-theme`). An inline script in `index.html` sets `data-theme` before first
  paint, so there is no flash. Saving on the user profile is a TODO for the auth phase.
- `components/ui`: Button, IconButton, Panel, KpiTile, StatusChip, Badge, DataTable (sortable, loading, empty and
  error states), Skeleton, EmptyState, ErrorState, Modal, Drawer, Tabs, Toast, Tooltip and React Hook Form field
  wrappers (Form, FormField, TextField, TextareaField, SelectField). Modal, Drawer, Tabs and Tooltip sit on Radix.
- Glow utilities in `src/styles/glow.css`: `live-dot`, `glow-bottleneck`, `conveyor-stripe`. Light theme uses a
  tinted ring instead of a halo. All are switched off under `prefers-reduced-motion`.
- App shell: icon sidebar with the 12 pages, top bar (breadcrumb, search box, API status dot, theme toggle,
  notification bell, avatar). Below 760 px the sidebar becomes a horizontal strip above the top bar.
- React Router with all 12 pages as lazy placeholders (one chunk each), a 404 page, a route error boundary that
  keeps the shell, and `/dev/ui`.
- Command palette (cmdk) on Ctrl+K / Cmd+K, also opened by the top-bar search box. Jumps to any page, switches theme.
- Redux Toolkit store (`ui` slice for theme and palette) and an RTK Query `baseApi` at `/api/v1`. The health dot
  uses its `getHealth` endpoint and polls every 30 s.
- `/dev/ui`: every component, rendered in the dark and light themes side by side.
- Tests (Vitest + RTL): Button, DataTable, theme toggle, plus app-level tests for routing, health status and the
  command palette. 41 client tests in total.

**How to run**

`npm run dev`, then open http://localhost:5173 (shell) and http://localhost:5173/dev/ui (design system).
`npm run check` runs lint and all tests.

**Known gaps**

- Page routes are placeholders; the notification bell, avatar menu and role-based navigation are stubs
  (TODO comments name the later phase).
- DataTable sorts client-side only; server-driven sorting and cursor pagination arrive with the first list endpoints.
- Orange on white is about 3.7:1 in the light theme (a fixed section 11.2 value). It is used for borders, dots and
  glow, never for small text; error text uses the primary text colour with an orange marker.
- Overlays (modal, drawer, toast) render at the page root, so on `/dev/ui` they follow the app theme, not the
  preview column they were opened from.
- The main JS bundle is about 660 kB (220 kB gzipped); the 3D and chart libraries are not in yet. Chunk splitting
  to be tuned later.
- `@testing-library/jest-dom` is inlined in `vite.config.js` (`test.server.deps.inline`); without it its matchers
  attached to a second copy of vitest.
- PWA, Framer Motion beyond the page fade, count-up numbers and dnd-kit are left to the phases that need them.
- Not checked in a real browser by the agent: see the checklist in the phase report.

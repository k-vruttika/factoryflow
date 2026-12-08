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

## Phase 3 — Authentication and Users (module 13)

**Built**

- Shared (`packages/shared`): the five roles (`admin`, `plantManager`, `operator`, `qcInspector`,
  `maintenanceTech`) and the section 6.1 permission matrix, defined once in `roles.js`. The server uses it in
  `requireRole`; the client uses it for route guards, the sidebar and the command palette. Zod schemas for
  auth, users, plants and cursor-paginated lists. Role names changed from snake_case to camelCase.
- Models: `users` (unique email; `passwordHash` never selected by default; `status` is invited, active or
  deactivated; `themePreference`), `plants`, `refreshTokens` (family, SHA-256 hash, expiry, revoked with
  reason, TTL index), `invites` and `passwordResets` (hashed single-use tokens with expiry), and `auditLogs`
  (actor, action, entity, before/after diff, request ID, IP; text index ready for Phase 10).
- Auth (`/api/v1/auth`): login, logout, refresh, me (GET/PATCH), sessions (list, revoke one, revoke all
  others), invite, invite lookup, accept invite, forgot password, reset password.
  - Access token: HS256 JWT, 15 minutes by default, kept only in memory by the client.
  - Refresh token: an opaque 256-bit random value in an `httpOnly`, `SameSite=Strict` cookie scoped to
    `/api/v1/auth` (`Secure` in production). Only its hash is stored. Every refresh rotates it within the same
    family (one family = one session). A rotated token presented again revokes the whole family, returns
    `TOKEN_REUSED` and writes an `auth.refreshTokenReuse` audit entry. Two refreshes racing with the same token
    cannot both win (conditional claim).
  - `requireAuth` also checks that the user is active and the session is not revoked, and reads role and plant
    from the database. Remote logout, deactivation and role changes therefore apply on the next request.
  - Password reset signs out every session. Forgot-password always answers 202.
  - bcrypt hashing (12 rounds by default). Unknown emails still pay one bcrypt compare (timing).
- Middleware: `requireAuth`, `requireRole(...permissions)`, `plantScope` (sets `req.plantScope`) and
  `validate` (shared Zod schemas for params, query and body, parsed into `req.valid`).
- Plant scoping: the `plantScoped` Mongoose plugin adds `Model.scoped(req.plantScope)`, and every query on
  plant-owned data goes through it. Non-admins are confined to their own plant: asking for another plant is a
  403, or a 404 on `GET /plants/:id`. Admins are cross-plant.
- Users and plants admin:
  - `GET/PATCH/DELETE /users` (DELETE deactivates; it is a soft delete) with cursor pagination, `?sort=`,
    `?q=` and role, status and plant filters.
  - Plants CRUD. A plant that still has users cannot be deleted (409).
  - Admins cannot change their own role or deactivate themselves.
  - Every change writes an audit entry inside a transaction: `user.invite`, `user.reinvite`,
    `user.activate`, `user.roleChange`, `user.deactivate`, `user.reactivate`, `user.update`,
    `user.passwordReset`, `plant.create`, `plant.update`, `plant.delete`.
- Rate limits (express-rate-limit, per IP): auth endpoints 20 per 15 minutes, refresh 120 per 15 minutes, the
  whole API 600 per minute. All are configurable; a 429 uses the standard error shape with
  `retryAfterSeconds`.
- Mail: Nodemailer. `MAIL_TRANSPORT=console` (the default) logs the invite or reset link to the server
  console; `smtp` sends real mail. A failed invite email does not fail the invite (`emailSent: false`).
- Config: new env vars are validated at start-up (`JWT_ACCESS_SECRET`, token lifetimes as durations like
  `15m`, rate limits, cookie, mail, `APP_URL`, `TRUST_PROXY`, `API_DOCS`). In production the server refuses the
  placeholder secret and the console mailer.
- OpenAPI 3.1 generated from the shared Zod schemas: `GET /api/v1/openapi.json`, with Swagger UI at
  `/api/v1/docs` (off in production by default). A test fails if any route is not documented.
- Seed: `npm run seed` (plain `node`, so it works on Windows and Ubuntu) upserts the plant "Bengaluru Plant 1"
  (BLR-1, three shifts) and one active user per role. It is idempotent and prints the emails and password.
- Client:
  - Login, forgot-password, reset-password and accept-invite pages in an auth layout with the theme toggle.
    Forms use React Hook Form with the shared Zod schemas.
  - The RTK Query base query attaches the access token. On a 401 it refreshes once and retries. Concurrent
    401s share a single refresh, which runs under a cross-tab Web Lock where the browser supports it.
  - The session is restored from the cookie on load, with a skeleton splash meanwhile.
  - Route guards: `RequireAuth` sends you to /login and back afterwards; `RequirePermission` shows a 403 page
    inside the shell; `PublicOnly` sends signed-in users home.
  - Role homes (section 11.5): admin → `/admin/users`, plant manager → `/`, operator → `/simulation-runs`,
    QC inspector → `/qc-station`, maintenance tech → `/maintenance`.
  - The sidebar and command palette list only the pages the role can open.
  - Admin and Audit (`/admin`):
    - Users tab: search, role and status filters, "Load more" cursor paging, invite, resend invite, edit
      name/role/plant, and deactivate/reactivate with confirmation.
    - Plants tab: create and edit (with shifts), delete.
    - Audit log tab: a stub until Phase 10.
    - Plant managers see only the audit tab.
  - My sessions (`/account/sessions`): device, IP, sign-in and last-active times; log out one session or all
    others.
  - Avatar menu (Radix dropdown): name, role, email, My sessions, Log out.
  - Theme: choosing a theme while signed in saves it on the profile (`PATCH /auth/me`), and a saved profile
    theme is applied on sign-in.
- Tests:
  - Server, 75 tests (Jest + Supertest, one shared mongodb-memory-server replica set via `globalSetup`). They
    cover the auth flows, refresh rotation and reuse detection (including the concurrent race), remote
    logout, role guards for every role, plant scoping (a plant A user cannot read plant B), audit entries,
    pagination, rate limiting, invite and reset single use and expiry, OpenAPI coverage and the seed.
  - Client, 81 tests (Vitest + RTL with a route-matching fetch mock). They cover login and role homes, silent
    refresh and single-flight, route guards, the avatar menu and logout, theme persistence, the invite and
    reset pages, and the admin and sessions pages.
  - Shared, 15 tests (`node:test`).

- Playwright e2e (`npm run e2e`, Chromium only, kept out of `npm run check`):
  - Starts its own API (port 4100) and Vite client (port 5174) through the Playwright `webServer` config.
    The API command drops the `factoryflow_e2e` database on the local Docker Mongo, seeds it, and then
    starts. The reset script refuses anything other than a local `*_e2e` database.
  - 25 tests in `e2e/`:
    - Phase 2: every sidebar page opens; the 404 page; theme toggle survives a reload; Ctrl+K "inv" Enter
      goes to Inventory; `/dev/ui` modal, drawer and form errors; the 390 px top strip; no page scrolls
      sideways at 390 px.
    - Phase 3: each seeded role lands on its home; wrong password; operator blocked from admin; logout
      and redirect; return-to-page after login; session survives a reload with correct cookie flags.
    - Screenshots of 18 pages in dark and light, desktop (1440 px) and phone (390 px), saved to
      `e2e-screenshots/` (git-ignored).
  - Fixed after reviewing the screenshots:
    - DataTable: the sr-only `<caption>` escaped the table's scroll box, so the users, plants and sessions
      pages scrolled sideways on phones (up to 917 px wide on a 390 px screen). The wrapper is now
      `relative`. Data cells (mono, no-wrap and action columns) no longer wrap.
    - `/dev/ui` preview columns overflowed by 85 px on phones (a grid item's `min-width: auto`).
    - The users search box collapsed to its icon on phones.
    - On your own row in the users table, Edit was out of line with the other rows.
  - `docker-compose.yml`: the `server` service now sets `JWT_ACCESS_SECRET` (dev placeholder), `APP_URL`
    and `MAIL_TRANSPORT`. Without them it stopped starting in Phase 3.

**How to run**

1. Add the new variables to `apps/server/.env` (see `.env.example`). At minimum, set `JWT_ACCESS_SECRET`
   (32+ characters).
2. Run `npm run seed`. It prints five users: `admin@`, `manager@`, `operator@`, `qc@` and
   `maintenance@factoryflow.local`, all with the password `Factory@2026`.
3. Run `npm run dev` and sign in at http://localhost:5173. API docs: http://localhost:4000/api/v1/docs.
4. Run `npm run check` before pushing.
5. Browser tests: run `npx playwright install chromium` once, then `docker compose up -d mongo`, then
   `npm run e2e`.

**Known gaps**

- Admins are cross-plant: they manage plants and users for the whole organisation. If admins should be
  plant-bound too, `CROSS_PLANT_ROLES` in `packages/shared/src/roles.js` is the single switch.
- The audit log UI (list, search, diffs) comes in Phase 10; entries are already being written.
- Forgot-password does a database lookup and insert only for real accounts, so response time can still
  differ slightly between known and unknown emails. The email itself is sent without awaiting.
- Rate limits use the in-memory store, so counts are per process and reset on restart. A shared store (Mongo
  or Redis) is needed before running more than one API instance. Set `TRUST_PROXY` behind a reverse proxy.
- There is no account lockout beyond the IP rate limit, no MFA, and no "change password while signed in"
  screen yet (use forgot password).
- User-agent parsing on the sessions page is a simple heuristic.
- `npm audit` reports moderate advisories in Jest 30's dev-only `glob` dependency. They are pre-existing and
  not in the shipped app; the suggested fix downgrades Jest, so it is left as is.
- The `schemas` chunk (Zod plus the shared schemas, about 23 kB gzipped) loads on the auth and admin pages.
- E2E covers Chromium only and runs against the Vite dev server, not the production build. Invite and
  reset links are covered by Jest/Vitest tests, not yet clicked through in the browser (they are only in
  the server log).
- E2E screenshots are for human review; there is no pixel comparison (visual regression) yet.
- On phones the sidebar strip scrolls sideways; the clipped last icon is the only hint that there is more.

## Phase 4 — Plant and Line Designer (module 01) and Product Profiles (module 14)

**Built**

- Shared (`packages/shared`):
  - `lines.js`: machine types, cycle-time distributions (fixed, normal, triangular, uniform,
    exponential; seconds per unit), the machine schema, and the line design schema with its
    structural rules (`designIssues`). Each node feeds at most one next step, there are no
    loops, nodes and machines/buffers match, and codes are unique. Also `orderFlow`, the CSV
    import columns and the response schemas.
  - `products.js`: a discriminated union per type (liquid, solid, powder). Each type has its own
    containers, fill fields and QC limits (SYNOPSIS 9.5), and the fill target must sit inside
    the QC limits.
  - `money.js`: rupees ↔ integer paise without float errors, and `formatInr`.
  - New error code `UNSUPPORTED_MEDIA_TYPE` (415).
- Models:
  - `lines`: plantId, name (unique per plant), description, `layout { nodes[], edges[] }`,
    `buffers[]`, `version`, `updatedBy`. A node's id is its machine's `_id` (or its buffer's id).
  - `machines`: plantId, lineId, code (M01…, unique per line), type, speed (units/min),
    `cycleTime`, `mtbfMin`, `mttrMin`, `changeover { sameTypeMin, crossTypeMin }` and
    `rejectRate` (a fraction). It has the compound index (lineId, type).
  - `products`: a base schema plus three Mongoose discriminators (key `type`), price in paise,
    and the image stored in GridFS (bucket `productImages`).
- API (all plant-scoped, Zod-validated, audited and documented in OpenAPI). Reading needs
  `viewDashboards`; changing needs `designLines` (admin, plant manager).
  - `GET/POST /lines`, `GET/PUT/DELETE /lines/:id`. `PUT` saves the whole design and needs the
    `version` it started from. A stale save writes nothing and returns 409 with the current line
    in `error.details.current`. Every line change goes through one service (`commitLine`). It
    validates the design and syncs the machines inside one transaction with a conditional
    version bump, so two racing saves cannot both win.
  - `POST /lines/:id/import` (body `text/csv`): `mode=validate` returns a per-row report
    (create / update / error, with column and message); `mode=commit&version=N` saves only when
    every row is valid. New codes are chained after the end of the flow.
  - `GET/POST /machines`, `GET/PATCH/DELETE /machines/:id`: single-machine changes. Each one bumps
    the line version, so an open designer gets a conflict instead of overwriting it. Deleting a
    machine reconnects its neighbours.
  - `GET/POST /products`, `GET/PUT/DELETE /products/:id`, `GET/PUT/DELETE /products/:id/image`.
    The type cannot change. Images are PNG, JPEG or WebP up to 2 MB, and the bytes must match
    the content type (no SVG). Downloads send an ETag.
  - Deleting a plant is refused while it still has lines or products.
- Seed: `npm run seed` also creates **Line A** (Rinser → Filler → accumulation buffer → Labeller
  → QC Inspection → Packer) if it is missing, and upserts one product of each type: Mango Juice
  500 ml, Butter Biscuits 12-pack and Detergent Powder 1 kg. A Line A that already exists is
  left as it is.
- Client:
  - **Line Designer** (`/line-designer`): a list of lines with their machines in flow order,
    count, version and last edit (time and person), plus search, new line and delete.
  - **Designer** (`/line-designer/:lineId`):
    - Palette of eight machine types and a buffer: drag onto the canvas or click to add.
    - dnd-kit canvas with a 20 px snap grid.
    - Connect nodes with the arrow on a node (shown on hover or selection), the "Feeds into"
      select, or "Connect left to right".
    - The inspector edits every machine parameter and shows inline errors from the shared
      schema.
    - Undo and redo, with buttons and Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z. Typing in one field is one
      undo step. Delete removes the selected node.
    - Debounced autosave (1 s). The indicator shows Saved, Unsaved changes, Saving…, "Not saved:
      fix the design", Save failed (Retry), or Conflict. The browser warns before you leave
      with unsaved edits.
    - On a 409, a dialog offers **Merge my changes** (a three-way merge by id; where both sides
      changed the same item, yours wins; clashing connections and duplicate codes are repaired
      and listed; the merge saves at once) or **Reload their version**.
    - CSV import dialog with a template download and the per-row report.
    - Roles without `designLines` (operator, QC inspector, maintenance tech) get a read-only
      view: no palette, inspector disabled, no saves. The sidebar now shows Line Designer to
      every role.
  - **Products** (`/products`, new sidebar entry):
    - Table with image thumbnails, search (name or SKU), type and container filters, and price
      in rupees.
    - Create/edit form whose fields change with the type (radio cards). Price is entered in
      rupees and sent as paise. The image is chosen in the form and uploaded on save.
    - Read-only for roles without `designLines`.
  - The breadcrumb knows the nested designer and product routes.
- Tests:
  - Server, 120 (Jest + Supertest). Lines: 409 on a stale save, a racing save, design
    validation, code swaps, a machine id taken from another line, the machine routes and
    roles. CSV parser and import report: validate, commit, stale version, header errors, 415.
    Products: discriminator validation at model and API level, CRUD, SKU uniqueness per plant,
    the GridFS image lifecycle and rejected uploads. Plant scoping on every new route. OpenAPI
    covers every route. The seed is checked too.
  - Client, 106 (Vitest + RTL). The undo/redo reducer (edits, history, coalescing, cap), the
    three-way merge, and the designer page: read-only for operators, autosave PUT with the
    version, Ctrl+Z, inspector connect, invalid value blocks saving, conflict reload and
    merge. Also the lines list, the product list, and the product form (fields switch by type,
    price sent in paise).
  - Shared, 23 (`node:test`).
- E2E: per the change of plan, no new Phase 4 specs and no Phase 4 screenshots. The existing
  suite was updated: the sidebar test includes Products; the two 390 px tests and the phone
  screenshots were removed (the app now targets desktop, 1280 px and wider).
- Checked in a real browser (Chromium, 1440 px) with a throwaway script that was deleted
  afterwards:
  - Built a 5-machine line by dragging from the palette, connected it, moved a node (snaps to
    the grid), and it survived a reload.
  - Two signed-in contexts edited one line: the second got the conflict dialog, and Merge kept
    both changes.
  - The operator view is read-only.
  - It found two bugs, both fixed: drag attributes marked nodes `aria-disabled` while
    connecting or read-only, and the merged design waited for the debounce while showing
    "Saved".
- The "what to check in the browser" list was then run against the seeded dev data with a
  second throwaway script (1440 px, a screenshot per step, deleted afterwards). All checks
  pass:
  1. Line A: add a machine, change its speed, Ctrl+Z / Ctrl+Y, Saved, and it survives a reload.
  2. Typing `abc` into a speed field shows "Enter a number" and sends no save.
  3. One product of each type: created with an image and price 120.5 (₹120.50, 12050 paise),
     edited, then deleted.
  4. CSV import: the broken row is reported per column and Import stays disabled; the fixed
     file imports 3 chained machines.
  5. Operator and QC inspector: the designer and products are view-only, and
     `/products/new` is refused.
  6. Swagger lists the Lines, Machines and Products tags.

  It found one bug, fixed: every `Modal` was centred only by its pop-in animation, so once the
  150 ms animation ended the dialog moved off-centre (its top-left at the screen centre). This
  dated from Phase 2. The resting state now has its own translate.

**How to run**

1. `npm install` (adds `@dnd-kit/core`).
2. `npm run seed` creates Line A and the three products (it is safe to re-run).
3. `npm run dev`, sign in as `manager@factoryflow.local` / `Factory@2026`, and open Line
   Designer or Products. API docs: http://localhost:4000/api/v1/docs (tags Lines, Machines,
   Products).
4. `npm run check`; `docker compose up -d mongo` then `npm run e2e`.

**Known gaps**

- Desktop only (1280 px+). Smaller screens get the same layout; the designer is not adapted.
- Presence of co-editors (avatars, `layout:locked`) is a TODO for Phase 6 (Socket.IO). Until
  then, conflicts are caught on save (409) and resolved by merge or reload.
- Autosave waits 1 s after the last edit. Edits made less than a second before closing or
  reloading the tab are caught by the browser's "leave page?" prompt, not saved silently.
- Undo history is per browser tab and is cleared on reload, merge, reload-theirs and import.
- A merge keeps your version of any item both sides changed; there is no field-level diff UI.
- Lines are serial flows (one in, one out per node); parallel branches would need a later
  schema change.
- Deleting a line or product does not yet check for scenarios, runs or orders that reference
  it (TODOs name Phases 5 and 10). Deleting a machine does not check work orders (Phase 11).
- Product permissions reuse `designLines` (admin, plant manager); there is no separate
  product permission in the SYNOPSIS 6.1 matrix.
- `GET /products/:id/image` needs the bearer token, so the client fetches images as blobs.
  Thumbnails are not resized on the server.
- Long buffer names are truncated on the canvas (the full name is in the inspector).

## Phase 5 — Simulation Engine (03), Job Runner (04) and Scenario Manager (05)

**Built**

- Engine (`packages/sim-engine`, pure JS; a test fails if a source file uses Node, DOM or the
  unseeded generator):
  - Seeded mulberry32 generator. Each replication gets its own seed from the run seed
    (replication 0 keeps the run seed). Inside a replication there is one random stream per
    purpose and machine (processing, failures, rejects, arrivals), so changing one machine
    leaves the others' random numbers alone (common random numbers across scenarios).
  - Binary-heap event queue on (time, insertion order): ties are first-in first-out and runs
    are deterministic. Event types: arrival, start, finish, breakdown, repair, changeover, rework.
  - Serial line model: each machine has a finite input buffer; blocking after service; starving;
    calendar-time breakdowns (Exp(MTBF), repair Exp(MTTR)) that pause the work in hand and resume
    it; changeovers (same-type or cross-type minutes) when the product changes between batches;
    rejects at a machine with a rework route go back to an earlier machine's priority rework
    queue and count as rework until they pass again, otherwise (or after `maxAttempts`) they are
    scrapped. Arrivals are "always available" or Poisson.
  - Processing times: fixed, normal (truncated above 0), lognormal (new; also added to the line
    designer), triangular, uniform, exponential. `speed` sets the mean (60 / speed s); the
    distribution sets the spread around it. With the designer's defaults the two agree.
  - Records per machine: seconds in each state (process, rework, changeover, breakdown, blocked,
    starved), output, rejects, rework, breakdowns, changeovers, time-weighted queue. Optional:
    per-minute timeline, incident log, and a full trace (state changes and cause-tagged periods;
    `mergeActivePeriods` joins them into active periods for Phase 6). Warm-up support.
  - KPIs: throughput per hour, good output, utilisation (process + rework), WIP, average queue,
    rejects, scrapped, reworked.
  - `runReplications`: N replications with a 95% Student-t interval for every KPI and per machine.
  - `mockEventStream`: a fixed, scripted 8-hour stream for Line A (ticks plus a breakdown, a
    changeover and a rework surge), with the expected bottleneck and cause of each incident.
  - 24 tests: determinism, M/M/1 against the formulas (ρ 0.8, L 4, Lq 3.2, throughput), blocking,
    starving, breakdown resume, the rework loop (including scrap after max attempts and unit
    conservation), changeovers, timeline and period bookkeeping, warm-up, intervals, cancel.
- Shared: scenario config schema and rules; `lineToScenarioConfig` (machines in flow order, the
  buffer node capacity in front of each machine or 2 when there is none, a rework route from
  every QC inspection to the machine before it; refuses a line that is not one connected flow);
  `diffScenarioConfigs` (readable changes); simulation request/response schemas; `RUN_KPIS`.
  New error code `SERVICE_UNAVAILABLE` (503).
- Server:
  - Models: `scenarios` (lineId, config snapshot, version, parentId, last 50 edits with what
    changed), `simulationRuns` (copy of the scenario config, seed, replications, shift, status,
    progress, KPI means, `ci`, per-machine and per-replication results, attempt, jobKey,
    idempotency key; index (plantId, status)), and `runEvents` as a time-series collection
    (replication 0: one sample per machine per simulated minute plus incidents; indexes
    (runId, t) and (lineId, t)).
  - Job runner: Agenda 6 (`agenda` + `@agendajs/mongo-backend`, collection `agendaJobs`) and a
    worker-thread pool (`SIM_WORKERS`, default cores − 1, at most 4). One job per run attempt
    with the unique, insert-only key `sim:<runId>:<attempt>`; the handler claims the run with a
    conditional update, so duplicate or stale jobs do nothing. Progress is written at most every
    250 ms. Cancel terminates the worker (or removes a queued job); a cancel made on another
    instance is noticed on the next progress write. Infrastructure failures retry twice with
    exponential backoff; engine input errors fail at once. On start-up every queued or running
    run is re-queued (safe because keys are insert-only). `JOB_PROCESSING=false` gives an
    API-only instance. Health now reports `jobs`.
  - Routes (plant-scoped, Zod-validated, in OpenAPI; reading needs `viewDashboards`, changing
    needs `runSimulations`): `GET/POST /scenarios`, `GET/PUT/DELETE /scenarios/:id` (PUT needs
    the version, stale → 409 with `details.current`; delete removes its runs, re-parents clones,
    and is refused while a run is active), `POST /scenarios/:id/clone`, `GET/POST /simulations`
    (a repeated `idempotencyKey` returns the first run), `GET/DELETE /simulations/:id` (DELETE
    cancels), `POST /simulations/:id/retry`, `GET /simulations/:id/events`. Scenario create,
    update, clone and delete are audited. Deleting a line that has scenarios is now a 409.
  - Seed: the **Line A baseline** scenario (Line A as designed, one batch of Mango Juice 500 ml).
- Client (`/simulation-runs`, tabs Run console, Scenarios, Compare runs):
  - Run console: scenario, seed (with a random button), replications (1–100, presets), shift
    length; each click carries an idempotency key. The latest run shows live progress (polled
    every second; Socket.IO is Phase 6), Cancel, then its headline KPIs. Recent runs table with
    KPI ± half-width, live while a run is active; tick up to three finished runs to compare.
  - Run results (`/simulation-runs/runs/:id`): six KPI tiles with mean, half-width and 95% CI;
    per-machine table with utilisation ± CI and a stacked bar of time in each state; replication
    spread strip; Cancel, Retry and "Run again" (prefills the console with the same settings).
  - Compare (`/simulation-runs/compare?runs=a,b,c`): KPIs side by side with deltas against the
    baseline and "better / worse / within noise" from the intervals, interval bars on a shared
    axis, per-machine utilisation, and what differs in configuration and settings.
  - Scenario manager: list as a clone tree; new scenario from a line; clone, delete, run.
    Editor: name, description, machine parameters (buffer, speed, MTBF, MTTR, reject %,
    changeovers), arrivals, breakdowns, warm-up, rework routes and batches; validation from the
    shared schema; save with the version, and on a 409 "reload their version" or "save mine as a
    new scenario"; unsaved-changes guard. Version history: the tree (ancestors and clones),
    changes against the parent, and the edit list.
- Tests: engine 24, shared 29, server 142 (scenarios: snapshot, 409, history, clone names,
  delete rules, roles, plant scoping; simulations with real Agenda and worker threads on the
  in-memory replica set: KPIs and CIs, stored events, determinism, idempotency key, cancel running
  and queued, retry giving the same results, input errors, recovery of orphaned runs, 503 without
  a queue, pagination, roles and scoping), client 119 (console, validation, results, compare,
  clone tree, save, 409, version history, role guard). E2E unchanged; all 19 pass.
- Browser checks (throwaway Playwright script, 1440 px, seeded dev data, a screenshot per step,
  deleted afterwards). All pass:
  1. Line A baseline, seed 2026, 10 × 8 h, run twice from the console ("Run again"): identical
     KPI tiles, and identical KPIs, intervals and machine results in the API (2,159 units/h).
  2. 30 replications × 24 h ran for about 7 s in a worker while Line Designer, Products,
     Scenarios and Command Center each opened in about 0.3 s and `/health` answered in under
     25 ms; the run finished with n = 30 intervals.
  3. Cloned Line A baseline, changed M05 Packer speed 40 → 50, saved (v2; the history lists the
     change), ran both with seed 7, ticked both and compared: throughput 2,106 ± 76 vs
     2,558 ± 93 (+21.5%, better); the diff shows "M05 Packer · speed 40/min → 50/min".
  4. Cancelled a 100 × 24 h run while running: it stayed cancelled, with no results or events.

  The screenshot review found and fixed: the latest-run KPI tiles overflowed the console column;
  Cancel and Open results were misaligned; rework selects cut off machine names; edit-history
  dates wrapped; batch quantities had no digit grouping; in the dark theme "starved" was
  invisible and "blocked" looked like processing (bars now read filled = active, faint =
  blocked, empty = starved).

**How to run**

1. `npm install` (adds `agenda` and `@agendajs/mongo-backend`).
2. Optional new variables in `apps/server/.env` (see `.env.example`): `JOB_PROCESSING`,
   `JOB_POLL_INTERVAL`, `SIM_WORKERS`.
3. `npm run seed` adds the Line A baseline scenario (safe to re-run).
4. `npm run dev`, sign in as `manager@factoryflow.local` or `operator@factoryflow.local`
   (`Factory@2026`) and open Simulation Runs. API docs: tags Scenarios and Simulations.
5. `npm run check`; `docker compose up -d mongo`, then `npm run e2e`.

**Known gaps**

- Progress is polled every second; streaming progress and machine ticks over Socket.IO is
  Phase 6. Bottleneck detection and shift records are Phase 6 (the engine already records
  cause-tagged periods, and the mock stream is ready).
- Only replication 0 is stored in `runEvents` (per-minute samples and incidents). Any full trace
  can be regenerated exactly from the run's config and seed.
- Lines are serial; breakdowns are calendar-time, not operation-dependent; the rework queue is
  unbounded and served first; there is no transport time.
- Cycle-time distributions are edited in the Line Designer, not in the scenario editor (speed,
  buffers and the rest are editable there). A scenario does not refresh from its line after the
  line changes; create a new scenario instead.
- A run that was executing when its API process died is picked up again only after the Agenda
  lock expires (10 minutes).
- Run start, cancel and retry are not audited (they are not configuration changes); scenario
  changes are.
- Deleting a product does not yet check scenario batches that name it (the batch keeps its name).
- The dev database now holds the runs and cloned scenarios made by the browser checks.

## Phase 6 — Cause-Attributed Detection (06) and real time (Socket.IO)

**Built**

- Engine (`packages/sim-engine`, v0.6.0):
  - `detectBottlenecks(trace, { start, end, minIntervalSec, log })`: the Active Period Method.
    Touching cause-tagged periods merge into active periods; at every moment the machine with the
    longest current active period is the bottleneck. Intervals shorter than `minIntervalSec`
    (60 s on the server) go to a neighbour. Each interval carries seconds per cause, its dominant
    cause and share, and evidence from the incident log (the breakdown or changeover that
    overlaps it, or the rejects sent back to it for rework and from which machine). Each change
    of machine is a shift, with its shifting phase (overlap of the two active periods). Per
    machine: bottleneck seconds, share and seconds per cause; `primaryId`.
  - `traceFromTicks` turns sampled states (the mock stream) into a trace. The mock stream now
    behaves like a real line in front of a bottleneck (upstream machines wait one minute in
    four), so detection finds every scripted incident with its machine and cause (tested).
  - `runReplications` takes `each` options for every replication; changeover events carry
    `toBatch`.
- Shared (`analysis.js`): causes and labels, the shift list query, socket event names and
  payload schemas, rooms, the layout lock time to live (30 s), and wording helpers
  (`formatSimClock`, `formatSimDuration`, `describeShift`), for example "Bottleneck shifted
  M05 → M02 at 06:17:25. Cause: breakdown (100% of M02 active time). Source: Breakdown at
  06:17:25, repaired after 30 min 37 s."
- Server:
  - The worker traces every replication and runs detection on each (replication 0 in full with
    evidence, the others as primary machine and shares), and posts replication 0's per-minute
    states once it is done.
  - `simulationRuns.bottleneck`: intervals of replication 0, per-machine share with a 95%
    interval over replications, and how often each machine was the primary bottleneck. Run
    summaries carry `bottleneckId`.
  - `bottleneckShifts` collection: run, line, scenario, seq, time, from, to, cause, share,
    seconds per cause, held for, shifting phase, evidence, a one-line summary, and a polymorphic
    `source` (`refPath`: the Machine that broke down or rejected, or the Product of the batch
    changed over to) that `populate` loads from the right collection. Indexes (runId, sec),
    (plantId, createdAt), (lineId, createdAt), (plantId, cause, createdAt). Retry, a cancel
    during the final write, and scenario delete remove a run's shifts.
  - Routes (plant-scoped, `viewDashboards`, OpenAPI tag Analysis): `GET /analysis/shifts`
    (cursor pagination, `runId`, `lineId`, `machineId`, `cause`, `q`, sort),
    `GET /analysis/shifts/:id` (source populated), `GET /analysis/runs/:id` and
    `GET /analysis/latest?lineId=` (timeline, per-machine shares, stations, first 500 shifts).
  - Socket.IO on the API port (path `/socket.io`, proxied by Vite in development). The
    handshake takes the access token and checks user and session like the REST middleware.
    Rooms: plant (admins: all plants), line, user. Server events: `sim:status`, `sim:progress`
    (at most every 100 ms), `sim:tick` (replication 0's per-minute machine states and queues, to
    the line room, for the 3D twin), `bottleneck:shift` (first 50), `bottleneck:detected`,
    `presence:join` / `presence:leave`, `layout:locked` / `layout:unlocked`, `layout:saved`.
    Client events with acknowledgements: `line:watch` (checks the line is in the plant scope),
    `line:unwatch`, `layout:editing`, `layout:release`.
  - Layout lock (advisory): the first editor with unsaved changes holds it (needs
    `designLines`), renewed every 10 s while editing, released on save, leave or disconnect,
    and it lapses 30 s after the last change. Others see who holds it; saving is still guarded
    by the version (409).
- Client:
  - One socket per tab (`src/realtime`), connected while signed in and picking up refreshed
    tokens. Progress and status update the cached run; a finished run refreshes run lists and
    analysis. The run console and run results poll only as a fallback (1 s while the live link
    is down, 10 s while it is up).
  - Bottleneck Intelligence (`/bottleneck-intelligence?run=`): run picker; KPI tiles (primary
    bottleneck and in how many replications, number of shifts, most frequent disruption, time
    lost to disruptions); the cause-coloured timeline (a lane per machine, shift markers, an
    always-visible legend, a replay playhead that glows only while playing and not under
    reduced motion, click the axis to jump); cause breakdown per machine with the interval over
    replications; shift history with a cause filter; a shift drawer with the sentence, cause
    split, evidence and a link to the source record. Loading, empty, old-run ("run it again")
    and error states.
  - Line Designer: co-editor avatars (the lock holder outlined), a banner while someone else is
    editing, and "X saved version N · Load their version" when they save and you have no
    unsaved changes.
- Tests: engine 30, shared 32, server 158 (detection stored on a real run with worker threads,
  analysis routes, pagination, filters, search, populate, plant scoping, the events a run
  publishes, cleanup on retry and delete; Socket.IO auth, plant rooms, line scope, presence with
  two tabs, the lock and its expiry, `layout:saved`), client 125 (the page, replay, empty and
  old-run states, live refresh, live progress without polling, the "succeeded before results"
  case, designer presence). E2E unchanged.
- Browser checks (throwaway Playwright script, 1440 px, seeded data, a screenshot per step,
  deleted afterwards). All pass:
  1. Before any run the page shows its empty state.
  2. Line A baseline, seed 2026, 30 × 24 h from the console: 30 `sim:progress` events over the
     socket, the bar moved, and the page made 2–3 run requests in 11–27 s instead of one a
     second; `bottleneck:shift` and `bottleneck:detected` arrived.
  3. Bottleneck Intelligence: 5 lanes, 14 shifts; M05 Packer is the primary bottleneck (85% of
     replication 1, primary in 30 of 30 replications); breakdowns are the most frequent
     disruption.
  4. A breakdown shift opens with its sentence, cause split and evidence; its source link opens
     the line in the Line Designer.
  5. Replay moves the playhead and names the bottleneck at that moment.
  6. The light theme renders.
  7. Manager and admin on Line A see each other's avatars.
  8. When the admin edits, the manager sees "Asha Admin is editing this line now".
  9. After the admin saves, the manager is offered "Load their version", which loads v2, and
     the lock banner clears.
  10. When the admin leaves, the avatar goes.

  The review found and fixed: a crash when a finished run's status arrived before its results
  (the cache now waits for the refetch); a confusing share label ("6% (2%–4%)" now reads "6% in
  replication 1 · mean 3% (2%–4%)"); cause chips ran together; the cause filter and run picker
  had the wrong width.

**How to run**

1. `npm install` (adds `socket.io` and `socket.io-client`).
2. No new environment variables. Socket.IO uses the API port; Vite proxies `/socket.io`.
3. `npm run dev`, run a simulation from Simulation Runs, then open Bottleneck Intelligence.
   Runs made before this phase have no analysis; run them again.
4. Presence: open the same line in the Line Designer as two users (for example
   `manager@factoryflow.local` and `admin@factoryflow.local`).
5. `npm run check`; `docker compose up -d mongo`, then `npm run e2e`.

**Known gaps**

- Detection, shift records and the timeline use replication 0 (shares and the primary machine
  use every replication). Any replication can be regenerated from the run's seed.
- Shift sources are the machine or the product. Batches (module 10), QC inspections (module 15)
  and work orders (module 16) join the polymorphic reference when they exist (TODOs in
  `services/analysis.js` and the shift drawer).
- Presence, locks and socket rooms live in one API process; scaling out needs a Socket.IO
  adapter and a shared presence store.
- `sim:tick` sends replication 0's states once computed, not paced in simulated time; the 3D
  twin (Phase 7) will play them back.
- The layout lock warns a second editor; it does not block them.
- The browser checks ran on a temporary local database because this computer has no
  `apps/server/.env` or Docker yet, so `npm run e2e` has not been run for this phase.

## Phase 7 — 3D Digital Twin (02) and the Command Center

**Built**

- Shared: `compactSamples` and `dominantState` (one frame format for the live `sim:tick` and
  stored playback: per machine and minute the dominant state, average queue and units passed;
  queues rounded the same way in both), `simulatedOee(run)` (at the constraint: availability =
  1 − breakdown and changeover share; performance = line output ÷ (constraint speed × observed
  minutes × availability); quality = good ÷ (good + scrapped)) and `runRejectRate(run)`.
- Server: `GET /analysis/runs/:id/playback` (plant-scoped, in OpenAPI): replication 0's frames
  for every machine in flow order, `bucketSec`, `shiftSec`, and the incidents in time order. The
  worker's `sim:tick` now carries the units passed too.
- Client:
  - 3D twin (`features/twin`, React Three Fiber + drei + three 0.170, loaded lazily so other pages
    do not download Three.js): the line built from its saved layout (machines, buffers, conveyors
    from the designer's nodes and edges); machines coloured by state with the cause tokens (waiting
    machines muted and see-through); queued units as one instanced mesh stacked in front of each
    machine (up to 12 shown); the bottleneck with an orange ring that breathes only while playing
    and not under reduced motion; click a machine for its inspector; orbit, pan and zoom.
    Colours come from the CSS tokens and follow the theme switch. Without WebGL the view says so,
    and the machine list below the scene (also the keyboard and screen-reader way in) still shows
    every state and queue.
  - One playback clock per page drives the twin, the timeline and the KPI tiles: play, pause,
    back to start, a time slider and 60×/300×/1200× speed. When a run of the watched line
    computes its first replication (`sim:tick`), the view switches to it and plays live with the
    LIVE indicator; progress of a run on the line is shown while it runs.
  - Command Center (`/`, SYNOPSIS 11.3): status bar (line, run, simulated time, live state); KPI
    tiles for throughput (± half-width), simulated OEE (A × P × Q), the current bottleneck (the
    primary one when not playing; glows while playing) and reject rate; the twin as the largest
    tile with a full-screen link and the inspector; an insight card (the disruption that held the
    bottleneck longest, a stand-in for the AI card of module 09); a live event feed of the last
    simulated hour (incidents with rework sends grouped, and bottleneck shifts); the
    cause-coloured bottleneck timeline (click a block to jump there).
  - 3D Factory (`/factory-3d?line=&run=`): the twin full height with floating playback controls,
    line and run pickers, and the machine inspector.
  - Loading, empty (no lines; a line without a finished run is shown idle) and error states; the
    page heading stays in every state.
- Tests: shared 33, server 159 (playback frames, totals and incidents, same shape as the live
  tick, plant scoping), client 129 (twin helpers, Command Center KPIs including the OEE formula,
  seeking moves bottleneck, machine states and feed, the inspector, live play from ticks,
  empty and idle states, the 3D Factory controls). Three flaky older tests were fixed (they read
  the page before it finished loading). E2E unchanged.
- Browser checks (throwaway Playwright script, 1440 px, seeded data, WebGL through SwiftShader,
  a screenshot per step, deleted afterwards). All pass:
  1. Before any run the Command Center shows Line A idle in 3D.
  2. A run started from Simulation Runs in another tab plays live in the Command Center (LIVE
     badge; about 36–59 fps in the software renderer).
  3. After it finishes: throughput 2,159 units/h ± 65, OEE 88.1% (A 98% × P 92% × Q 98%), reject
     rate 0.8%, bottleneck M05 Packer; insight and timeline shown.
  4. Seeking into the M02 breakdown (06:17:25): the bottleneck tile shows M02, the twin shows M02
     in breakdown with the others blocked or starved, and the feed lists the breakdown and the
     shift.
  5. Clicking M02 in the 3D scene opens its inspector (state, queue, utilisation, output,
     rejects, time in each state, bottleneck share).
  6. 3D Factory replays the run.
  7. The light theme renders the scene with the light tokens.
  8. The operator role sees the Command Center.

  The review found and fixed: waiting machines and the buffer were nearly black on the dark
  theme; the bottleneck ring was too faint; "92% of the shift at M05" under a different current
  bottleneck now reads "Primary M05: 92% of the shift"; 3D labels showed through the inspector.

**How to run**

1. `npm install` (adds `three`, `@react-three/fiber`, `@react-three/drei`).
2. `npm run dev`, run a simulation, then open the Command Center (`/`) or 3D Factory. Start a run
   while the Command Center is open to watch it arrive live.
3. `npm run check`; `docker compose up -d mongo`, then `npm run e2e`.

**Known gaps**

- OEE here is simulated at the constraint from run results; shift OEE from real production data
  is module 12.
- The insight card is derived from the bottleneck analysis; verified AI suggestions are module
  09 (TODO in `CommandCenter.jsx`).
- Frames are per simulated minute (replication 0); the twin does not animate individual units
  moving along conveyors. At most 12 queued units are drawn per machine (the list shows the
  number).
- Role home screens other than the Command Center (operator, QC, maintenance) are not built yet.
- `npm run e2e` has still not been run on this computer (no Docker or `apps/server/.env`).

## Phase 8 — Production Orders and Scheduling (10), Packaging Inventory (11)

**Built**

- Shared: `planning.js` (order statuses and schemas; `lineChangeover`, `changeoverBetween`,
  `planTimeline` (batches back to back at the line rate with changeovers, late flags, totals),
  `moveItem`, `sequenceForChangeovers` (same product together, same product type next, groups by
  earliest due date; whichever of that and due-date order has fewer late batches, then less
  changeover)); `inventory.js` (categories, units, movement types, item, receipt and
  adjustment schemas, `requirementsFor` (packaging per order, rounded up), `availableOf`,
  `isLowStock`, `suggestedReorder`). The scenario batch schema takes `batchId` and `orderCode`.
  New socket events `inventory:lowStock` and `schedule:updated`; `Batch` joins the shift
  source models.
- Server:
  - Collections: `productionOrders` (code PO-YYYY-NNNN per plant, text index on code, product
    snapshot, due date, priority, status, line, reservation with its lines, version),
    `batches` (one per scheduled order: line, sequence, start, end, changeover), `schedules`
    (per line: start and version), `inventoryItems` (stock, reserved, reorder level and
    quantity, unit cost in paise, supplier, and `usage`: which products use it and how much per
    finished unit), `stockMovements` (append-only ledger with balances after; updates refused).
  - Reserving an order's packaging is one multi-document transaction (SYNOPSIS 8.2): each item
    is reserved with a guarded update (stock and reserved stay ≥ 0, reserved ≤ stock) and a
    ledger row; any shortage aborts everything and the 409 lists every short item. Two orders
    racing for the last stock: exactly one wins (tested). Release, complete (consumes stock and
    reservation together, marks the batch done) and cancel (releases, removes the batch) are
    transactions too. Receipts and adjustments cannot take stock below what is reserved.
  - Schedules: an order is scheduled onto a line as a batch at the end; times come from the
    line rate (latest steady-state run of the line, else the slowest machine; simulated
    schedules are not used, as their throughput includes changeovers and idle time) and the
    longest machine changeovers (same product: none; same type; other type). Moves and
    re-sequencing carry the schedule version (409 with the current schedule), are audited and
    publish `schedule:updated`.
  - Simulating a schedule writes the batches (in order, with their ids) into the line's
    "Production schedule" scenario and queues a run; a changeover shift's source is then the
    Batch record (populated, with order code, product, quantity and line).
  - Routes (plant-scoped, Zod-validated, in OpenAPI; read: viewDashboards; change:
    manageOrders; simulate: runSimulations): `/orders` CRUD with `/schedule` (POST, DELETE),
    `/reserve`, `/release`, `/complete`, `/cancel`; `/schedules/:lineId` with `/move`,
    `/resequence`, `/simulate`; `/inventory` CRUD with `/reorder-list`, `/:id/receipts`,
    `/:id/adjustments`; `/stock-movements`. Order and item create, edit and delete and schedule
    changes are audited. The route-documentation test now also covers analysis, orders,
    schedules, inventory and stock movements.
  - Seed: seven packaging items with opening stock in the ledger (bottles, caps, labels and
    cartons for the juice, wrappers and boxes for the biscuits, pouches for the detergent,
    which start below their reorder level) and five draft orders (only if the plant has none).
- Client:
  - Orders and Schedule (`/orders-schedule`): Schedule tab with line picker, tiles (batches,
    changeover time, finish, late batches, line rate and where it comes from), "Cut changeovers"
    and "Simulate schedule" (opens the run), and the Gantt board: rows in run order with a drag
    handle (mouse, or space and arrow keys), bars on a time axis, hatched changeover gaps, Late
    and Packaging badges. Moving is optimistic (the same shared maths re-times the board at
    once) and rolls back on error; a 409 shows the other planner's version. Orders tab: search,
    status filter, new and edit dialogs (React Hook Form + Zod), and per-status actions
    (schedule on a line, reserve packaging, release, complete, unschedule, cancel, delete); a
    reservation shortage opens a dialog listing what is short.
  - Inventory (`/inventory`): Stock tab with fill bars (available, reserved hatched, reorder
    level tick; low items in the alert colour with a Reorder badge), search, category and
    "only items to reorder" filters, add or edit items with the products that use them, receive
    and adjust dialogs; Reorder list tab with suggested quantities and the total cost in rupees;
    Ledger tab.
  - Live: `schedule:updated` from someone else refreshes that schedule and the orders;
    `inventory:lowStock` refreshes inventory and shows an alert toast (once a minute per item).
  - Bottleneck Intelligence: a Batch source links to its line's schedule; long text in the
    shift panel wraps.
- Tests: shared 38, server 167 (orders, codes, versions, roles and scoping; ledger, append-only,
  reorder list and low-stock events; all-or-nothing reservation and the race; schedule timing,
  moves, 409s, re-sequencing, complete and cancel; schedule simulation linking shifts to
  batches; the line rate ignoring simulated schedules; seed), client 135 (client schedule maths,
  Gantt board and totals, cut changeovers, optimistic move and rollback to theirs, new order,
  shortage dialog, roles, stock bars, receive, reorder list, ledger, low-stock toast, error
  state). E2E unchanged.
- Browser checks (throwaway Playwright script, 1440 px, seeded data on a temporary local
  database, a screenshot per step, deleted afterwards). All pass:
  1. The five seeded orders are listed; a new 5,000-unit detergent order is created.
  2. Four orders scheduled on Line A appear on the Gantt board (changeover 1 h 30 min).
  3. Dragging the last batch to the top with the mouse moves it, and the order is kept after a
     reload.
  4. Cut changeovers re-sequences (already the shortest after the drag: 1 h).
  5. A keyboard move (space, arrow down, space) shows up live on an admin's open board.
  6. Reserving packaging for a juice order succeeds; the 5,000 detergent order shows "Pouch 1
     kg: need 5,000, 4,000 available" and nothing is reserved.
  7. Completing the juice order writes four consumption rows to the ledger.
  8. Stock bars for all seven items; the reorder list shows the pouches (20,000 for ₹90,000.00);
     receiving 20,000 pouches clears it.
  9. Reserving a 35,000-bottle order takes the labels below their reorder level: "Low stock:
     Label, Mango Juice" appears.
  10. Simulating the schedule: a changeover shift reads "Changeover PO-2026-0003/1 Mango Juice
      → PO-2026-0002/1 Butter Biscuits (30 min)" and its source is the batch.
  11. Schedule and inventory in the light theme.

  The review found and fixed: the line rate fell to the simulated schedule's diluted
  throughput (2,400 → 1,192 units/h), stretching every next plan; long text overflowed the
  shift panel; the batch label repeated the order code; batch sources had no link. Two checks
  first failed because the scenario was wrong, not the app: 40,000 bottles needed more labels
  than exist, so the reservation was (correctly) refused as a whole.

**How to run**

1. `npm install` (adds `@dnd-kit/sortable` and `@dnd-kit/utilities`).
2. `npm run seed` adds the packaging items and five draft orders (safe to re-run).
3. `npm run dev`, sign in as `manager@factoryflow.local` and open Orders and Schedule and
   Inventory. Schedule orders, drag batches, cut changeovers, reserve and complete; then
   simulate the schedule and open Bottleneck Intelligence.
4. `npm run check`; `docker compose up -d mongo`, then `npm run e2e`.

**Known gaps**

- One batch per order; splitting an order into several batches is not supported.
- Schedules start at the next full hour after the first order is scheduled and have no shift
  calendar (they run around the clock).
- Packaging is consumed when an order is completed, not per simulated run.
- Purchase orders are not created from the reorder list (it is a list to act on).
- `npm run e2e` was not run during this phase (no Docker yet); it ran in Phase 9: 19/19.

## Phase 9 — Quality Control and Traceability (15)

**Built**

- Shared (`qc.js`): the checks per product type, taken from the product's QC limits (liquid:
  fill volume, label offset, seal, barcode if required; solid: weight, batch code and expiry if
  asked, barcode; powder: weight, seal and print if asked, barcode); `evaluateUnit` (measurements
  inside limits, inclusive; flags must pass; a missing value fails), `decideResult` (pass;
  first fail rework; second fail scrap), `rejectRate` (rework and scrap over the latest 50
  inspections), the 5% limit with a minimum of 20 units; inspection, sync and list schemas
  (`clientId` must be a UUID). Socket events `qc:inspection` and `qc:rejectRate`.
- Server:
  - `qcInspections`: plant, `clientId` (unique per plant, so offline syncs are idempotent),
    batch, order, line, product, unit, attempt (unique per batch and unit), checks, failed
    checks, result, scrap cost, inspector, inspected-at time from the device, source (online or
    sync). Batches carry a QC summary (inspected, passed, reworked, scrapped, scrap cost) and a
    QC hold.
  - Recording decides the result on the server from the product limits and the unit's history,
    refuses units already passed or scrapped (409), and writes the inspection and the batch
    counters in one transaction; a scrapped unit's sale price is logged as its cost. Two
    stations inspecting the same unit at once: one wins (unique index). Above 5% rejects (latest
    50, at least 20 units) the batch goes on QC hold once and `qc:rejectRate` is sent to the
    plant (in-app and email notifications to the QC inspector and plant manager are module 17,
    TODO in `services/qc.js`).
  - Routes (plant-scoped, in OpenAPI under Quality; record: recordQc; read: viewDashboards;
    release: manageOrders, audited): `GET /qc/batches` (with the product checks and limits so
    the station can judge units offline, and the reject rate), `POST /qc/inspections`,
    `POST /qc/inspections/sync` (up to 200, in time order, each created, duplicate or rejected
    with the reason), `GET /qc/inspections`, `POST /qc/batches/:batchId/release-hold`,
    `GET /trace/:batchId` (order, product, line and machine path, QC summary and reject rate,
    units with every attempt, packaging consumed from the ledger, simulated shifts pointing at
    the batch).
  - Config: a blank value in `.env` now means "not set" (the copied `.env.example` with
    `SIM_WORKERS=` used to fail to start).
- Client:
  - QC Station (`/qc-station`): line and batch pickers, large inputs and Pass/Fail buttons, the
    measurement ranges shown, a live verdict (pass, rework, or scrap on a unit's second fail),
    unit ids continuing from the batch's history (U-0001, U-0002…), a re-inspect list, reject
    rate meter with the 5% limit, counts, QC hold banner (an admin can release it there),
    recent inspections, trace link, and English/Kannada labels (kept per browser).
  - Offline: a recording that cannot reach the server goes to an IndexedDB queue (memory when
    IndexedDB is missing) with its clientId; Online/Offline badge, "N waiting to sync" and Sync
    now; the queue syncs on reconnect and every 20 s; refused items are listed. Queued units
    show in the recent list, judged locally.
  - PWA (vite-plugin-pwa 2.0.0): manifest and icon; the app shell is precached; lines, QC
    batches and inspections are cached network-first; `vite preview` proxies the API like the
    dev server. Started without a network, the last signed-in user (name, role and plant only,
    no token, forgotten on sign-out) gets their pages; the real session is restored when the
    network returns.
  - Trace (`/trace/:batchId`): QR code (inline SVG, light ground in both themes) linking to the
    page, print button, QC tiles, order, machine path, units with their attempt history and
    failed checks, packaging used, simulated shifts; a plant manager releases a QC hold here.
  - Live: a new inspection refreshes QC data; a QC hold shows an alert toast; the Gantt board
    shows a QC hold badge and a Trace link per batch.
- Tests: shared 43, server 176 (pass/rework/scrap and costs, idempotency, sync order,
  duplicates and refusals, the hold and its release, the race on one unit, roles and scope,
  station batches, the trace; blank config values), client 144 (live verdict and recording,
  offline queue and sync, network failure queues, refused sync shown, hold banner and release,
  Kannada, re-inspect, unit ids following the history, live hold alert, the trace page,
  release from the trace page, starting offline with and without a remembered user, the user
  remembered without a token and forgotten on sign-out). E2E: 19/19, run on this computer for
  the first time (Docker Desktop installed, `apps/server/.env` created from the example for the
  local Docker Mongo).
- Browser checks (throwaway Playwright script, 1440 px, seeded data on the Docker Mongo, a
  screenshot per step, deleted afterwards). All pass:
  1. A unit passes; another fails (rework) and, picked from the re-inspect list, fails again
     and is scrapped.
  2. The station in Kannada.
  3. With the network cut, three inspections wait ("3 waiting to sync") and sync when it
     returns.
  4. Syncing the same three again: all duplicates, nothing new stored.
  5. 18 passes and 2 fails on a batch: QC hold; the manager's open schedule gets the alert and
     a QC hold badge; the station shows the hold banner.
  6. The trace page from the schedule's Trace link: QR code, machine path M01→M05, a unit's
     rework; the manager releases the hold.
  7. The QR code is a full SVG for the trace URL.
  8. The production build (service worker) with the network off: the QC Station loads, with
     the batch list and recent inspections from the cache, and continues at U-0006.
  9. Station and trace in the light theme.

  The review found and fixed: a successful recording was reported as refused (the server's
  status overwrote the station's); the unit id suggestion was fixed when the form opened, before
  the history loaded (online on a slow connection, and always offline); starting offline sent
  the user to sign in; the unit field's label included its hint; the verdict lacked a space; the
  trace table's unit column was empty and its breadcrumb said "Not found"; the batch picker cut
  off "QC hold"; plant managers (who cannot open the station) had nowhere to release a hold.

**How to run**

1. `npm install` (adds `qrcode` and `vite-plugin-pwa`).
2. `docker compose up -d mongo`; `apps/server/.env` from `.env.example` (for Docker:
   `MONGODB_URI=mongodb://localhost:27017/factoryflow?replicaSet=rs0&directConnection=true`).
3. `npm run seed`, `npm run dev`. Schedule an order (Orders and Schedule), then sign in as
   `qc@factoryflow.local` and open QC Station. Open a batch's Trace from the schedule.
4. Offline app: `npm run build -w @factoryflow/client`, then
   `npm run preview -w @factoryflow/client` (port 4173, API proxied to 4000); open the QC
   Station once online, then go offline and reload.
5. `npm run check`; `npm run e2e`.

**Known gaps**

- QC hold alerts are a toast to everyone in the plant; per-user notifications and email are
  module 17. A hold does not pause the simulated or scheduled line.
- Offline, only the QC station's data is cached; other pages show their error states. A unit
  inspected on two offline stations at once is refused for the second when it syncs (listed).
- The QR code page needs sign-in (it is not a public trace page).
- Reject rates from QC are not yet fed into scenarios as reject rates (a later phase could offer
  "use measured reject rate").
- `npm audit`: a moderate advisory in `glob`, used only by build and test tooling (Jest,
  workbox-build); nothing of it ships in the app.
- One e2e run failed to start its API right after the full test suite (once; the next three
  runs passed), probably memory pressure with Docker Desktop running.

## Phase 10 — Maintenance Management (16) and Real-Time Alerts and Notifications (17)

**Built**

- Shared (`maintenance.js`): machine statuses; work order kinds (breakdown, preventive,
  corrective), priorities and statuses (open, assigned, in progress, done, cancelled) with the
  allowed moves and `moveProblem` (Assigned needs a technician, Done needs a resolution);
  preventive interval = 0.8 × MTBF of running time ÷ operating hours a day from the plant shifts
  (16 h if none), at least 1 day (`pmIntervalDays`, `nextPmDue`); work order, breakdown and
  notification schemas; `ALERT_RULES` (who is told about what, how severe, and whether it is
  emailed). Socket events `workorder:assigned`, `workorder:updated`, `machine:status`,
  `notification:new`.
- Server:
  - Machines carry a `state` (running, down, maintenance; since, reason, work order, last
    service). `workOrders` (WO-YYYY-NNNN per plant, history of every move, version for 409 on
    stale moves, downtime for breakdowns). `notifications` per user, deleted after 30 days (TTL
    index), with a dedupe key so a repeated alert is not stored twice.
  - A breakdown opens a work order by itself: reporting a machine down (any signed-in user who
    can see dashboards, `POST /maintenance/machines/:id/breakdown`) sets its state, and a
    MongoDB change stream on machines opens one breakdown work order for it (a unique index
    makes it exactly one, even with two API instances); a sweep at start-up catches machines
    that went down while the watcher was off.
  - Moving a work order (one transaction): In progress puts the machine in maintenance; Done or
    Cancelled on a breakdown sets it running again and records the downtime; a finished
    preventive service sets the machine's last service time.
  - Preventive plan: a daily Agenda job (`maintenance.preventive`, also run at start-up) opens a
    preventive work order for each machine whose service is due within a day, never two open
    for the same machine. "Plan due services" runs it on demand.
  - Notifications (`services/notify.js`): breakdown → technicians and plant managers
    (critical, emailed); assigned → the technician; done → plant managers; preventive due →
    technicians; QC hold → QC inspectors and plant managers (critical, emailed; replaces the
    Phase 9 TODO); low stock → plant managers (once a day per item). Each is sent live to the
    user's socket room with the new unread counts.
  - Routes (plant-scoped, audited, in OpenAPI under Maintenance and Notifications):
    `GET/POST /work-orders`, `GET/PATCH /work-orders/:id`, `POST /work-orders/:id/move`,
    `GET /maintenance/machines`, `POST /maintenance/machines/:id/breakdown`,
    `GET /maintenance/technicians`, `GET /maintenance/preventive`,
    `POST /maintenance/preventive/plan`; `GET /notifications`, `GET /notifications/unread-count`,
    `POST /notifications/:id/read`, `POST /notifications/read-all` (own notifications only).
- Client:
  - Maintenance (`/maintenance`): a kanban board (dnd-kit, mouse and keyboard) with optimistic
    moves that go back if the server refuses, and the other user's version loaded on a 409;
    moving to Assigned asks for the technician, Done asks what was done. Card drawer with the
    history and "Move to …" buttons, new work order dialog, technician load. Machines tab with
    the status of each machine and Report breakdown. Preventive plan tab (interval, last
    service, next due, Overdue badge, open work order).
  - Operators report a breakdown from the machine inspector on the Command Center and the
    3D Factory.
  - Notification bell in the top bar (unread count, orange when something critical is unread,
    latest items, mark all read) and a notification centre (`/notifications`, unread filter,
    open, mark read). Warning and critical notifications also pop up as toasts; the plant-wide
    QC hold and low-stock toasts of earlier phases are replaced by these per-user ones.
- Tests: shared 46 (moves and their rules, preventive intervals, schemas), server 183
  (a reported breakdown opens one work order through the change stream and alerts; the start-up
  sweep; assign, start, finish with the machine state and downtime; board list, manual work
  orders, roles and plant scope; preventive planning without duplicates; notification list,
  unread counts, read and read-all, own only; low-stock and QC-hold alerts), client 152 (bell
  and centre, a live notification, board columns and technician load, assign asks for the
  technician, done needs a resolution, live board refresh, machine status and reporting a
  breakdown, preventive plan, operators kept out). E2E: 19/19. Optimistic rollback and the 409
  reload on the board have no automated test yet.
- Browser checks (throwaway Playwright script, 1440 px, seeded data on the Docker Mongo, a
  screenshot per step, deleted afterwards). All pass:
  1. An operator reports M02 down from the Command Center.
  2. A breakdown work order opens by itself; the technician gets a live critical alert and the
     bell count.
  3. The manager drags the card to Assigned, picks the technician; the technician is told.
  4. Starting the work puts M02 in maintenance.
  5. Done with a resolution: M02 running again, downtime recorded, the manager is told.
  6. Preventive plan: one open service per due machine; planning again opens none.
  7. The notification centre lists the manager's notifications; mark all read clears the bell.
  8. The breakdown alert is emailed (console transport in dev) to the technician and manager.
  9. The board in the light theme.

  The review found and fixed: the technician's name ran into their work count; the toast for
  "nothing to plan" said "Nothing due yet" next to overdue machines that already had work orders.

**How to run**

1. `docker compose up -d mongo`, `npm run seed`, `npm run dev`.
2. Sign in as `operator@factoryflow.local`, pick a machine on the Command Center, Report
   breakdown. Then as `maintenance@factoryflow.local` or `manager@factoryflow.local` open
   Maintenance and the bell.
3. `npm run check`; `npm run e2e`.

**Known gaps**

- Machines go down only when someone reports it; the simulation does not set machine states,
  and a breakdown does not stop the scheduled line.
- On a freshly seeded plant every machine is already due for its first service (the seed has
  no service history), so the start-up job opens one preventive work order per machine.
- Spare parts and maintenance costs are not tracked on work orders.
- Notifications have no per-user settings (mute, email on/off); email goes to every user of
  the role in the plant.

## Phase 11 — Analytics and OEE (12), Reports and Audit Trail (18)

**Built**

- Shared (`production.js`): OEE = availability × performance × quality from summed shift figures
  (`oeeFromSums`, `shiftOee`); the ideal rate is the slowest machine's rated speed; downtime
  reasons (breakdown, changeover, minor stops, waiting for material) with their cause colours;
  reject reasons are the QC checks; plant-local shift windows (`shiftWindow`, night shift over
  midnight, `lastFinishedShift`); schemas for shift logs, the OEE query, reports and the audit
  query; socket event `production:logged`.
- Server:
  - `productionLogs`: one per line, day and shift (unique), with planned time from the plant
    shift, downtime entries, units made and good, rejects by check; run time, ideal count and the
    OEE parts are derived on save. `GET /production-logs/draft` prefills a shift: breakdown
    downtime from work orders overlapping it, rejects from QC inspections, the product of the batch
    that ran. Create (admin, plant manager, operator; 409 if logged) and correct (version, 409 if
    stale), both audited with the diff.
  - `GET /analytics/oee`: one aggregation with `$facet` (totals, by shift, by line via `$lookup`,
    by day with the rolling 7-day OEE via `$setWindowFields`, downtime by reason, reject Pareto
    with running share, OEE classes via `$bucket`, the five lowest shifts), plus the previous
    period and the 85% target.
  - Reports: OEE and quality or maintenance, as PDF (PDFKit) or Excel (ExcelJS), stored in GridFS
    with a `reports` document; list, create and download. The Agenda job `reports.weekly`
    (Mondays 02:30 UTC, 08:00 IST) emails last week's OEE report, PDF and Excel attached, to each
    plant's active managers; managers and admins can send it now.
  - Audit log API: `GET /audit` (newest first, cursor pagination, filters by action, record type,
    person and days, `$text` search) and `GET /audit/facets`; admins see every plant, plant
    managers their own.
  - Seed: a month of shift history on Line A (90 shifts, about 83% OEE, product changeovers, a
    long filler breakdown), deterministic.
- Client:
  - OEE Analytics: A × P × Q rings with the change vs the previous period, daily and rolling
    7-day trend with the target, downtime by reason, reject Pareto (bars plus a table with the
    running share; no second axis), OEE by shift and line, shifts by OEE class, lowest shifts, the
    shift log; 7/30/90 days and line filters kept in the URL; export to PDF or Excel; live refresh
    when a shift is logged. Charts with Recharts, colours from the design tokens.
  - Log shift output dialog: line, day and shift (defaults to the last finished shift), prefilled
    from the draft, live OEE preview, a warning when units exceed the rated speed; correcting a
    logged shift.
  - Reports page (`/reports`): the list, new report, download, "Email weekly report now".
  - Admin and Audit, Audit log tab: search, filters, load more, and a drawer with the
    before/after diff of each change.
- Tests: shared 55, server 198 (draft from work orders and QC, logging, 409s, validation,
  roles and scope, the aggregation figures including the rolling window, Pareto, buckets, PDF
  and Excel files, the weekly email, audit paging, filters and text search, the seeded history),
  client 166 (dashboard, filters in the URL, logging and correcting a shift, validation, export,
  live refresh, reports, weekly send, audit search, filters, load more and the diff).
- Browser checks (throwaway Playwright script, 1440 px, seeded data on the Docker Mongo, a
  screenshot per step, deleted afterwards). All 9 pass: the dashboard over the seeded month;
  period and line filters; an operator logs a shift and the manager's dashboard updates live;
  correcting it; PDF and Excel export; reports, a maintenance PDF and the weekly email with both
  files attached; the audit log finds the correction and shows the diff; roles (operators have no
  audit log, QC reads OEE without logging); light theme.

  The review found and fixed: two quick filter changes undid each other in the URL; the shift
  dialog's line, day and shift fields had no working labels; "All lines" and "Not set" sent empty
  ids that failed validation; units above the rated speed were silently capped at 100%.

**How to run**

1. `npm install` (adds `recharts`, `pdfkit`, `exceljs`).
2. Reset the dev database and `npm run seed` for the month of history; `npm run dev`.
3. Open OEE Analytics, Reports, and Admin and Audit → Audit log.
4. `npm run check`; `npm run e2e`.

**Known gaps**

- ~~The shift log on OEE Analytics lists every shift of the period~~ (done in the follow-up below).
- Shift output is entered by hand (prefilled from work orders and QC); it is not counted from the
  line. The seed has one line, so the by-line view shows one row.
- Reports are generated in the request (fast for a year of shifts); no audit export to Excel yet.
- `npm audit`: ExcelJS depends on an old `uuid` with a moderate advisory for functions ExcelJS
  does not use.
- Flaky tests seen once each under full-suite load: the Phase 9 QC race test (two requests that
  did not overlap) and the Phase 8 low-stock toast test; both pass on rerun.

**Follow-up (after v0.11)**

- The shift log on OEE Analytics shows the latest 10 shifts, newest first, with a
  "Show all N shifts" / "Show latest 10" toggle; it resets when the period or line changes.
  Tests: the 10-row cap, expanding and collapsing, no button for a short log.
- Flaky client tests fixed: the first tests in `phase11.test.jsx` and `phase7.test.jsx` load the
  lazy page chunk (and Recharts) and timed out under full-suite load (the Phase 11 test waited up
  to 10 s inside a 5 s test). Both now allow 10 s for the first render and 20 s per test.
  `npm run check` passed twice in a row afterwards (client 168, server 198, shared 55, engine 30).
- Browser check (throwaway script, 1440 px, seeded dev data): latest 10 over the seeded month,
  Show all (87) and back, the 7-day filter (18 shifts, still 10 shown), light theme. All pass.

## Phase 12 — AI Assistant and Verified Suggestions (09)

**Built**

- Shared (`ai.js`): the fix model. A fix is up to three machine changes, and each field is tied to
  the causes it can address: speed → normal processing, MTBF/MTTR → breakdown, reject rate →
  rework, changeover minutes → changeover, buffer in front → any cause. `resolveFix` accepts
  only changes that match the cause, improve the value and stay realistic (speed +50%, MTBF ×3,
  MTTR −75%, buffer ×10). `applyFix` (pure) and the API and response schemas. New error code
  `AI_UNAVAILABLE` (502), socket event `ai:suggestion`, and on runs `purpose`
  (`scenario` or `verification`) and `suggestionId`.
- Server:
  - One AI adapter (`services/ai/adapters.js`). Gemini (`streamGenerateContent` over SSE, JSON
    mode for fixes) is used when `GEMINI_API_KEY` is set. Otherwise a deterministic offline
    assistant answers from the run summary (used in tests, e2e and dev without a key).
    `AI_PROVIDER`, `GEMINI_MODEL`, `AI_TIMEOUT` and the per-user `AI_RATE_LIMIT_*` are
    validated at start-up. `/health` reports the provider.
  - Grounding (`services/ai/context.js`): KPIs with 95% intervals, every machine's parameters,
    utilisation and bottleneck share, and the 12 longest cause-attributed shifts. The prompt
    forbids promising gains.
  - `GET/POST/DELETE /ai/chat`: one conversation per user and run (`aiConversations`, last 40
    messages). POST streams server-sent events (meta, delta, done, error); the exchange is saved
    only when the answer completes.
  - `/ai/suggestions` (`aiSuggestions`): propose (runSimulations; invalid AI fixes are dropped
    with reasons), verify (queues a verification run with the base run's seed, replications and
    shift), apply (approveChanges; creates a child scenario with exactly the verified config,
    audited as `scenario.create` and `aiSuggestion.apply` in one transaction). When the
    verification run ends, a run-settled hook compares paired replications (common random
    numbers). The fix is **verified** when the 95% interval of the throughput gain is above zero
    and the gain is at least 0.5%; otherwise it is **rejected** and kept with its measured
    numbers. A failed or cancelled re-simulation can be verified again.
  - Verification runs are left out of the default run list and `/analysis/latest`
    (`?purpose=verification` lists them). All routes are in the OpenAPI spec.
- Client:
  - AI Analysis (`/ai-analysis?run=`): run picker and summary. A suggestions panel with
    "Suggest fixes" (for the biggest disruption or a chosen shift), grouped Verified / Waiting
    for verification / Rejected. A gain and its interval show only after re-simulation; before
    that the card says the gain is unknown. "Verify by re-simulation", live status, "Apply as
    new scenario". The chat beside the run streams answers into the conversation, with
    suggested questions and Clear. Refreshed live by `ai:suggestion`.
  - Command Center insight card: the best verified fix of the run with its gain, and a link to
    AI Analysis (replaces the module 09 TODO).
- Tests: shared 57, server 206 (chat streaming, grounding, persistence, errors mid-stream,
  scope and roles, dropped fixes, a real gain verified and a no-effect fix rejected with the
  same seeds, verification runs hidden from lists, apply with audit, paired-gain maths, the
  Gemini request and SSE parsing, config), client 173 (verified/waiting/rejected, suggest,
  verify, apply, roles, streamed chat, provider error, no runs).
- Browser checks (throwaway Playwright script, 1440 px, seeded data, a screenshot per step,
  deleted afterwards). All 8 pass: page with run, suggestions and chat; streamed grounded
  answers; suggest; verify each fix to verified or rejected with its interval; apply creates a
  scenario; the Command Center shows the verified fix; QC inspectors read only; light theme.
  The review found a buffer fix "verified" at +1 units/h (+0.0%), a real but negligible gain.
  Verification now also requires the gain to be at least 0.5%.

**How to run**

1. Optional: set `GEMINI_API_KEY` in `apps/server/.env` (see `.env.example`). Without it the
   offline assistant answers.
2. `npm run dev`, run a scenario in Simulation Runs, then open AI Analysis.
3. `npm run check`; `npm run e2e`.

**Known gaps**

- Gemini is not exercised against the live API in tests (the request and stream format are
  tested with a faked fetch). Claude, OpenAI and Ollama adapters are not written; the adapter
  interface (`chat`, `proposeFixes`) is where they plug in.
- A fix only changes machine parameters and buffers; batch order and rework routes are not
  part of a fix.
- Chat answers are plain text (no charts or links in answers).

## Phase 13 — MVP loose ends

**Built**

- Command palette record search: `GET /search?q=` (2–60 characters, matched literally) finds
  machines, batches, orders, products, scenarios and work orders in the caller's plant scope.
  It returns at most five of each, and each type only for roles that can open its page. Ctrl+K
  shows them under "Records" (debounced, the top record highlighted so Enter opens it).
- Delete guards (409 with counts in `details`): a machine with open work orders; a product used
  by production orders; a plant that still has orders, inventory items or work orders.
- Shift records link to real records (module 06 sourceRef): a breakdown shift links to the
  latest breakdown work order of that machine, and a rework shift to the latest failed QC
  inspection on the line. Otherwise it links to the machine as before. The shift drawer opens
  the work order (Maintenance) or traces the batch.
- Removed stale TODOs and the unused page placeholder (every page is built).
- Made the Phase 9 "two stations on the same unit" test deterministic. A failing result that
  landed first made the passing one a legitimate rework re-inspection; both stations now send
  a pass.
- Tests: server 211 (search scope, roles and literal matching, the three delete guards, record
  links), client 174 (palette search, Enter opens the top record).
- Browser checks (throwaway script, 1440 px, seeded data). All 3 pass: Ctrl+K finds orders,
  the product and a machine, and Enter opens the top record; deleting a product in use is
  refused with the reason; a breakdown shift opens its work order in Maintenance. The review
  found and fixed: when records arrived, the palette kept a loose page match highlighted, so
  Enter opened the wrong page.

**Known gaps**

- A simulated breakdown links to the machine's latest real breakdown work order, not to one
  created by the simulation (simulations do not create work orders).

## Phase 14 — Evaluation against injected ground truth (SYNOPSIS 14)

**Built**

- Engine: forced breakdowns (`config.forcedBreakdowns: [{ stationId, atMin, repairMin }]`).
  They stop a machine at a set time for a set repair, independent of its random failures:
  overlapping stops merge, and the random failure chain continues. Runs without the field are
  unchanged.
- Evaluation harness (`packages/sim-engine/src/evaluation.js`, pure). A balanced five-machine
  line gets one injected disruption per scenario: control, M03 slowed 30%, M02 forced
  breakdown at 2 h for 30 min, M04 rejects with rework to M03, a 45-minute changeover on M05.
  Three methods are scored over N seeds: the utilisation method, the Active Period Method and
  ours (APM plus causes). Outputs are detection accuracy per scenario, cause precision and
  recall per cause against a dominant-state baseline, and a rework sensitivity sweep.
  `npm run eval` writes `docs/results/evaluation.md` and `evaluation.json` (50 seeds, about
  35 s). A 4-seed version runs in `npm run check`.
- Results (50 seeds): detection ours/APM 100%, utilisation method 62.5% (38% on the
  breakdown, 12% on the changeover); attribution ours 100%, baseline 60%. Rework is attributed
  only from a 60% reject rate (it must take most of the bottleneck's active time); this is
  listed as a limit.
- Fixed from what the evaluation found: a short breakdown or changeover inside a long
  bottleneck hold was outvoted by processing time, so the timeline labelled it "process"
  (interval labels were right for only 55% of breakdowns and 80% of changeovers). Detection now
  splits a hold's timeline intervals at breakdowns and changeovers of at least a minute; shift
  records and shares are unchanged (they are per hold). Labels are now 100% right.
- Tests: engine 33 (forced breakdowns, the split timeline, the evaluation thresholds).
- Browser check (throwaway script, 1440 px, seeded data). Both pass: a seeded run's timeline
  has its own breakdown intervals; Bottleneck Intelligence shows them in the breakdown colour.

**How to run**

`npm run eval` (set `EVAL_SEEDS` for more or fewer seeds), then read
`docs/results/evaluation.md`.

**Known gaps**

- One line shape and one disruption per scenario.
- The AI, prediction, optimisation, load and usability rows of section 14 are not measured.

## Phase 15 — Deployment and monitoring

**Built**

- One production image (`Dockerfile`, multi-stage, Node 20 Alpine, about 480 MB). It builds the
  web client, then runs the API with production dependencies only, as the `node` user, with a
  health check on `/api/v1/health`. The API serves the built client on the same origin
  (`lib/client-app.js`), so the refresh cookie stays first-party and Socket.IO needs no
  cross-site setup.
  - Client routes get `index.html` with a strict Content-Security-Policy: scripts from the
    origin plus the inline theme script by its SHA-256, no `unsafe-eval`, `frame-ancestors
'none'`.
  - Hashed assets are cached for a year; `index.html`, the service worker and the manifest
    are never cached.
  - `CLIENT_DIST_DIR` overrides the folder; without a build the API runs alone.
- Render blueprint (`render.yaml`): one Docker web service with a health check,
  `TRUST_PROXY=1`, a generated JWT secret, and prompts for Atlas, SMTP, Gemini and Sentry
  values. The README has a "Deploy" section (Render and any Docker host; seeding Atlas once).
- Sentry error tracking, off unless configured. Server: `SENTRY_DSN` reports 5xx errors with
  the request ID, never headers, bodies or cookies. Browser: `VITE_SENTRY_DSN` at build time;
  the SDK loads as its own chunk only then, and route errors are reported.
- Tests: server 215 (client routes and `/index.html` with the CSP hash, asset and service
  worker caching, API errors untouched, API-only without a build, Sentry config).
- Smoke test of the real image (throwaway script, 1440 px, `NODE_ENV=production` container on
  the Docker Mongo). All 5 pass:
  - sign-in sets an httpOnly, Secure, SameSite=Strict cookie;
  - 13 main pages load with no CSP violation or console error;
  - Socket.IO works and a reload keeps the session;
  - the AI answer streams through the container;
  - the service worker registers.

**How to run**

See README "Deploy": `docker build -t factoryflow .` then run with a production env file, or
deploy `render.yaml` on Render with MongoDB Atlas.

**Known gaps**

- Not deployed to a live Render account from here (needs your Render, Atlas and SMTP accounts).
- Production needs a real SMTP server (invites and password resets go by email).

## Phase 16 — Bottleneck Prediction (07) and toolchain fixes

**Built**

- Prediction model (module 07, SYNOPSIS 9.3), one per line:
  - A TensorFlow.js network (pure-JS CPU backend, no native build: same on Windows, Ubuntu and
    Alpine) with two heads, the bottleneck machine 10 minutes ahead and its cause.
  - Input: the last 10 minutes of every machine (dominant state, queue, output against rated
    speed), plus the current bottleneck and how long it has held. The same feature builder
    reads stored runs and the live tick format.
  - Trained in a worker thread on the line's finished runs (newest 40 with the same machines,
    25% held out) and stored as JSON in the GridFS bucket `models`. `predictionModels` keeps
    the stations, sizes and hold-out metrics; the last 3 models are kept.
- `POST /predictions/models` trains now (runSimulations; 409 under 3 runs or while training).
  The Agenda job `prediction.retrain` (01:00 UTC) retrains lines with new runs.
  `GET /predictions/models` returns the model and the runs available. `GET /predictions/runs/:id`
  returns per-minute predictions and early warnings, stored in `predictions` per run and model.
- Early warnings: a machine other than the current bottleneck predicted at 50% or more, once
  per machine while the same bottleneck holds (10-minute cooldown). Each warning is checked
  against what happened (did that machine take over within the horizon plus 5 minutes, and
  how many minutes ahead). When a run finishes on a line with a model, it is predicted, and
  `prediction:alert` goes to the plant (toast). `prediction:model` refreshes views.
- Bottleneck Intelligence, Prediction panel:
  - the model, with accuracy and cause accuracy against the no-prediction baseline, shifts
    warned and mean lead;
  - Train or Retrain;
  - the run's early warnings with outcome.
- Measured on the seeded line (14 training runs, 4 held out):
  - next bottleneck right 88.7% vs 89.6% for "the current bottleneck stays"; cause 86.1% vs
    87.6%;
  - warnings: 5, 40% came true, mean lead 5.4 min; 2 of 22 shifts were warned in advance.
  - Adding the current bottleneck and hold time as features raised warning precision from
    31% to 40–50% and the lead from 3.4 to about 5 minutes. One warning per episode removed
    repeated warnings for the same takeover; it also cut how many shifts get warned.
- Toolchain fixes (the e2e failures in Phase 15):
  - Node is now pinned to 22 LTS (`.nvmrc`, `engines`, both Dockerfiles, README,
    CLAUDE.md/AGENTS.md). Vitest 5 needs Node 22 or newer, so the client tests could not run
    on the pinned 20.
  - The Vite dev proxy crashed whenever a browser tab dropped its Socket.IO connection
    mid-write (uncaught `write ECONNABORTED`, on any Node version). `vite.config.js` now
    handles errors on both sides of proxied WebSockets. The last e2e run logged 88 such aborts
    and the dev server stayed up.
  - Node 24 on Windows separately has a native libuv crash (0xC0000409) in the same path that
    project code cannot catch: use Node 22.
  - The first OEE Analytics test gets 20 s for its first render (it timed out under full-suite
    load on Node 22).
- Tests:
  - server 220: features and labels, warnings per episode and their outcome, training on real
    runs with GridFS storage, run predictions, automatic prediction on finish, scope, roles,
    too few runs;
  - client 176: panel metrics against the baseline, warnings table, train and retrain, roles.
- Browser check (throwaway script, 1440 px, seeded data, Node 22). All 3 pass: train from the
  page (12 runs of history queued first); the run's warnings with outcomes; a new run is
  predicted when it finishes and the early-warning toast appears.

**How to run**

Use Node 22 (`nvm use`). Run a line several times, then Bottleneck Intelligence → Train model.

**Known gaps**

- With little history the model does not beat "the bottleneck stays" on exact next-machine
  accuracy; its value is the early warnings, which are still sparse. More runs per line (only
  replication 1 is stored per run) should help.
- Predictions are made once a run finishes, so warnings run in simulated time; there is no
  live plant data feed.

## UX pass (before phase 17)

Goal: make each page's purpose obvious and cut clutter, without changing behaviour.
Parts: 1 sidebar names and groups · 2 one-line purpose under each page title · 3 shorter
text (card subtitles to info tooltips, duplicate tables hidden) · 4 headline numbers first, the
rest in tabs · 5 "Getting started" checklist · 6 calmer layout. Part 1 was done on its own,
parts 2 to 6 together. Not committed yet.

### Part 1: sidebar with page names in task groups

**What was built**

- From 1440 px wide the sidebar shows page names under group headings: Monitor, Build,
  Simulate, Operations, Insights, Admin (`group` on each page in `app/pages.js`, `navFor`).
  Below 1440 px it stays the icon rail with name tooltips, as before, so pages keep their room.
- Fixed an old bug: the Radix tooltip trigger turned the NavLink `className` function into its
  source text, so the current page was never properly highlighted. The active state now comes
  from `useMatch`.
- OEE card: Availability/Performance/Quality wrap under the ring when the card is narrow.
- No pages, routes or links removed; 3D Factory stays in the sidebar (Monitor).

**Known gaps**

- Between 1280 and 1439 px names show only as tooltips (the wide sidebar would squeeze
  Maintenance, AI Analysis, Simulation Runs and Admin users at that width).
- `App.test.jsx` "design system page renders at /dev/ui" is flaky under load (lazy page,
  1 s find timeout); seen 2 failures in about 9 runs. It existed before this work.

### Parts 2 to 6

- **Purpose line.** Every sidebar page says in one sentence what it is for, under its title
  (`purpose` in `app/pages.js`, shown by `layout/PageTitle.jsx`). It replaces Bottleneck
  Intelligence's old subtitle; the OEE date range sits after it.
- **Shorter text.** Panels and OEE charts take `info`: the explanation sits behind an ⓘ button
  (`components/ui/InfoTip.jsx`; tooltip on hover and keyboard focus, read out as the button's
  description). 26 explanatory subtitles moved; data subtitles (run and seed, shift totals,
  SKU, model version, "Latest 500 units") stay visible. The Reports weekly-email paragraph is an
  ⓘ too. The OEE reject Pareto table (same numbers as its chart) is behind "Show as table".
- **Headline first.** OEE Analytics keeps the OEE ring and trend on top; downtime and rejects,
  the shift tables and the shift log are in tabs (Losses, Shifts, Shift log; `?view=`).
  Command Center is unchanged: its timeline drives the 3D twin's replay, so it stays in view.
- **Getting started.** Command Center shows three steps (line, scenario, first run), ticked off
  from real data, until a run has finished; only for roles that can run simulations
  (`features/onboarding/GettingStarted.jsx`). Hidden while loading or on error.
- **Calmer layout.** Targeted fixes only: Recent runs' Queued column may wrap so the table fits
  beside the run console at 1536 px.

**Checks** (all parts): `npm run check` (client 183 tests), `npm run e2e` (19 pass), browser
check at 1536, 1440 and 1280 px against the seeded dev data.

**How to run**: `npm run dev` and open any page. A plant with no finished run sees Getting
started on Command Center.

**Known gaps (parts 2 to 6)**

- Chart legends were kept: they explain the colours.
- On OEE Analytics the header controls wrap under the title below 1440 px.
- Below 1536 px two tables scroll sideways inside their panel: Recent runs (Simulation Runs,
  about 64 px at 1440) and Shift history (Bottleneck Intelligence, about 49 px). Both already
  did at 1280 px before this work; at 1536 px they fit.

### OEE Analytics polish

- The Availability, Performance and Quality rings each have their own token colour
  (changeover blue, text, rework purple), the same as their legend dots.
- The OEE trend's axis fits the data: 10 points below the lowest value, 5 above the highest,
  in 5-point steps (`trendDomain`). The 85% target line stays.
- The OEE card and the trend card have the same height and no empty band.
- Downtime by reason: every bar has a cause colour. Breakdown is red, changeover blue, minor
  stops a lighter red and waiting for material a lighter blue (no new tokens).
- PDF and Excel are one Export menu (also reachable by keyboard).

**Checks**: `npm run check` (client 185 tests), `npm run e2e` (19 pass), browser check at
1536, 1440 and 1280 px: both exports download.

**Next**: phase 17.

## Phase 17 — Cost-Aware Optimiser (08) and the Gemini model fix

**Built**

- Engine (`packages/sim-engine/src/optimiser.js`, pure): a seeded genetic algorithm over each
  chosen machine's speed (up to a maximum speed-up, in 0.5 unit/min steps) and the buffer in
  front of it.
  - Selection, breeding and mutation: elitism, tournament selection, uniform crossover,
    Gaussian mutation.
  - Every candidate is simulated on the same seeds (common random numbers), and repeated
    candidates come from a cache.
  - Profit per hour = good units/h × unit price − scrapped units/h × scrap cost − extra
    speed × speed cost − buffer places × buffer cost (paise).
  - The current line is always in the first generation, so the best is never worse than it.
  - The best is re-checked against the current line on 10 fresh paired seeds; `proven` when
    the 95% interval of the profit gain is above zero.
- Shared (`optimiser.js`): request schema with limits and defaults (₹500/h per unit/min of
  speed, ₹1/h per buffer place), statuses, workload estimate; socket event `optimiser:progress`.
- Server:
  - `optimiserJobs`: settings, costs, the starting config and bounds, per-generation history,
    the result with its verification, the changes in the AI-fix format, who applied it.
  - Jobs run in a worker thread, one at a time per API process (queued jobs claimed
    atomically).
  - Each generation is stored and pushed live to the plant.
  - Cancel terminates the worker, including one running in another process, which notices on
    its next write.
  - Jobs cut off by a restart are marked failed at start-up.
  - The unit price defaults to the product price of the scenario's first batch.
  - Routes (OpenAPI tag Optimiser): `GET/POST /optimiser/jobs`, `GET /optimiser/jobs/:id`,
    `POST /optimiser/jobs/:id/cancel` (runSimulations), `POST /optimiser/jobs/:id/apply`
    (approveChanges).
  - Apply creates a child scenario with the proven configuration, audited (`scenario.create`,
    `optimiser.apply`) in one transaction, once.
- Client: Optimiser page (`/optimiser`, Simulate group):
  - a three-step wizard: scenario and machines; limits and costs in rupees; search effort with
    the number of simulated shifts
  - recent optimisations
  - a live chart of the best and average profit per generation
  - progress and Cancel
  - the result: profit and throughput before and after with the 95% interval, "Proven gain"
    or "No proven gain", the changes, and "Apply as new scenario" (plant managers and admins)
- Gemini: `gemini-2.5-flash` is no longer offered to new API keys, so every Gemini call failed;
  the default model is now `gemini-3.5-flash-lite` (pushed separately). Checked against the
  live API:
  - chat streams grounded answers
  - suggestions come from Gemini
  - a Gemini fix was verified by re-simulation (+60 units/h, 95% interval +26 to +95)
- Tests:
  - engine 40: profit maths, the bottleneck is sped up and others are not, costly changes are
    not bought, no gain claimed when nothing pays, determinism, bad options
  - shared 60
  - server 226: background run with live generations, validation, roles and scope, apply
    once with audit, no apply without a proven gain, cancel then the next job runs, restart
    recovery, route documentation
  - client 190: the wizard sends paise and the chosen machines, a bad rupee amount is caught,
    the last step does not submit, live progress, cancel, the result and apply, roles
  - E2E 19/19 (the sidebar list includes Optimiser)
- Browser checks (throwaway script, 1440 px, seeded data). All 6 pass:
  1. the page and wizard
  2. a run started from the wizard updates generation by generation (on Line A: +₹16,486/h
     profit, +474 units/h; the packer sped up 40 → 48.5/min, four buffers enlarged)
  3. the result with interval and changes
  4. apply opens the new scenario
  5. operators cannot apply; QC inspectors have no Optimiser
  6. light theme

  The check found and fixed: clicking Next on the second step also started an optimisation
  (React turned the Next button into the submit button during the click).

**How to run**

`npm run dev`, then Optimiser → pick a scenario → Next, Next → Start optimisation. Defaults
take about 400 simulated shifts (a minute or two); lower "Generations" for a quick look.

**Known gaps**

- Speed and buffer size only; reject rates, MTBF/MTTR and batch order are not part of the
  search. Machine cost is a linear price per unit/min, the same for every machine.
- One optimisation at a time per API process; a restart fails a running one (start it again).
- The cost figures are inputs, not plant data.

## Three production lines across all modules

**Built**

- Seed (`apps/server/src/seed.js`, `seed-lines.js`): three lines in the demo plant, each
  connected in flow order in the designer layout, with realistic parameters and its own
  typical disruption.
  - Line A, liquid bottling: Rinser → Filler → Capper → Labeller → QC → Packer, cases of 12.
    Typical bottleneck: rework (QC rejects 16% back to the Labeller).
  - Line B, solid: Feeder → Former → Oven / Dryer → Cooling → QC → Wrapper → Cartoner, cartons
    of 24. Typical bottleneck: Oven breakdowns.
  - Line C, powder: Sifter → Blender → Auger Filler → Sealer → Checkweigher → QC → Case
    Packer, cases of 6. Typical bottleneck: Auger Filler changeovers between products.
  - An older five-machine Line A is upgraded in place: existing machine ids and codes stay
    (so old runs, work orders and logs still link), the Capper is added as M06, the layout is
    rebuilt and the line version bumped (audited). Its old 5-machine baseline scenario is
    kept; the new one is "Line A baseline (6 machines)". Retrain Line A's prediction model.
  - Per line: two products (six in all) and their packaging BOM (14 items), a baseline
    scenario and a finished 5-replication baseline run, orders and scheduled batches, QC
    inspections, a breakdown work order (Line C's left in progress), 30 days of shift logs
    with the line's typical losses, and an OEE report. Notifications and audit entries come
    from the same services the app uses. Re-runnable and deterministic: a second run adds
    nothing.
- New machine types: feeder, former, oven, cooler, wrapper, cartoner, sifter, blender,
  auger filler, checkweigher, case packer (defaults and designer icons).
- Server:
  - `GET /lines/overview`: per line, status (down / in maintenance / running from machine
    states), open work orders, the latest finished run's throughput and its primary
    bottleneck with its main disruption.
  - Users have `preferredLineId` (PATCH `/auth/me`, must be a line of their plant).
  - Products have `lineIds` (the lines that make them); `?lineId=` filters products,
    inventory (items used by the line's products), orders (the line's orders plus drafts of
    its products), work orders and reports.
  - Breakdown and maintenance alerts, breakdown work order titles and QC hold alerts name the
    line (machine codes repeat across lines).
- Client:
  - `useCurrentLine`: `?line=` wins, else the user's remembered line, else all lines (pages
    that aggregate) or the first line. A choice is saved on the profile, so it follows the
    user across pages and sessions.
  - Line selector on Command Center, 3D Factory, Simulation Runs, Bottleneck Intelligence,
    AI Analysis, Orders and Schedule, OEE Analytics, QC Station, Maintenance, Reports and
    Inventory. "All lines" on OEE, Inventory, Orders, Simulation Runs, Maintenance and
    Reports.
  - Line names in the orders, runs, reports, products and preventive plan tables and on work
    order cards.
  - Command Center: a compact three-line overview (status, throughput, bottleneck and cause)
    above the selected line's detail; a card selects its line.
  - Product form: "Made on lines"; Products filter by line.
- Tests:
  - server 234: the seed (three connected lines, upgrade in place keeping ids, every module
    has data per line, typical cause per line, idempotent), the overview, the remembered line,
    the line filters, product line validation
  - client 194: remembered line, `?line=` wins, All lines, line names, the overview cards
  - E2E 20/20: Command Center shows three lines and the chosen line follows to another page
- Browser checks (throwaway script, 1440 px, seeded dev data). All 16 pass:
  1. overview shows Line A Labeller rework, Line B Oven breakdown, Line C Auger changeover
  2. a card switches the detail
  3. 3D Factory opens on the remembered line
  4. Simulation Runs: All lines with a Line column
  5. Bottleneck Intelligence on Line B shows Oven breakdowns
  6. AI Analysis follows the line
  7. Line C schedule
  8. Orders, All lines
  9. OEE, All lines and per line
  10. Maintenance filter and line names on cards
  11. Reports by line
  12. Line Designer lists the three lines and opens Line B
  13. Products and Inventory by line
  14. the remembered line in a new browser session
  15. QC Station (QC inspector) on Line B
  16. no page errors

  The check found and fixed: the designer palette crashed for the new machine types (no
  icons); the overview badge showed "Normal processing" instead of the main disruption.

**How to run**

`npm run seed` (safe on an existing database: Line A is upgraded in place), then `npm run dev`.

**Known gaps**

- Notifications created before this change do not name the line.
- The 3D twin draws every machine type with the same model.
- The dev database's Line A Labeller is still down from an earlier test (an open breakdown);
  close its work order on the Maintenance board to bring the line back to running.

## Unit flow, packing and flow visualisation

**Built**

- Engine (`packages/sim-engine`, v0.7.0): `options.flow` tracks units with ids through the
  line (enter, start, pass, reject, rework, scrap, pack). Per machine and per minute: in,
  out, rejected, reworked, scrapped and WIP; cumulative cases. Packing groups good units into
  cases by each product's pack size (cases = floor(good / packSize); the rest sit in an open
  case). Unit journeys are sampled (one unit in N) and capped (`units.truncated`). Tracking
  draws no random numbers, so KPIs are identical with it on or off.
- Shared (`packages/shared/src/flow.js`): the stored options (one unit in 20, at most 30,000
  events), live chunking and merging, counters at a moment, unit position and animation
  tracks, journeys as readable steps, and the units-to-cases waterfall.
- Products have `packSize` (units per case; null = the type default: liquid 12, solid 24,
  powder 6). The product form has "Units per case". The seed sets Line A 12, B 24, C 6.
- Server:
  - Runs pass each batch's pack size to the engine (`withPackSizes`).
  - Replication 0's flow is stored in `runflows` (one document per run).
  - While a run computes, its flow is streamed to the line's room as `sim:flow` chunks (one
    simulated hour each, at least 150 ms apart).
  - `GET /analysis/runs/:id/flow` returns the stored flow. Runs from before this feature are
    simulated again on first view (deterministic, same result) and stored.
- Client:
  - Flow tab on run results (`?tab=flow`) and on the Command Center (next to the 3D twin).
  - Playback at 1×, 10× and 60× with a scrub bar.
  - Line counters, and an animated 2D strip: queues, machines with WIP, the rework loop, the
    case packer. Units change look as they pass machines (raw, in progress, sent back,
    going to packing).
  - Counters per machine, and the units-to-cases waterfall with its figures listed below.
  - Packing per product, and "Follow a unit" (pick one or click it in the strip: where it is
    now and its whole journey).
  - A live run builds its flow from `sim:flow` and plays it as it arrives.
  - 3D Factory and the Command Center twin: tracked units travel between machines (colour by
    stage, rework in the rework colour, the followed unit larger), and packed cases stack up
    as cartons after the last machine.
  - The Flow view is loaded only when its tab opens, so Recharts stays out of those pages'
    bundles.

**How to run**

`npm run dev`, open a finished run in Simulation Runs and choose the Flow tab, or the Flow tab
on the Command Center. Start a run to watch a live flow.

**Tests**

- engine 48: conservation (entered = good + scrapped + still in the line, and per machine),
  packing maths, pack size fallback, determinism and identical KPIs, rework loop counts
  (maxAttempts), a unit's journey, the event cap, speed
- shared 66: counters at a moment, live chunks merging back to the same flow, a followed unit
  through rework and packing, the track index, the waterfall, pack size defaults
- server 236: the flow route (stored, the same as the live chunks, regenerated identically
  when missing, 404 for another plant, an unknown run and an unfinished run), product pack
  size, the seed's pack sizes and stored flows
- client 199: the Flow tab (counters, packing, waterfall, scrub, speed), follow a unit, the
  error state, a live run built from `sim:flow` chunks, and no flow for a failed run
- E2E: all passing

**Browser checks** (throwaway script, 1440 px, seeded dev data). All 10 pass:

1. Run results Flow tab: counters, strip, waterfall, packing (cases of 12)
2. scrubbing changes the counters and shows units in the strip
3. play at 60× moves time; 1× and 10× select
4. follow a unit shows its journey
5. Command Center Flow tab, and the 3D twin with cartons
6. 3D Factory: units travel, cases stack
7. product form shows "Units per case"
8. a live run streams its flow, then shows it stored
9. light and dark themes
10. no page errors

**Known gaps**

- Only replication 0 has a flow, like the playback frames.
- Counters are per minute, so between minutes the strip's units move but the numbers step.
- One unit in 20 is followed. A run that hits the 30,000-event cap says so under the strip.
- Products with no pack size use their type's default. The dev DB products seeded before
  this change have none, which gives the same 12 / 24 / 6.

## 3D Factory: every line on one floor, products and breakdowns you can see

**Built**

- 3D Factory shows the whole factory: Lines A, B and C side by side on one floor, each
  playing its own run on the same clock.
  - The selected line (picker, or click a line or its name) is in focus and the camera glides
    to it. The other two stay visible, dimmed, playing their latest finished run.
  - The run picker, live runs, the machine inspector and the bottleneck still apply to the
    selected line.
- Products look like what the line makes: bottles on Line A, biscuit boxes on Line B, pouches
  on Line C. The run's product type is used, else it is read from the machines.
  - Belts carry products while the machine before them works (more of them the more it
    makes), coloured from raw grey to the finished colour along the line.
  - A pile of waiting units stands in front of every machine (its queue that minute).
  - Followed units ride on top of the machine being worked on, arc back when sent for rework
    (rework colour), and go to the packer, where cases stack up as cartons.
- Breakdowns and changeovers are visible:
  - A broken machine turns red, with a "Breakdown" sign and a beacon (it pulses only while
    playing and never under reduced motion).
  - Units pile up in front of it, the belt before it stands jammed, and the machines after it
    starve and fade until it is repaired.
  - A changeover shows a "Changeover" sign.
- "What is happening on Line X": the selected line's last simulated hour of events
  (breakdowns, repairs, rework sends, bottleneck shifts) floats over the scene.
- The 3D Factory plays at 60× by default, so units can be followed.
- The Command Center twin uses the same pieces for its one line.
- The flow's products carry their `productType` (engine).

**Tests**

- client: conveyors joined through a buffer, the product type of a line, line placement on
  the floor, and the page loading every line's latest run
- engine: the flow's products carry their type

**Browser checks** (throwaway script, 1440 px, seeded dev data). All pass:

1. three lines on one floor with names; Line A in focus, the others dimmed
2. playing: bottles on the belts and in the queue piles, carton stack and case count
3. Line B at a breakdown: M02 red with its sign, a pile in front, the machines after it
   starved, the event feed says "M02 broke down"; Line C shows a changeover sign
4. Command Center twin still renders, with no page errors

**Known gaps**

- The lines not selected always play their latest finished run (the run picker is for the
  selected line).
- Products of a line share one shape, even when a line makes two products.

## 3D Factory: products you can watch through every machine

**Built**

- Products move slowly along the belt in real time, through see-through machines, one product
  in a machine at a time. Each machine holds its product for a while, longer on slower
  machines, so a queue forms in front of the slow ones.
- Each machine changes the product it lets out, so the change shows as the product leaves the
  box:
  - Line A, bottles: grey, then rinsed clean, filled (juice), capped, labelled (green band),
    then packed into a carton.
  - Line B, biscuits: dough, shaped, baked, cooled, wrapped, cased.
  - Line C, powder: sifted, blended, pouch filled, sealed, labelled, cased.
- QC machines (QC inspection, checkweigher) do not change the product: good products pass
  through as they came in, and rejects are pushed sideways off the belt into a reject bin, in
  the rework colour.
- Machine codes are not the flow order. On Line A the capper was added after M01-M05 existed,
  so it is M06 and sits between the filler (M02) and the labeller (M03).
- Breakdown, changeover and blocked states in the run, at the playhead, hold the product in
  that machine. The belt behind it backs up and the belt after it empties.
- Finished cartons stack up after the last machine, with the run's case count.
- Camera:
  - The default view is close and low over the first machines of the selected line.
  - Clicking a machine (in 3D or in the strip) flies the camera in close to it. Clicking empty
    floor flies it back.
  - Line name labels hide in a close-up.
- The products are drawn about 1.7× life size, so the caps, labels and checks can be read.
- The old queue piles, flowing belt units and the units that followed the run are gone. The
  product stream replaces them.

**Tests**

- client: flow order follows the conveyors, and product looks gain one change per machine

**Browser checks** (throwaway script, 1440 px, seeded dev data):

1. Pass. Default view: on Line A, bottles go clean after M01, then blue juice, then a cap,
   moving slowly.
2. Pass. M05 close-up: labelled bottles enter, and cartons come out to the stack.
3. Pass. M04 (QC) close-up: bottles pass through and rejects drop into the bin.
4. Not caught. The run did not break down within the timed close-up window. The hold logic
   reads the same frame states as the breakdown signs.

**Known gaps**

- The stream is a picture of the run's machine states, not a replay of individual simulated
  units. Its pace is fixed in real time, whatever the playback speed.
- The packer turns each product into one carton; it does not group several products into a case.

## Seed: a line edited in the Line Designer no longer breaks npm run seed

- If a line was edited into a shape that cannot be simulated (for example a machine added but
  not connected), `npm run seed` skips that line's baseline run and prints a warning naming the
  line and the reason, instead of failing. (A first version fell back to an older baseline of
  other machines, which became the line's newest run; that stray run was removed from the dev
  database.)
- Test: seeding again after adding an unconnected machine to Line A adds no run and returns
  the warning.

## Prediction: a run of an older line layout is explained, not an error

- When a run was simulated with other machines than the prediction model knows (the line was
  changed since), the API's 409 now lists both machine sequences, and the Prediction panel
  explains it ("This run is of a different line layout", with both sequences) instead of
  "Something went wrong". Retraining only helps after the changed line has run twice.
- Tests: server (409 details), client (the explanation instead of the error state).

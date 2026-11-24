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

- Tailwind, Redux Toolkit / RTK Query, React Router, fonts (Space Grotesk, JetBrains Mono) are not installed
  yet; the client uses plain CSS variable tokens until the design-system phase.
- Health reports only the database; job queue and AI adapter checks come with their phases.
- The first server test run downloads a MongoDB binary (cached afterwards).
- Docker Compose setup has not been exercised on every OS; Atlas remains the default.
- No auth, plant scoping, audit log or OpenAPI spec yet (later phases).

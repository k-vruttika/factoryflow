# FactoryFlow — project rules for the coding agent

## What this is
FactoryFlow is a MERN production-line digital twin with cause-attributed
bottleneck diagnosis. The full plan is in docs/SYNOPSIS.md. Read the
sections relevant to the current phase before writing code.

## Repo layout (npm workspaces monorepo)
- apps/client          React 18 + Vite SPA (JavaScript, ESM)
- apps/server          Node 22 + Express API (JavaScript, ESM)
- packages/shared      Zod schemas, enums, constants shared by client and server
- packages/sim-engine  Pure JS discrete-event simulation (no Node or DOM APIs)
- docs/                SYNOPSIS.md (the plan), PROGRESS.md, results/

## Stack decisions (do not swap without asking)
Client: React Router, Redux Toolkit + RTK Query, Tailwind CSS with CSS-variable
design tokens, shadcn/ui-style primitives on Radix UI (dialog, tabs, tooltip),
clsx + tailwind-merge, lucide-react icons, Framer Motion, React Hook Form + Zod,
Recharts, dnd-kit, cmdk, React Three Fiber + drei, vite-plugin-pwa.
Server: Express, Mongoose, Zod, Socket.IO, Agenda, worker_threads, node-cron,
pino, helmet, express-rate-limit, bcrypt, jsonwebtoken, Nodemailer, PDFKit,
ExcelJS, Swagger (OpenAPI).
Database: MongoDB Atlas (replica set, so transactions and change streams are allowed).
Tests: Jest, Supertest, mongodb-memory-server (replica set mode),
Vitest + React Testing Library, Playwright.

## API conventions
- All routes under /api/v1, plural nouns, kebab-case (/work-orders).
- Validate every body, query and params with the shared Zod schema.
- List endpoints: cursor pagination (?cursor=&limit=), ?sort=, ?q=, filters.
- Error shape: { error: { code, message, details } } with the correct HTTP status.
- Every non-public route uses auth + role + plant-scope middleware.
- Every create/update/delete of configuration writes an auditLogs entry.
- Document each route in the OpenAPI spec as you add it.

## Data conventions
- Every plant-owned document has plantId; always query through the plant-scope helper.
- Editable layouts and scenarios carry a version field; stale writes return 409.
- Money in INR, stored as integer paise. Times in UTC.

## UI conventions
- Follow docs/SYNOPSIS.md section 11. Colours only via tokens: bg, surface,
  surface2, border, text, muted, bottleneck (orange), good (lime),
  cause-process, cause-rework, cause-changeover, cause-breakdown.
- Dark and light themes via data-theme on <html>; never hard-code hex in components.
- Space Grotesk for UI text, JetBrains Mono only for data, IDs and timestamps.
- Orange only for the bottleneck and alerts. Glow only on live elements,
  disabled under prefers-reduced-motion.
- Every screen has loading (skeleton), empty and error states.
- Accessible: real buttons and labels, focus styles, WCAG AA contrast.
- Target is desktop only (1280 px and wider). Do not build or test phone or
  tablet layouts.

## Working rules
- Work only on the current phase. If a later phase's feature is needed,
  add a minimal stub with a TODO naming that phase.
- Write tests with the code. Run npm run check (lint + tests) locally
  before saying a phase is done. Keep npm run check fast: no e2e in it.
- Keep the existing Playwright suite (e2e/) passing; it runs in "ship the
  phase". Do not write new e2e tests per phase unless I ask. npm run e2e
  needs the local Docker Mongo (docker compose up -d mongo) and uses its
  own database (factoryflow_e2e), seeded fresh on every run.
- At the end of every phase, run the phase's "what to check in the browser"
  list yourself with a throwaway Playwright script at desktop size (1440 px)
  against the seeded dev data. Take a screenshot of each step and review
  them, fix what fails, and report pass/fail per check. Do not add the
  script to e2e/; delete it afterwards. I won't do manual checks.
- No GitHub Actions or any other CI workflows. Do not create a
  .github/workflows folder unless I ask. All checks run locally.
- Cross-platform: the team uses both Windows and Ubuntu. npm scripts must
  work on both (no Windows-only or bash-only syntax; use cross-env or
  rimraf if needed). Paths via path.join, never hard-coded slashes.
- Never commit secrets. Use .env (git-ignored) and keep .env.example updated.
- docs/SYNOPSIS.md, AGENTS.md and CLAUDE.md are committed so the whole team
  (and their coding agents) share the same plan and rules. The repo is
  private; keep it that way while SYNOPSIS.md is in it.
- Commit messages: Conventional Commits (feat:, fix:, chore:, test:, docs:).
- Never add Co-Authored-By or any AI/assistant attribution to commits or PRs.
- At the end of each phase, update docs/PROGRESS.md: what was built,
  how to run it, known gaps.
- Git workflow: work on main. Before any commit, confirm that no .env
  file and no .claude/settings.local.json is staged (they are local-only
  and git-ignored). When I say "ship the phase": run
  npm run check AND npm run e2e (both must pass), do that staged-files
  check, commit, push to main, tag v0.N and push the tag.
  Never force-push.

# FactoryFlow

A MERN production-line digital twin with cause-attributed bottleneck diagnosis. A plant team plans
production orders, runs them on a live 3D model of the line, finds the bottleneck, sees why it shifted
(rework, changeover or breakdown) and acts on it through quality, inventory and maintenance workflows.

Project: MCA, RV College of Engineering, Bengaluru. Course: Full Stack Application Development.

## Repo layout

| Path                  | What                                                    |
| --------------------- | ------------------------------------------------------- |
| `apps/client`         | React 18 + Vite SPA                                     |
| `apps/server`         | Node 22 + Express API                                   |
| `packages/shared`     | Zod schemas, enums and constants used by both           |
| `packages/sim-engine` | Pure JS discrete-event simulation                       |
| `docs/`               | `PROGRESS.md` and results (`SYNOPSIS.md` is local only) |

## Prerequisites

- Node.js 22 LTS (`.nvmrc` pins 22; with nvm: `nvm use`). Vitest 5 needs Node 22 or newer, and
  Node 24 on Windows can crash the Vite dev server during `npm run e2e`, so use 22.
- npm 10+ (comes with Node)
- A MongoDB Atlas cluster (replica set) **or** Docker for the local replica set below

## Setup

The commands are the same in bash (Ubuntu) and PowerShell (Windows) except copying the env files.

```bash
npm install
```

Create the env files.

bash:

```bash
cp apps/server/.env.example apps/server/.env
cp apps/client/.env.example apps/client/.env   # optional
```

PowerShell:

```powershell
Copy-Item apps/server/.env.example apps/server/.env
Copy-Item apps/client/.env.example apps/client/.env   # optional
```

Edit `apps/server/.env`: set `MONGODB_URI` to your Atlas connection string and `JWT_ACCESS_SECRET` to a
random string of 32+ characters (the `.env.example` placeholder works for development only). Never
commit `.env`.

Create the demo plant and one user per role (safe to re-run; it resets their passwords):

```bash
npm run seed
```

It prints the five emails and the dev password (`Factory@2026` unless `SEED_PASSWORD` is set).

Start everything:

```bash
npm run dev
```

- Client: http://localhost:5173 (sign in with a seeded user)
- API health: http://localhost:4000/api/v1/health
- API docs (Swagger UI): http://localhost:4000/api/v1/docs

In development, invite and password-reset emails are not sent: the link is printed in the server
console (`[mail:console]`). Set `MAIL_TRANSPORT=smtp` and the `SMTP_*` variables to send real mail.

### Offline development with Docker (optional)

Starts a local single-node MongoDB replica set, the server and the client. Atlas stays the default.

```bash
docker compose up --build
```

## Scripts

| Script           | What it does                                  |
| ---------------- | --------------------------------------------- |
| `npm run dev`    | Client and server together (concurrently)     |
| `npm run build`  | Production build of the client                |
| `npm run lint`   | ESLint and Prettier check                     |
| `npm test`       | All workspace tests (Jest, Vitest, node:test) |
| `npm run format` | Prettier write                                |
| `npm run check`  | Lint, then tests. Run this before every push  |
| `npm run seed`   | Demo plant and one active user per role       |
| `npm run e2e`    | Playwright browser tests (see below)          |

Server tests use `mongodb-memory-server` in replica-set mode; the first run downloads a MongoDB binary.

### Browser tests (Playwright)

`npm run check` stays fast and has no browser tests. `npm run e2e` runs them in Chromium:

```bash
npx playwright install chromium   # once per machine
docker compose up -d mongo        # the local MongoDB replica set
npm run e2e
```

It starts its own API (port 4100) and client (port 5174), so it does not clash with `npm run dev`, and uses
its own database `factoryflow_e2e` on the Docker Mongo, dropped and seeded fresh on every run (Atlas is never
touched). Results: `npm run e2e:report`. Full-page screenshots of each main page (dark and light, desktop
and 390 px phone) are saved to `e2e-screenshots/` (git-ignored) for visual review. Each phase adds e2e
tests for its own checks.

## Deploy

One Docker image runs the API and serves the built web client on the same origin, so the
refresh cookie stays first-party and Socket.IO needs no cross-site setup.

**Render (blueprint in `render.yaml`)**

1. Create a MongoDB Atlas cluster (a replica set; the free tier works) and a database user.
2. In Render: New > Blueprint, pick this repo. Fill in the values it asks for:
   - `MONGODB_URI`: the Atlas connection string with the database name, e.g.
     `mongodb+srv://user:pass@cluster.mongodb.net/factoryflow`.
   - `APP_URL` and `CORS_ORIGINS`: the service URL, e.g. `https://factoryflow.onrender.com`.
   - `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`: any SMTP provider. Production refuses
     the console mailer, because invites and password resets go by email.
   - Optional: `GEMINI_API_KEY` (otherwise the offline assistant answers) and `SENTRY_DSN`.
     `JWT_ACCESS_SECRET` is generated by Render.
3. Deploy, then seed once from your machine against Atlas (it only upserts):
   `MONGODB_URI=<atlas uri> npm run seed` (PowerShell: `$env:MONGODB_URI="<atlas uri>"; npm run seed`).
   Change the seeded passwords afterwards.

**Any Docker host**

```sh
docker build -t factoryflow .
docker run -p 4000:4000 --env-file production.env factoryflow
```

`production.env` holds the variables above (see `apps/server/.env.example`). The container
reports health at `/api/v1/health` (MongoDB, job queue, AI provider). For browser error
tracking, build with `--build-arg VITE_SENTRY_DSN=<dsn>`.

## No CI: run `npm run check` before pushing

This project has no CI. Everyone must run `npm run check` locally and see it pass before pushing.

## Team

- K Vruttika (1RV25MC045)
- Karthika B (1RV25MC046)
- Kavyasri KM (1RV25MC048)

Guide: Dr. R Savitha, Associate Professor, Department of MCA.

## Conventions

Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`, `docs:`). Progress per phase is in
[docs/PROGRESS.md](docs/PROGRESS.md).

# FactoryFlow

A MERN production-line digital twin with cause-attributed bottleneck diagnosis. A plant team plans
production orders, runs them on a live 3D model of the line, finds the bottleneck, sees why it shifted
(rework, changeover or breakdown) and acts on it through quality, inventory and maintenance workflows.

Project: MCA, RV College of Engineering, Bengaluru. Course: Full Stack Application Development.

## Repo layout

| Path                  | What                                                    |
| --------------------- | ------------------------------------------------------- |
| `apps/client`         | React 18 + Vite SPA                                     |
| `apps/server`         | Node 20 + Express API                                   |
| `packages/shared`     | Zod schemas, enums and constants used by both           |
| `packages/sim-engine` | Pure JS discrete-event simulation                       |
| `docs/`               | `PROGRESS.md` and results (`SYNOPSIS.md` is local only) |

Rules for contributors and coding agents are in [AGENTS.md](AGENTS.md).

## Prerequisites

- Node.js 20 or newer (`.nvmrc` pins 20; with nvm: `nvm use`)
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

Edit `apps/server/.env` and set `MONGODB_URI` to your Atlas connection string. Never commit `.env`.

Start everything:

```bash
npm run dev
```

- Client: http://localhost:5173
- API health: http://localhost:4000/api/v1/health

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

Server tests use `mongodb-memory-server` in replica-set mode; the first run downloads a MongoDB binary.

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

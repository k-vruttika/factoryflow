# FactoryFlow — Project Synopsis (Revised)

Revised 24 Nov 2026

**A MERN Production-Line Digital Twin with Cause-Attributed Bottleneck Diagnosis**

|  |  |
| --- | --- |
| Department | Master of Computer Applications, RV College of Engineering, Bengaluru – 560059 |
| Course | Full Stack Application Development |
| Team | K Vruttika (1RV25MC045) · Karthika B (1RV25MC046) · Kavyasri KM (1RV25MC048) |
| Guide | Dr. R Savitha, Associate Professor, Department of MCA |
| Stack | MongoDB · Express · React · Node.js · Socket.IO · Three.js · TensorFlow.js · Gemini AI |

## Abstract

FactoryFlow is a full-stack MERN web application that acts as a digital twin of a multi-product production line. A plant team can plan production orders, run them on a live 3D model of the line, find which machine is the bottleneck, see why the bottleneck shifted, and act on it through quality, inventory and maintenance workflows.

The research core extends the Active Period Method so that every bottleneck shift is attributed to a cause (rework, changeover or breakdown) and linked to the record behind it: the batch, the quality-check rejects or the maintenance work order. AI-generated fixes are grounded in that cause and shown only after re-simulation proves a measurable gain.

Around this core, the system has 18 modules split evenly across three members. Each member owns React screens, Express APIs and MongoDB collections end to end. The full-stack depth includes role-based access for five roles, MongoDB multi-document transactions, aggregation pipelines, optimistic concurrency, background jobs with live progress, an offline-capable QC station (PWA), real-time notifications and presence, scheduled reports, an audit trail, and a purpose-built "control room" dashboard design system.

## 1. Introduction

In manufacturing, products pass through several machines in sequence, forming a production line. The line can only run as fast as its slowest machine, called the bottleneck.

The bottleneck is not fixed. It shifts as products change, machines break down, or failed units return for rework. In most small plants, planning, quality checks and maintenance are tracked in separate spreadsheets, so nobody can see why the line slowed down. Trying changes directly on a real line is costly and risky.

FactoryFlow brings these together in one web application built around a 3D digital twin, following a closed loop: **Plan → Simulate → Diagnose → Act**.

## 2. Problem Statement

There is no affordable, integrated web system that lets a plant team plan production, find where and why a line is slowing down, and test and track fixes safely before applying them on the floor.

## 3. Literature Survey

Existing work detects and predicts bottlenecks well, but does not explain why they shift or verify suggested fixes.

| Existing approach | Limitation |
| --- | --- |
| Spreadsheets and manual timing | Static numbers, no visual view, no way to test what-if changes |
| Industrial simulation software | Powerful but expensive, desktop-only and too complex for small units and students |
| Monitoring dashboards | Show what happened, not why the line slowed down or what to change |
| Disconnected records | Orders, QC logs and maintenance tickets sit in separate tools, so a slowdown is never linked to its source |
| Research methods | Mostly detect where the bottleneck is; few explain why it shifted, and AI suggestions are rarely verified |

| Work | Contribution | Limitation for our problem |
| --- | --- | --- |
| Roser, Nakano & Tanaka \[1, 2\] (WSC 2001, 2002) | Active Period Method for shifting bottleneck detection | Finds where the bottleneck is, not why it shifted |
| Biller et al. \[3\] (IEEE T-ASE, 2010) | Bottlenecks can shift due to part quality in lines with rework | Analytical models, not simulation-based detection |
| Subramaniyan et al. \[4\] (Comput. Ind. Eng., 2018) | ARIMA bottleneck prediction using active periods | Prediction only, no cause attribution |
| Roser et al. \[5\] (APMS, 2021) | Enhanced data-driven shifting bottleneck detection | Detection only, causes not separated |
| Ragazzini et al. \[6\] (Comput. Ind. Eng., 2024) | Digital twin-based bottleneck prediction for production control | Causes such as rework and changeover not separated |
| Chen et al. \[7\] (IJPR, 2021) | Shifting bottleneck heuristic for product mix | Planning level, no live simulation or explanation |
| LLM + simulation studies (2025–26) | LLMs analyse simulation output and propose fixes | Warehouse or scheduling focus; fixes not verified |

## 4. Research Gap and Novelty

**Research gap**

- Research mainly covers detection and prediction; diagnosing why a bottleneck shifts is less studied \[8\].
- Quality-driven shifts are shown analytically \[3\] but not attributed in simulation-based detection.
- AI suggestions are rarely tied to the actual cause or checked before being shown.
- Diagnosis tools are not connected to the orders, QC logs and maintenance records that explain a shift.

**Our contribution**

1. Extend the Active Period Method to attribute each shift to rework, changeover or breakdown.
2. Link each attributed shift to its source record: the batch, the QC rejects or the maintenance work order.
3. Show the cause timeline live in the 3D digital twin.
4. Ground AI suggestions in the attributed cause and show them only after re-simulation proves a gain.

We build on established detection methods; the novelty is cause-attributed, record-linked diagnosis inside a working full-stack system.

## 5. Objectives

1. Build a secure, role-based MERN platform to manage plants, production lines, machines and product profiles.
2. Provide a drag-and-drop line designer with undo/redo and conflict-safe saving, and a live 3D digital twin using React Three Fiber.
3. Develop a stochastic discrete-event simulation engine that runs as background jobs with live progress.
4. Detect shifting bottlenecks with the Active Period Method and attribute each shift to rework, changeover or breakdown.
5. Predict upcoming bottlenecks, optimise line configuration and verify every AI suggestion by re-simulation.
6. Manage production orders, packaging inventory (with transactional stock reservation), quality traceability and maintenance work orders end to end.
7. Deliver real-time alerts, OEE analytics, scheduled reports and an audit trail, tested and deployed through CI/CD.
8. Design a distinctive, role-specific dashboard UI on a documented design system, with responsive, accessible and offline-capable screens.

Objectives 4 and 5 form the research core. Objectives 1–3 and 6–8 build the full-stack product around it, and every objective is delivered as React screens, Express APIs and MongoDB collections.

## 6. Proposed System

FactoryFlow works as a closed loop in which every run, change and decision is saved, versioned and audited, and its results feed the next plan.

| Stage | What happens |
| --- | --- |
| Plan | Create a production order, pick product and line, sequence batches to cut changeover, reserve packaging stock in one transaction |
| Simulate | Run the order on the 3D twin; Monte Carlo runs execute as background jobs with live progress over Socket.IO; save, clone and compare scenarios |
| Diagnose | Bottleneck timeline with cause, OEE and throughput dashboards, QC rejects and traceability, early-warning prediction |
| Act | Apply verified AI and optimiser fixes, auto-create maintenance work orders, alert the right role, send scheduled PDF and Excel reports |

### 6.1 User roles

Permissions are checked in Express middleware on every route and mirrored by React route guards. Each user only sees data from their own plant. Admins invite users by email, and every configuration change is logged. Each role lands on its own home screen (Section 11).

| Capability | Admin | Plant Manager | Operator | QC Inspector | Maintenance Tech |
| --- | --- | --- | --- | --- | --- |
| Manage users, plants and roles | ✓ | – | – | – | – |
| Design lines and machine configuration | ✓ | ✓ | – | – | – |
| Create production orders and schedules | ✓ | ✓ | – | – | – |
| Run simulations and scenarios | ✓ | ✓ | ✓ | – | – |
| Approve AI and optimiser changes | ✓ | ✓ | – | – | – |
| Record QC inspections and rework | ✓ | – | ✓ | ✓ | – |
| Handle maintenance work orders | ✓ | ✓ | – | – | ✓ |
| View dashboards and reports | ✓ | ✓ | ✓ | ✓ | ✓ |
| View audit log | ✓ | ✓ | – | – | – |

## 7. System Architecture and Technology Stack

The React app calls one versioned Express API over REST and receives live updates through Socket.IO. Long simulation and optimiser runs go to a worker-thread pool through a MongoDB-backed job queue, so the API stays responsive.

```text
React SPA (Vite) — Command Center · 3D twin · line designer · Gantt/Kanban · QC PWA · Redux Toolkit + RTK Query
        │  HTTPS REST (JWT)            ▲▼  Socket.IO rooms (live)
Node.js + Express API — Auth + RBAC · Zod validation · rate limiting · helmet · Swagger
   [Planning, inventory] [Simulation jobs] [Bottleneck analysis] [Predict, optimise]
   [AI verification] [Quality, maintenance] [Notifications] [Reports, audit]
        │                         ▲▼                          │
Background workers          MongoDB Atlas                 External services
- worker_threads (sim, GA)  - 20 collections, transactions - AI adapter (Gemini now)
- Agenda job queue          - Change streams → Socket.IO   - Claude / OpenAI / Ollama
- node-cron schedules       - GridFS (reports, models)     - Nodemailer SMTP
```

| Layer | Technology |
| --- | --- |
| Frontend | React 18, Vite, React Router, Redux Toolkit, RTK Query (caching, optimistic updates) |
| UI and forms | Tailwind CSS with design tokens, shadcn/ui primitives, Framer Motion, React Hook Form, Zod |
| 3D graphics | Three.js, React Three Fiber, drei (instanced meshes) |
| Charts and boards | Recharts, dnd-kit (Gantt, Kanban), cmdk (command palette) |
| Offline | Vite PWA plugin, Workbox, IndexedDB sync queue (QC station) |
| Backend | Node.js, Express.js, shared Zod schemas between client and server |
| Database | MongoDB Atlas, Mongoose, GridFS, change streams, multi-document transactions |
| Real-time | Socket.IO (rooms per plant and line, presence) |
| Background jobs | worker\_threads, Agenda, node-cron |
| ML and optimisation | TensorFlow.js, genetic algorithm (JavaScript) |
| AI | Gemini API via a swappable adapter (Claude, OpenAI or Ollama by configuration) |
| Security | JWT with refresh rotation, bcrypt, helmet, express-rate-limit, CORS allow-list |
| Reports and mail | PDFKit, ExcelJS, Nodemailer |
| Observability | pino structured logs, request IDs, /health endpoint, Sentry error tracking |
| Testing | Jest, Supertest, mongodb-memory-server, React Testing Library, Playwright |
| DevOps | Git, GitHub Actions, Docker Compose, Swagger (OpenAPI), Postman, Render / Vercel |

## 8. Module Breakdown

The system has 18 modules in three groups of six. Every module is a full vertical slice: React screens, Express APIs, MongoDB collections, Socket.IO events where relevant, and tests. Sixteen modules form the MVP; modules 07 and 08 are Phase 2 and start once the MVP loop runs end to end.

### 8.1 Group A: Twin and Simulation

| No. | Module | Key features | MERN depth | Phase |
| --- | --- | --- | --- | --- |
| 01 | Plant and Line Designer | Drag-and-drop line layout; machine and buffer CRUD; CSV import of machine data; layouts saved per plant | Undo/redo history; debounced autosave; optimistic concurrency via a version field (409 on conflict); live presence of co-editors | MVP |
| 02 | 3D Digital Twin Viewer | Line rendered from the saved layout; live machine states and queues; click a machine for its stats; bottleneck highlighted | Socket.IO room subscription; instanced meshes; cause colours shared with the design system | MVP |
| 03 | Discrete-Event Simulation Engine | Event queue; random processing times; breakdowns from MTBF / MTTR; changeovers and rework; fixed seed | Pure JS package shared by worker and tests; mock event stream released in week 5 to unblock detection | MVP |
| 04 | Simulation Job Runner | Monte Carlo replications in worker threads; queue, progress, cancel and retry; results with confidence intervals | Agenda jobs in MongoDB; idempotent job keys; progress streamed per run | MVP |
| 05 | Scenario Manager | Save, clone and version scenarios; compare up to three runs side by side | Parent–child versioning; diff view of configurations | MVP |
| 06 | Cause-Attributed Detection | Active Period Method; every active period tagged with its cause; shift record linked to batch, QC log or work order | sourceRef with populate across collections; replay in the 3D twin | MVP |

### 8.2 Group B: Intelligence and Planning

| No. | Module | Key features | MERN depth | Phase |
| --- | --- | --- | --- | --- |
| 07 | Bottleneck Prediction | TensorFlow.js model trained on simulation history; predicts next bottleneck and cause; early-warning alert | Model stored in GridFS; retraining as a scheduled job | Phase 2 |
| 08 | Cost-Aware Optimiser | Genetic algorithm over speed, capacity and buffer size; maximises profit per hour; runs as a background job | Wizard UI with live generation chart over Socket.IO | Phase 2 |
| 09 | AI Assistant and Verified Suggestions | Chat about any run grounded in its data; cause-based fixes shown only after re-simulation proves a gain | Streaming responses; verify endpoint triggers a re-simulation job | MVP |
| 10 | Production Orders and Scheduling | Orders with product, quantity and due date; batch Gantt view; sequencing to reduce total changeover time | Drag-to-reschedule with optimistic RTK Query updates and rollback on error | MVP |
| 11 | Packaging Inventory | Bottles, pouches, labels and boxes; stock consumed per run; reservations, low-stock alerts and reorder list | **Multi-document transaction** reserves all materials for an order or none | MVP |
| 12 | Analytics and OEE Dashboard | OEE = availability × performance × quality; shift and line KPIs; reject Pareto | Aggregation pipelines with $lookup, $facet, $bucket and $setWindowFields (rolling OEE) | MVP |

### 8.3 Group C: Platform, Quality and Operations

| No. | Module | Key features | MERN depth | Phase |
| --- | --- | --- | --- | --- |
| 13 | Authentication and Users | Email invites; login with access and refresh tokens; password reset; five roles; plant scoping | Refresh-token rotation with reuse detection; session list with remote logout | MVP |
| 14 | Product Profiles | Liquid, solid and powder products with flexible fields: container, material, fill method, price, QC limits | Mongoose discriminators per product type; image upload to GridFS | MVP |
| 15 | Quality Control and Traceability | Fill, weight, seal, label and barcode checks; rework or scrap; batch genealogy; QR code opens trace page | QC station as an offline PWA with IndexedDB queue and sync on reconnect | MVP |
| 16 | Maintenance Management | Breakdown auto-creates a work order; assign technician; Kanban status board; preventive schedule from MTBF | Drag-and-drop Kanban with optimistic updates; change stream triggers work orders | MVP |
| 17 | Real-time Alerts and Notifications | Rule-based alerts; in-app notification centre; email for critical events; presence of users watching a line | Per-user rooms; TTL index on notifications; unread counts by aggregation | MVP |
| 18 | Reports and Audit Trail | PDF and Excel export; scheduled weekly reports by email; audit log of every configuration change | Cursor-based pagination, filters and text search on the audit log; before/after diff view | MVP |

**Shared across the team:** a global command palette (Ctrl+K) to jump to any machine, batch, order or page; dark and light themes; English and Kannada labels on operator and QC screens; a seed script that generates a realistic demo plant with three products and a month of history.

## 9. Core Workflows

### 9.1 Simulation engine and background jobs

Inside one replication, the engine takes the next event from a time-ordered queue (arrival, start, finish, breakdown, repair, changeover or rework), updates machine states and queues, and records active periods, queue lengths and throughput until the end of the simulated shift. Processing times are random, breakdowns follow MTBF and MTTR values, a fixed seed makes runs repeatable, and results carry 95% confidence intervals.

A run moves through the full stack as follows:

1. In React, the user clicks Run, which calls `POST /api/v1/simulations`.
2. Express validates the request with the shared Zod schema, saves the run as queued and adds an Agenda job.
3. A worker thread runs N seeded replications.
4. Progress and machine ticks stream to the line's Socket.IO room.
5. Results, events and bottleneck shifts are saved to MongoDB.
6. The 3D twin, timeline and dashboards update live; RTK Query invalidates cached run lists.

### 9.2 Cause-attributed bottleneck detection

The Active Period Method finds which machine limits the line at each moment. Each active period is tagged with its cause: normal processing, rework load, changeover or breakdown. When the bottleneck shifts, a shift record stores the cause and links it to the batch, QC rejects or work order behind it. The timeline appears in the dashboard and is replayed in the 3D twin.

Example shift record (sample values): Bottleneck shifted M2 → M3 at 02:14:30. Cause: rework load (62% of M3 active time). Source: batch FF-2026-001, 41 label rejects at M4 QC.

### 9.3 Intelligence layer

All AI calls go through one adapter: Gemini today, with Claude, OpenAI or a local Ollama model selectable by configuration.

| Component | How it works | Measured by |
| --- | --- | --- |
| Verified AI suggestions | AI explains the attributed cause and proposes a fix; the fix becomes a configuration change and is re-simulated; it is shown with its measured gain only if it improves, otherwise logged | Success rate of verified vs unverified suggestions |
| Bottleneck prediction (Phase 2) | TensorFlow.js model trained on stored runs; inputs are queue lengths, active periods and breakdown history; predicts the next bottleneck machine and likely cause minutes ahead | Accuracy and alert lead time |
| Cost-aware optimiser (Phase 2) | Genetic algorithm searches machine speed, capacity and buffer size; each candidate is simulated and scored on profit per hour from price, reject cost and machine cost | Throughput and profit per hour before vs after |

### 9.4 Operational workflow: order to maintenance

- **Production flow:** production order created → batches sequenced on a Gantt chart → packaging stock reserved in one MongoDB transaction (all materials or none) → order runs on the line → QC decides pass, rework or scrap.
- **Maintenance flow:** breakdown event → work order auto-created by a change-stream listener → technician assigned on a Kanban board → machine back online → OEE and report updated.

Each step writes a MongoDB record and emits a Socket.IO event, so a bottleneck shift record can point straight to the order, batch, QC log or work order that caused it.

### 9.5 Product types, quality control and traceability

| Type | Example | Container | Fill method | Fill check | Label check |
| --- | --- | --- | --- | --- | --- |
| Liquid | Juice, oil | PET or glass bottle | Volume | Fill-level line | Position, wrap, barcode |
| Solid | Biscuits, soap | Box, wrapper | Count | Weight vs target | Front label, batch, expiry |
| Powder | Detergent, flour | Pouch, HDPE jar | Weight | Weight vs target | Print and seal |

At the QC station each unit is checked for fill, weight, seal, label and barcode. A pass goes to packaging; a fail goes to rework and is re-inspected; a second fail is scrapped and its cost logged. The station runs as an offline-capable PWA on a tablet: inspections recorded without network are queued in IndexedDB and synced when the connection returns.

A QR code on the final product card opens a trace page showing order, batch, machine path, QC results and rework history. If the reject rate crosses a set limit (for example 5%), the line pauses, the QC Inspector and Plant Manager are notified, and the rework load feeds cause attribution.

## 10. Database, API and Real-Time Design

### 10.1 MongoDB collections

The database has 20 collections. MongoDB was chosen over MySQL because liquid, solid and powder products need different fields without schema changes, and simulation runs and events map naturally to JSON.

| Group | Collection | Key fields | Notable features |
| --- | --- | --- | --- |
| A | lines | plantId, layout\[\], buffers, version | Optimistic concurrency |
| A | machines | lineId, type, speed, MTBF, MTTR | Compound index (lineId, type) |
| A | scenarios | lineId, config, version, parentId | Version tree |
| A | simulationRuns | scenarioId, seed, status, kpis{} | Status index for job dashboard |
| A | runEvents | runId, t, machineId, type | Time-series collection |
| A | bottleneckShifts | runId, from, to, cause, sourceRef | Polymorphic ref to batch, QC or work order |
| B | productionOrders | productId, qty, dueDate, status | Text index on order code |
| B | batches | orderId, sequence, start, end |  |
| B | inventoryItems | material, stock, reserved, reorderLevel | Updated only inside transactions |
| B | stockMovements | itemId, orderId, qty, type | Append-only ledger |
| B | predictions | runId, machineId, cause, leadTime |  |
| B | aiSuggestions | shiftId, fix, verified, gain |  |
| C | users | name, email, role, plantId | Unique email index |
| C | plants | name, location, shifts |  |
| C | products | type, container, fill{}, qcLimits{} | Mongoose discriminators |
| C | qcInspections | batchId, unitId, checks{}, result, clientId | clientId makes offline sync idempotent |
| C | workOrders | machineId, assignee, status, cause |  |
| C | notifications | userId, type, read | TTL index |
| C | reports | type, period, fileId | File in GridFS |
| C | auditLogs | userId, action, before, after | Cursor pagination, text search |

Sample product document: `{ name: "Mango Juice", type: "liquid", container: "Cylindrical PET bottle", volume: "500 ml", material: "PET plastic", price: 45 }` (price in INR).

### 10.2 Advanced MongoDB usage

- **Transactions:** stock reservation for an order, and QC scrap with its cost entry, run as multi-document ACID transactions on the Atlas replica set.
- **Aggregation pipelines:** OEE by shift with `$facet`, rolling 7-day OEE with `$setWindowFields`, reject Pareto with `$group` and `$sort`, run comparison with `$lookup`.
- **Change streams:** a breakdown event auto-creates a work order; collection changes are pushed to Socket.IO rooms.
- **Concurrency:** layouts and scenarios carry a version field; a stale save returns 409 and the UI offers merge or reload.
- **Indexing:** compound indexes on (lineId, t) and (plantId, status); index usage checked with `explain()` and documented.

### 10.3 REST API

About 90 versioned endpoints under `/api/v1`, documented in Swagger and tested with Jest and Supertest. All list endpoints share one convention: cursor pagination, filtering, sorting and search through query parameters, with a consistent error format.

| Resource group | Example endpoints |
| --- | --- |
| Auth and users | POST /auth/login, /auth/refresh, /auth/invite, /auth/reset · GET /users · DELETE /auth/sessions/:id |
| Plants, lines, machines | CRUD /plants, /lines, /machines · POST /lines/:id/import |
| Products and scenarios | CRUD /products, /scenarios · POST /scenarios/:id/clone |
| Simulations and analysis | POST /simulations · GET /simulations/:id · DELETE /simulations/:id (cancel) · GET /analysis/shifts |
| Intelligence | POST /optimiser/jobs · POST /ai/chat · POST /ai/suggestions/:id/verify |
| Planning and inventory | CRUD /orders · POST /orders/:id/schedule · /inventory · /stock-movements |
| Quality and maintenance | POST /qc/inspections · POST /qc/inspections/sync · GET /trace/:batchId · CRUD /work-orders |
| Reports and audit | POST /reports · GET /reports/:id/download · GET /audit |
| Platform | GET /health · GET /search?q= (command palette) |

### 10.4 Socket.IO events

Events are scoped to rooms per plant, per line and per user: `sim:progress`, `sim:tick` (machine states), `bottleneck:shift`, `prediction:alert`, `qc:rejectRate`, `inventory:lowStock`, `workorder:assigned`, `layout:locked`, `presence:join` / `presence:leave`.

## 11. UI/UX Design

FactoryFlow is designed as an industrial control room, not a generic admin panel: a dark graphite workspace, the 3D line as the hero, and one signature element, the live bottleneck timeline that shows the bottleneck moving between machines and why it moved.

### 11.1 Design direction

- **Theme:** industrial control room × digital twin × AI operations. Thin borders instead of shadows, panels with 4–6 px corners, a subtle grid texture only behind the 3D twin.
- **Typography:** a strong sans-serif (Space Grotesk or Inter) for headings and large numbers; a monospace (JetBrains Mono) only for data, machine IDs, run IDs, timestamps and status codes. Data labels never below 11 px.
- **Colour discipline:** orange appears only for the current bottleneck and alerts. The bottleneck machine glows softly rather than filling a large red card. One live indicator pulses; nothing else blinks.
- **Motion:** Numbers count up when a run updates; the timeline scrolls horizontally as simulated time advances; panel transitions with Framer Motion under 200 ms. Live glow signals the system is running: a pulsing halo on the LIVE indicator, a soft orange glow around the bottleneck machine in the twin and on its KPI tile, a glowing playhead on the timeline, and a brief flash on any value that just changed. Glow is tied to live data, so it stops when a run is paused or finished.
- **Themes:** A dark/light toggle sits in the top bar. Both themes share the same tokens (CSS variables switched by a data-theme attribute), the choice is saved per user in MongoDB and in localStorage, and the first visit follows the system setting. In light mode the glow becomes a tinted ring so it stays visible on white and on projectors.

### 11.2 Colour tokens

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| bg | #101112 | #F4F4F1 | App background |
| surface | #1B1D1F | #FFFFFF | Panels and cards |
| border | #2A2E31 | #E2E2DE | Panel borders and grid lines |
| text | #E8E8E8 | #151617 | Primary text |
| text-muted | #8A9196 | #5E666B | Labels, units, secondary text |
| bottleneck | #FF6B2C | #E8551A | Current bottleneck, alerts, glow |
| good | #D5FF55 | #4E7A00 | Within target, verified gain |
| cause-process | #8A9196 | #8A9196 | Normal processing |
| cause-rework | #B58CFF | #7C4DDB | Rework load |
| cause-changeover | #4FC3F7 | #0288D1 | Changeover |
| cause-breakdown | #FF4D6D | #D81B44 | Breakdown |

The three cause colours are the same everywhere: the timeline, the 3D twin, the AI insight card and every chart. A legend is always visible next to the timeline.

### 11.3 Command Center layout

The overview answers five questions in reading order:

1. **What is happening?** Top bar: plant, line, run ID, simulated time, live status.
2. **How is it performing?** Four large KPI numbers: throughput, OEE, current bottleneck, reject rate.
3. **Where is the problem?** The 3D line as the largest tile, bottleneck machine glowing.
4. **Why did it happen?** Full-width cause-coloured bottleneck timeline under the twin.
5. **What should I do?** AI insight card with the verified fix and its measured gain, plus a live event feed.

A narrow icon sidebar, a Ctrl+K command palette and a notification bell sit around this grid. The layout collapses to a single column on tablets.

### 11.4 Page personalities

| Page | Concept | Owner |
| --- | --- | --- |
| Command Center | KPIs, 3D twin, cause timeline, AI insight | Vruttika |
| 3D Factory | Full-screen twin, floating controls, machine inspector | Vruttika |
| Line Designer | Canvas with snap grid, palette of machines, presence avatars | Vruttika |
| Simulation Runs | Run console with live progress, compare up to three runs | Vruttika |
| Bottleneck Intelligence | Shift history, cause breakdown, links to source records | Vruttika |
| AI Analysis | Chat beside the run, verified vs rejected suggestions | Karthika |
| Orders and Schedule | Gantt board, drag to reschedule, changeover totals | Karthika |
| Inventory | Stock levels as fill bars, reservations, reorder list | Karthika |
| OEE Analytics | A × P × Q rings, rolling trend, reject Pareto | Karthika |
| QC Station | Tablet-first, large touch targets, offline badge | Kavyasri |
| Maintenance | Kanban of work orders, technician load | Kavyasri |
| Admin and Audit | Users, roles, sessions, searchable audit log with diffs | Kavyasri |

### 11.5 Role home screens

- **Plant Manager:** the full Command Center.
- **Operator:** their machine, its queue and the current run.
- **QC Inspector:** reject rate, inspection form and recent fails.
- **Maintenance Tech:** assigned work orders and machine health.
- **Admin:** users, invites, sessions and audit log.

### 11.6 Design system

Tokens for colour, spacing (4 px scale), radius and type live in one Tailwind config shared by all three members. Shared components (KPI tile, status chip, panel, data table, timeline, empty state) are built once in week 2. Every screen has designed loading (skeleton), empty and error states, keyboard focus styles and WCAG AA contrast.

## 12. Security, Observability and Non-Functional Requirements

**Security**

- Short-lived JWT access token with a rotating refresh token in an httpOnly, SameSite cookie; reuse of an old refresh token revokes the session family
- bcrypt password hashing; email-based invite and password reset with single-use, expiring tokens
- Role and plant checks on every route; plant scoping applied in a shared Mongoose query helper
- Zod input validation, helmet headers, CORS allow-list and rate limiting (stricter on auth routes)
- Audit log for every configuration change
- Secrets kept in environment variables, never in the repository

**Observability**

- pino structured logs with a request ID carried from React to Express to workers
- `/health` endpoint checking MongoDB, the job queue and the AI adapter
- Sentry for front-end and back-end errors

**Non-functional requirements**

| Attribute | Target |
| --- | --- |
| Performance | Smooth 3D rendering using instanced meshes; CRUD API responses under 300 ms (target) |
| Scalability | Stateless API; heavy runs offloaded to worker threads |
| Reliability | Seeded, repeatable runs; job retry; graceful cancel; idempotent offline sync |
| Usability | Responsive UI; role-specific home screens; command palette; English and Kannada labels on floor screens |
| Accessibility | WCAG AA contrast, keyboard navigation, focus states, colour never the only signal |
| Maintainability | Modular services; shared API contract and Zod schemas; ESLint and Prettier |
| Testability | Unit, integration and end-to-end tests in CI on every pull request |

## 13. Work Distribution and Timeline

Each member owns six modules end to end, so each is evaluated on React screens, Express APIs, MongoDB collections, real-time features and tests.

|  | K Vruttika | Karthika B | Kavyasri KM |
| --- | --- | --- | --- |
| Focus | Twin and Simulation | Intelligence and Planning | Platform, Quality and Operations |
| Modules | 01–06: line designer, 3D twin, simulation engine, job runner, scenarios, cause-attributed detection | 07–12: prediction, optimiser, verified AI, orders and scheduling, inventory, OEE analytics | 13–18: auth and users, product profiles, QC and traceability, maintenance, notifications, reports and audit |
| React screens | Command Center, designer canvas, 3D viewer, run console, scenario compare, bottleneck timeline | AI chat panel, optimiser wizard, order board and Gantt, inventory pages, OEE dashboard | Login and invite flows, admin console, product forms, QC station (PWA), maintenance Kanban, notification centre |
| Express APIs | /lines, /machines, /scenarios, /simulations, /analysis | /orders, /inventory, /optimiser, /ai, /analytics | /auth, /users, /plants, /products, /qc, /work-orders, /reports, /audit |
| Collections | lines, machines, scenarios, simulationRuns, runEvents, bottleneckShifts | productionOrders, batches, inventoryItems, stockMovements, predictions, aiSuggestions | users, plants, products, qcInspections, workOrders, notifications, reports, auditLogs |
| MERN showcase | Optimistic concurrency, presence, worker jobs, time-series collection | Multi-document transactions, aggregation pipelines, optimistic UI updates | Refresh-token rotation, offline PWA sync, TTL index, cursor pagination and search |
| Socket events | sim:progress, sim:tick, bottleneck:shift, layout:locked | prediction:alert, inventory:lowStock | qc:rejectRate, workorder:assigned, presence |

**Shared by all three:** API contract and schema reviews, the design system and shared components, the command palette, the demo seed script, tests for own modules, CI/CD and deployment, documentation.

**Timeline principles:** the first two weeks fix the schema, API contract and design tokens so all three members can build in parallel. A mock simulation event stream is released in week 5, so detection and the dashboard do not wait for the full engine. Tests run in CI from week 2; weeks 13–15 add evaluation experiments, load tests and the usability study rather than starting testing.

## 14. Evaluation Plan

Research metrics are measured against ground truth that we control: the simulator injects known bottlenecks and causes, so the system's answer can be checked against what was injected.

**Ground-truth method**

- Generate scenario sets where the true bottleneck and cause are known by construction, for example slowing M3 by 30%, forcing a breakdown on M2 at t = 2 h, raising the label reject rate at M4 to drive rework, or adding a product changeover mid-shift.
- Run each scenario across many seeds and compare detected shifts and attributed causes with the injected ones.

| Area | Metric | Compared against / method |
| --- | --- | --- |
| Detection | Bottleneck detection accuracy | Utilisation method vs Active Period Method vs ours, on injected scenarios |
| Attribution | Cause attribution accuracy (precision and recall per cause) | Scenarios with known injected causes |
| AI | Suggestion success rate | Unverified vs verified suggestions |
| Prediction (Phase 2) | Accuracy and alert lead time | No-prediction baseline |
| Optimisation (Phase 2) | Throughput and profit per hour | Before vs after optimisation |
| Software | Unit and integration coverage | Jest + Supertest with mongodb-memory-server, target ≥ 70% on backend |
| Software | End-to-end role journeys | Playwright tests for each of the five roles |
| Software | Transaction and sync correctness | Concurrent reservation tests; offline QC sync replayed twice without duplicates |
| Software | Load and usability | Concurrent simulation jobs; API latency under load; SUS survey with 10+ users |

## 15. Expected Outcomes, Future Scope and Conclusion

**Expected outcomes**

- Deployed MERN application with five roles and 18 modules (16 MVP, 2 Phase 2)
- Live 3D digital twin driven by a stochastic simulation engine
- Cause-attributed, record-linked bottleneck timeline as the dashboard's signature element
- AI fixes verified by simulation, and bottleneck prediction with measured lead time
- End-to-end planning, transactional inventory, offline-capable QC and maintenance workflows
- OEE dashboards, scheduled reports, a full audit trail and a documented design system with dark and light themes

**Future scope**

- Connect real machine sensors through MQTT / IoT gateways
- Support multiple lines and plants with cross-line scheduling
- Camera-based label inspection using computer vision
- Breakdown prediction from sensor data
- Native mobile app for operators and technicians

**Conclusion**

FactoryFlow integrates planning, simulation, quality, inventory and maintenance in one MERN web application. It finds the bottleneck, explains why it shifted, links the cause to its source record, and only shows suggestions that re-simulation has verified. Each of the three members owns six modules end to end, with a distinct MERN showcase (concurrency and real-time, transactions and aggregations, security and offline sync), so every member's work covers React, Express, MongoDB, real-time features and testing.

## References

1. C. Roser, M. Nakano, M. Tanaka, "A Practical Bottleneck Detection Method," Winter Simulation Conference, 2001.
2. C. Roser, M. Nakano, M. Tanaka, "Shifting Bottleneck Detection," Winter Simulation Conference, 2002.
3. S. Biller, J. Li, S. P. Marin, S. M. Meerkov, L. Zhang, "Bottlenecks in Bernoulli Serial Lines With Rework," IEEE Trans. Automation Science and Engineering, vol. 7, no. 2, 2010.
4. M. Subramaniyan et al., "A data-driven algorithm to predict throughput bottlenecks in a production system based on active periods of the machines," Computers & Industrial Engineering, vol. 125, 2018.
5. C. Roser, M. Subramaniyan, A. Skoogh, B. Johansson, "An Enhanced Data-Driven Algorithm for Shifting Bottleneck Detection," APMS, IFIP AICT, vol. 630, 2021.
6. L. Ragazzini, E. Negri, L. Fumagalli, M. Macchi, "Digital Twin-based bottleneck prediction for improved production control," Computers & Industrial Engineering, 2024.
7. J. Chen, J.-Q. Wang, X.-Y. Du, "Shifting bottleneck-driven TOCh for solving product mix problems," Int. J. Production Research, vol. 59, no. 18, 2021.
8. "Data-driven approach for diagnostic analysis of dynamic bottlenecks in serial manufacturing systems," arXiv:2306.16120, 2023.
9. S. Nakajima, Introduction to TPM: Total Productive Maintenance, Productivity Press, 1988 (OEE definition).

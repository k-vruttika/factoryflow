import { z } from 'zod';
import {
  acceptInviteSchema,
  createWorkOrderSchema,
  moveWorkOrderSchema,
  notificationListQuerySchema,
  analyticsQuerySchema,
  auditListQuerySchema,
  createOptimiserJobSchema,
  optimiserJobListQuerySchema,
  createProductionLogSchema,
  createReportSchema,
  productionDraftQuerySchema,
  productionLogListQuerySchema,
  reportListQuerySchema,
  updateProductionLogSchema,
  reportBreakdownSchema,
  updateWorkOrderSchema,
  workOrderListQuerySchema,
  inspectionInputSchema,
  inspectionListQuerySchema,
  qcBatchesQuerySchema,
  syncInspectionsSchema,
  adjustmentSchema,
  createItemSchema,
  createOrderSchema,
  itemListQuerySchema,
  moveBatchSchema,
  movementListQuerySchema,
  orderListQuerySchema,
  receiptSchema,
  resequenceSchema,
  scheduleOrderSchema,
  simulateScheduleSchema,
  updateItemSchema,
  updateOrderSchema,
  latestAnalysisQuerySchema,
  runBottleneckSchema,
  shiftListQuerySchema,
  bottleneckShiftSchema,
  authResponseSchema,
  createPlantSchema,
  errorResponseSchema,
  forgotPasswordSchema,
  healthResponseSchema,
  inviteInfoSchema,
  inviteSchema,
  loginSchema,
  plantListQuerySchema,
  plantSchema,
  resetPasswordSchema,
  sessionSchema,
  updateMeSchema,
  updatePlantSchema,
  updateUserSchema,
  userListQuerySchema,
  userSchema,
  IMPORT_COLUMNS,
  PRODUCT_IMAGE_TYPES,
  createLineSchema,
  createMachineSchema,
  createProductSchema,
  importQuerySchema,
  importReportSchema,
  lineListQuerySchema,
  lineSchema,
  lineSummarySchema,
  lineOverviewSchema,
  machineListQuerySchema,
  machineSchema,
  productListQuerySchema,
  productSchema,
  saveLineSchema,
  updateMachineSchema,
  updateProductSchema,
  SIM_LIMITS,
  cloneScenarioSchema,
  createScenarioSchema,
  createSimulationSchema,
  runEventSchema,
  runEventsQuerySchema,
  scenarioListQuerySchema,
  scenarioSchema,
  simulationListQuerySchema,
  simulationRunSchema,
  simulationRunSummarySchema,
  updateScenarioSchema,
  aiChatQuerySchema,
  aiChatSchema,
  aiConversationSchema,
  aiSuggestionSchema,
  createSuggestionsSchema,
  suggestionListQuerySchema,
  searchQuerySchema,
  predictionModelQuerySchema,
  trainPredictionSchema,
} from '@factoryflow/shared';
import { REFRESH_COOKIE } from './services/sessions.js';

/** OpenAPI 3.1 uses JSON Schema 2020-12, which is what Zod emits. */
function schema(zodSchema, io = 'output') {
  const json = z.toJSONSchema(zodSchema, { io, unrepresentable: 'any' });
  delete json.$schema;
  return json;
}

const components = {
  schemas: {
    Error: schema(errorResponseSchema),
    User: schema(userSchema),
    Plant: schema(plantSchema),
    Session: schema(sessionSchema),
    AuthResponse: schema(authResponseSchema),
    InviteInfo: schema(inviteInfoSchema),
    Health: schema(healthResponseSchema),
    Line: schema(lineSchema),
    LineSummary: schema(lineSummarySchema),
    LineOverview: schema(lineOverviewSchema),
    Machine: schema(machineSchema),
    Product: schema(productSchema),
    ImportReport: schema(importReportSchema),
    Scenario: schema(scenarioSchema),
    SimulationRun: schema(simulationRunSchema),
    SimulationRunSummary: schema(simulationRunSummarySchema),
    RunEvent: schema(runEventSchema),
    BottleneckShift: schema(bottleneckShiftSchema),
    RunBottleneck: schema(runBottleneckSchema),
    AiSuggestion: schema(aiSuggestionSchema),
    AiConversation: schema(aiConversationSchema),
    RunAnalysis: {
      type: 'object',
      properties: {
        run: { $ref: '#/components/schemas/SimulationRun' },
        stations: { type: 'array', items: { type: 'object' } },
        bottleneck: { $ref: '#/components/schemas/RunBottleneck' },
        shifts: { type: 'array', items: { $ref: '#/components/schemas/BottleneckShift' } },
        shiftsTruncated: { type: 'boolean' },
      },
    },
  },
  securitySchemes: {
    bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    refreshCookie: { type: 'apiKey', in: 'cookie', name: REFRESH_COOKIE },
  },
};

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (s) => ({ content: { 'application/json': { schema: s } } });
const ok = (description, s) => (s ? { description, ...json(s) } : { description });
const err = (description) => ({ description, ...json(ref('Error')) });

/** The list envelope from listResponseSchema, with the item as a component $ref. */
const listOf = (name) => ({
  type: 'object',
  properties: {
    data: { type: 'array', items: ref(name) },
    nextCursor: { type: ['string', 'null'] },
  },
  required: ['data', 'nextCursor'],
});

/** Query parameters from a Zod object schema. */
function queryParams(zodObject) {
  const json = schema(zodObject, 'input');
  const required = new Set(json.required ?? []);
  return Object.entries(json.properties).map(([name, s]) => ({
    name,
    in: 'query',
    required: required.has(name),
    schema: s,
  }));
}
const pathParam = (name, description) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string' },
});
const body = (zodSchema) => ({ required: true, ...json(schema(zodSchema, 'input')) });

const bearer = [{ bearer: [] }];

/** Compact operation builder for the planning and inventory routes. */
function op(tag, summary, opts = {}) {
  const {
    description,
    path = [],
    query,
    requestBody,
    status = 200,
    okText = 'OK',
    errors = {},
  } = opts;
  return {
    tags: [tag],
    summary,
    ...(description && { description }),
    security: bearer,
    parameters: [...path.map(([n, d]) => pathParam(n, d)), ...(query ? queryParams(query) : [])],
    ...(requestBody && { requestBody: body(requestBody) }),
    responses: {
      [status]: ok(okText, { type: 'object' }),
      ...Object.fromEntries(Object.entries(errors).map(([code, text]) => [code, err(text)])),
      ...common,
    },
  };
}

function aiPaths() {
  const id = [['id', 'Suggestion id']];
  const nf = { 404: 'Not found' };
  return {
    '/ai/chat': {
      get: op('AI', 'Your conversation about a run', {
        query: aiChatQuerySchema,
        description: 'Messages of the signed-in user about this run, and which AI answers.',
        errors: nf,
      }),
      post: op('AI', 'Ask about a finished run (streamed)', {
        requestBody: aiChatSchema,
        okText:
          'text/event-stream: meta {runId, ai}, delta {text} per chunk, done {user, message} or error {code, message}',
        description:
          'Grounded in the run: KPIs with 95% intervals, machines, bottleneck shares and the longest cause-attributed shifts. Rate limited per user (AI_RATE_LIMIT_MAX).',
        errors: { ...nf, 409: 'The run has not finished' },
      }),
      delete: op('AI', 'Clear your conversation about a run', {
        query: aiChatQuerySchema,
        status: 204,
      }),
    },
    '/ai/suggestions': {
      get: op('AI', 'AI fix suggestions', {
        query: suggestionListQuerySchema,
        description: 'Cursor pagination; filter by run, line or status.',
      }),
      post: op('AI', 'Propose fixes for a run', {
        requestBody: createSuggestionsSchema,
        status: 201,
        description:
          'Needs runSimulations. Fixes for the shift cause given, or the run biggest disruption. A fix may only change fields that address the cause, within realistic bounds; others are returned in dropped with the reasons. Gains are unknown until verified.',
        errors: { ...nf, 409: 'The run has not finished', 502: 'The AI provider failed' },
      }),
    },
    '/predictions/models': {
      get: op('Prediction', 'The line prediction model', {
        query: predictionModelQuerySchema,
        description:
          'The newest model with its hold-out metrics (machine and cause accuracy against the no-prediction baseline, alert precision, shifts warned, mean lead time), and how many finished runs it can learn from.',
        errors: { 404: 'Line not found' },
      }),
      post: op('Prediction', 'Train the line prediction model now', {
        requestBody: trainPredictionSchema,
        status: 201,
        description:
          'Needs runSimulations. TensorFlow.js in a worker thread on the line finished runs (25% held out); the network is stored in GridFS. The Agenda job prediction.retrain does this nightly for lines with new runs.',
        errors: { 404: 'Line not found', 409: 'Too few finished runs, or already training' },
      }),
    },
    '/predictions/runs/{id}': {
      get: op('Prediction', 'Predictions and early warnings for a finished run', {
        path: [['id', 'Run id']],
        description:
          'Per minute: the machine predicted to be the bottleneck HORIZON minutes ahead, with probability and cause; alerts checked against what happened (lead time). Stored per run and model; prediction:alert goes to the plant when a run finishes.',
        errors: { 404: 'Run or model not found', 409: 'Run not finished, or different machines' },
      }),
    },
    '/search': {
      get: op('Platform', 'Search records (command palette)', {
        query: searchQuerySchema,
        description:
          'Machines, batches, orders, products, scenarios and work orders in your plant scope, at most five of each; each type only for roles that can open its page. Items: { type, id, label, detail, path }.',
      }),
    },
    '/ai/suggestions/{id}': {
      get: op('AI', 'One suggestion', { path: id, errors: nf }),
    },
    '/ai/suggestions/{id}/verify': {
      post: op('AI', 'Verify a fix by re-simulation', {
        path: id,
        status: 202,
        description:
          'Needs runSimulations. Queues a verification run with the base run seed, replications and shift length. When it ends the fix is verified (95% interval of the paired throughput gain above zero) or rejected and kept; ai:suggestion goes to the plant.',
        errors: { ...nf, 409: 'Already verifying, verified, rejected or applied' },
      }),
    },
    '/ai/suggestions/{id}/apply': {
      post: op('AI', 'Apply a verified fix as a new scenario', {
        path: id,
        description:
          'Needs approveChanges. Creates a child scenario of the run scenario with the verified config. Audited.',
        errors: { ...nf, 409: 'Not verified, or already applied' },
      }),
    },
  };
}

function planningPaths() {
  const id = [['id', 'Id']];
  const lineId = [['lineId', 'Line id']];
  const v409 = { 409: 'Stale version (details.current) or not allowed in this state' };
  const manage = 'Needs manageOrders.';
  const nf = { 404: 'Not found' };
  return {
    '/orders': {
      get: op('Orders', 'List production orders', {
        query: orderListQuerySchema,
        description: 'Cursor pagination; q searches the code and product.',
      }),
      post: op('Orders', 'Create an order', {
        requestBody: createOrderSchema,
        status: 201,
        description: manage + ' Code PO-YYYY-NNNN per plant. Audited.',
        errors: { 400: 'Validation error or unknown product' },
      }),
    },
    '/orders/{id}': {
      get: op('Orders', 'One order with its batches', { path: id, errors: nf }),
      patch: op('Orders', 'Edit a draft order', {
        path: id,
        requestBody: updateOrderSchema,
        description: manage + ' Carries the version. Audited.',
        errors: { ...nf, ...v409 },
      }),
      delete: op('Orders', 'Delete a draft order without reservations', {
        path: id,
        status: 204,
        errors: { ...nf, ...v409 },
      }),
    },
    '/orders/{id}/schedule': {
      post: op('Orders', 'Schedule an order on a line', {
        path: id,
        requestBody: scheduleOrderSchema,
        description: manage + ' Appends one batch to the line schedule.',
        errors: { ...nf, ...v409 },
      }),
      delete: op('Orders', 'Take an order off its line (back to draft)', {
        path: id,
        description: 'Releases reserved packaging.',
        errors: { ...nf, ...v409 },
      }),
    },
    '/orders/{id}/reserve': {
      post: op('Orders', 'Reserve all packaging of an order, or none', {
        path: id,
        description:
          manage +
          ' One multi-document transaction: a shortage of any item reserves nothing; the 409 lists details.shortages.',
        errors: { ...nf, 409: 'Shortage, already reserved, or no packaging set up' },
      }),
    },
    '/orders/{id}/release': {
      post: op('Orders', 'Release reserved packaging', { path: id, errors: { ...nf, ...v409 } }),
    },
    '/orders/{id}/complete': {
      post: op('Orders', 'Complete an order: consume its packaging', {
        path: id,
        errors: { ...nf, ...v409 },
      }),
    },
    '/orders/{id}/cancel': {
      post: op('Orders', 'Cancel an order (releases packaging, removes its batch)', {
        path: id,
        errors: { ...nf, ...v409 },
      }),
    },
    '/schedules/{lineId}': {
      get: op('Schedules', 'A line schedule with timed batches', {
        path: lineId,
        description:
          'Times from the line throughput (latest run, else the slowest machine) and the longest machine changeovers.',
        errors: nf,
      }),
    },
    '/schedules/{lineId}/move': {
      post: op('Schedules', 'Move a batch (drag to reschedule)', {
        path: lineId,
        requestBody: moveBatchSchema,
        description: manage + ' Audited; emits schedule:updated.',
        errors: { ...nf, ...v409 },
      }),
    },
    '/schedules/{lineId}/resequence': {
      post: op('Schedules', 'Re-sequence to cut changeover time', {
        path: lineId,
        requestBody: resequenceSchema,
        description:
          'Groups products and product types without making more orders late. Returns the schedule and the totals before.',
        errors: { ...nf, ...v409 },
      }),
    },
    '/schedules/{lineId}/simulate': {
      post: op('Schedules', 'Simulate the schedule', {
        path: lineId,
        requestBody: simulateScheduleSchema,
        status: 201,
        description:
          'Needs runSimulations. Updates the line Production schedule scenario with the batches and queues a run; changeover shifts link to their batch.',
        errors: { ...nf, 409: 'Empty schedule' },
      }),
    },
    '/inventory': {
      get: op('Inventory', 'List packaging items', {
        query: itemListQuerySchema,
        description: 'low=true: available (stock minus reserved) at or below the reorder level.',
      }),
      post: op('Inventory', 'Add an item', {
        requestBody: createItemSchema,
        status: 201,
        description: manage + ' Opening stock is a receipt in the ledger. Audited.',
        errors: { 400: 'Validation error', 409: 'SKU taken' },
      }),
    },
    '/inventory/reorder-list': {
      get: op('Inventory', 'Items to reorder with suggested quantity and cost'),
    },
    '/inventory/{id}': {
      get: op('Inventory', 'One item', { path: id, errors: nf }),
      patch: op('Inventory', 'Edit an item (not its stock)', {
        path: id,
        requestBody: updateItemSchema,
        errors: { ...nf, ...v409 },
      }),
      delete: op('Inventory', 'Delete an item without reservations', {
        path: id,
        status: 204,
        errors: { ...nf, ...v409 },
      }),
    },
    '/inventory/{id}/receipts': {
      post: op('Inventory', 'Receive stock', {
        path: id,
        requestBody: receiptSchema,
        status: 201,
        errors: nf,
      }),
    },
    '/inventory/{id}/adjustments': {
      post: op('Inventory', 'Adjust stock (count, damage)', {
        path: id,
        requestBody: adjustmentSchema,
        status: 201,
        errors: { ...nf, 409: 'Below what is reserved' },
      }),
    },
    '/qc/batches': {
      get: op('Quality', 'Batches the QC station can inspect', {
        query: qcBatchesQuerySchema,
        description:
          'Planned batches and those finished in the last two weeks, with the product QC limits and checks so the station can judge units offline, and the current reject rate.',
      }),
    },
    '/qc/inspections': {
      get: op('Quality', 'List inspections', { query: inspectionListQuerySchema }),
      post: op('Quality', 'Record one inspection', {
        requestBody: inspectionInputSchema,
        status: 201,
        description:
          'Needs recordQc. The server decides the result from the product QC limits and the unit history: pass, rework on the first fail, scrap on the second (its sale value logged as scrap cost). Inspection and batch counters in one transaction. A repeated clientId returns 200 with status duplicate. Above a 5% reject rate (last 50, at least 20 units) the batch goes on QC hold and qc:rejectRate is emitted.',
        errors: { ...nf, 409: 'Unit already passed or scrapped, or batch cancelled' },
      }),
    },
    '/qc/inspections/sync': {
      post: op('Quality', 'Sync an offline queue', {
        requestBody: syncInspectionsSchema,
        description:
          'Up to 200 inspections, applied in inspectedAt order, each on its own. Results per clientId: created, duplicate (already synced) or rejected (with the reason).',
      }),
    },
    '/qc/batches/{batchId}/release-hold': {
      post: op('Quality', 'Release a QC hold', {
        path: [['batchId', 'Batch id']],
        description: manage + ' Audited.',
        errors: { ...nf, 409: 'Not on hold' },
      }),
    },
    '/trace/{batchId}': {
      get: op('Quality', 'Trace a batch (the QR code page)', {
        path: [['batchId', 'Batch id']],
        description:
          'Order, product, line and machine path, QC summary, units with their rework history (latest 500), packaging consumed (ledger) and simulated bottleneck shifts that point at the batch.',
        errors: nf,
      }),
    },
    '/work-orders': {
      get: op('Maintenance', 'List work orders', {
        query: workOrderListQuerySchema,
        description:
          'Needs handleMaintenance. board=true: open, assigned and in progress, plus done in the last 7 days.',
      }),
      post: op('Maintenance', 'Create a work order', {
        requestBody: createWorkOrderSchema,
        status: 201,
        errors: { 400: 'Unknown machine, or the assignee is not a technician of this plant' },
      }),
    },
    '/work-orders/{id}': {
      get: op('Maintenance', 'One work order with its history', { path: id, errors: nf }),
      patch: op('Maintenance', 'Edit title, description, priority or due date', {
        path: id,
        requestBody: updateWorkOrderSchema,
        errors: { ...nf, ...v409 },
      }),
    },
    '/work-orders/{id}/move': {
      post: op('Maintenance', 'Move on the board (status, technician, resolution)', {
        path: id,
        requestBody: moveWorkOrderSchema,
        description:
          'Carries the version. Moves follow WORK_ORDER_MOVES; assigned and later need a technician, done needs a resolution. In progress puts the machine in maintenance; done (or a cancelled breakdown) brings it back running, records breakdown downtime and a preventive service date. A new technician gets workorder:assigned and a notification.',
        errors: {
          ...nf,
          400: 'Not a technician of this plant',
          409: 'Stale version or move not allowed',
        },
      }),
    },
    '/maintenance/machines': {
      get: op('Maintenance', 'Machines with their live status'),
    },
    '/maintenance/machines/{id}/breakdown': {
      post: op('Maintenance', 'Report a machine down', {
        path: id,
        requestBody: reportBreakdownSchema,
        status: 202,
        description:
          'Anyone with dashboards. Audited. A change-stream listener then opens one breakdown work order (critical) and alerts technicians and plant managers, by email too.',
        errors: { ...nf, 409: 'Already down' },
      }),
    },
    '/maintenance/technicians': {
      get: op('Maintenance', 'Technicians of the plant with their open work'),
    },
    '/maintenance/preventive': {
      get: op('Maintenance', 'Preventive plan: interval, last service and next due per machine', {
        description:
          'Interval = 0.8 × MTBF in operating hours over the plant operating hours a day (from its shifts, 16 h without), at least a day.',
      }),
    },
    '/maintenance/preventive/plan': {
      post: op('Maintenance', 'Open the preventive work orders due within a day', {
        status: 201,
        description: 'The daily job does the same. One open preventive work order per machine.',
      }),
    },
    '/notifications': {
      get: op('Notifications', 'Your notifications', {
        query: notificationListQuerySchema,
        description: 'Newest first, with unread counts by severity. Deleted after 30 days (TTL).',
      }),
    },
    '/notifications/unread-count': {
      get: op('Notifications', 'Your unread notifications by severity'),
    },
    '/notifications/{id}/read': {
      post: op('Notifications', 'Mark one read', { path: id, errors: nf }),
    },
    '/notifications/read-all': {
      post: op('Notifications', 'Mark all read'),
    },
    '/stock-movements': {
      get: op('Inventory', 'The stock ledger (append-only)', { query: movementListQuerySchema }),
    },
    '/production-logs': {
      get: op('Analytics', 'Shift production logs', {
        query: productionLogListQuerySchema,
        description: 'Anyone with dashboards. Cursor pagination; from/to are plant-local days.',
      }),
      post: op('Analytics', 'Log what a line made in one shift', {
        requestBody: createProductionLogSchema,
        status: 201,
        description:
          'Admin, plant manager or operator. Planned time comes from the plant shift, the ideal rate from the slowest machine; availability, performance, quality and OEE are derived. Audited; production:logged goes to the plant.',
        errors: {
          400: 'Unknown shift, not started yet, or more downtime than the shift',
          404: 'Line not found',
          409: 'Shift already logged (details.current)',
        },
      }),
    },
    '/production-logs/draft': {
      get: op('Analytics', 'Prefill for a shift log', {
        query: productionDraftQuerySchema,
        description:
          'Breakdown downtime from work orders overlapping the shift, rejects by failed QC check, the product of the batch that ran, and the existing log if there is one.',
        errors: { 404: 'Line not found' },
      }),
    },
    '/production-logs/{id}': {
      patch: op('Analytics', 'Correct a shift log', {
        path: id,
        requestBody: updateProductionLogSchema,
        description: 'Carries the version. Audited with the before/after diff.',
        errors: { ...nf, 409: 'Stale version (details.current)' },
      }),
    },
    '/analytics/oee': {
      get: op('Analytics', 'OEE of a period', {
        query: analyticsQuerySchema,
        description:
          'One aggregation ($facet): totals, by shift, by line ($lookup), by day with the rolling 7-day OEE ($setWindowFields), downtime by reason, reject Pareto with running share, OEE distribution ($bucket), the five lowest shifts; plus the previous period and the 85% target.',
      }),
    },
    '/reports': {
      get: op('Reports', 'Generated reports', { query: reportListQuerySchema }),
      post: op('Reports', 'Generate a report (PDF or Excel)', {
        requestBody: createReportSchema,
        status: 201,
        description:
          'OEE and quality, or maintenance, over a period. The file is stored in GridFS.',
        errors: { 400: 'Unknown line or period too long' },
      }),
    },
    '/reports/weekly/send': {
      post: op('Reports', 'Send the weekly report now', {
        description:
          'Needs manageOrders. The Agenda job reports.weekly does this on Mondays 02:30 UTC: the OEE report of last week as PDF and Excel to every active plant manager.',
      }),
    },
    '/reports/{id}/download': {
      get: op('Reports', 'Download a report file', {
        path: id,
        okText: 'The file (application/pdf or the Excel type)',
        errors: nf,
      }),
    },
    '/audit': {
      get: op('Audit', 'The audit log', {
        query: auditListQuerySchema,
        description:
          'Needs viewAudit. Newest first, cursor pagination; filters by action, entity type, user and days; q is a text search over summaries and actions. Admins see every plant, plant managers their own.',
      }),
    },
    '/audit/facets': {
      get: op('Audit', 'Actions, entity types and people in the audit log (for filters)'),
    },
    '/optimiser/jobs': {
      get: op('Optimiser', 'Optimisations of the plant, newest first', {
        query: optimiserJobListQuerySchema,
        description: 'Needs runSimulations.',
      }),
      post: op('Optimiser', 'Start a cost-aware optimisation of a scenario', {
        requestBody: createOptimiserJobSchema,
        status: 201,
        description:
          'Needs runSimulations. A genetic algorithm over the speed of the chosen machines (up to maxSpeedUpPct faster) and the buffer in front of them, scored on profit per hour: good units × unit price − scrapped units × scrap cost − extra speed × speedCostPaise − buffer places × bufferCostPaise (paise per hour). Runs in a worker thread, one at a time per API process; each generation is appended to history and sent as optimiser:progress. The best is then re-checked against the scenario on 10 fresh paired seeds (95% interval).',
        errors: {
          400: 'Unknown machine, nothing to optimise, or no unit price',
          404: 'Scenario not found',
        },
      }),
    },
    '/optimiser/jobs/{id}': {
      get: op('Optimiser', 'One optimisation with its generations and result', {
        path: id,
        errors: nf,
      }),
    },
    '/optimiser/jobs/{id}/cancel': {
      post: op('Optimiser', 'Cancel a queued or running optimisation', {
        path: id,
        errors: { ...nf, 409: 'Already finished' },
      }),
    },
    '/optimiser/jobs/{id}/apply': {
      post: op('Optimiser', 'Apply the best configuration as a new scenario', {
        path: id,
        status: 201,
        description:
          'Needs approveChanges. Only when the re-check proved a profit gain. Creates a child scenario; audited (scenario.create, optimiser.apply) in one transaction.',
        errors: { ...nf, 409: 'Not finished, no proven gain, or already applied' },
      }),
    },
  };
}
const obj = (key, name) => ({ type: 'object', properties: { [key]: ref(name) } });
const lineVersion = {
  type: 'object',
  properties: { id: { type: 'string' }, version: { type: 'integer' } },
};
const binaryImage = Object.fromEntries(
  PRODUCT_IMAGE_TYPES.map((t) => [t, { schema: { type: 'string', format: 'binary' } }]),
);
const common = {
  401: err('Not signed in, or the session ended'),
  403: err('Role lacks the permission'),
  429: err('Rate limited'),
};
const perm = (p) => `Requires permission \`${p}\` (SYNOPSIS 6.1).`;

const paths = {
  '/health': {
    get: {
      tags: ['Platform'],
      summary: 'API and database health',
      security: [],
      responses: { 200: ok('Healthy', ref('Health')), 503: ok('Degraded', ref('Health')) },
    },
  },

  // ---- auth ----
  '/auth/login': {
    post: {
      tags: ['Auth'],
      summary: 'Sign in with email and password',
      description: `Sets the rotating refresh token in the httpOnly \`${REFRESH_COOKIE}\` cookie.`,
      security: [],
      requestBody: body(loginSchema),
      responses: {
        200: ok('Signed in', ref('AuthResponse')),
        400: err('Validation error'),
        401: err('INVALID_CREDENTIALS'),
        403: err('Account deactivated'),
        429: common[429],
      },
    },
  },
  '/auth/refresh': {
    post: {
      tags: ['Auth'],
      summary: 'Rotate the refresh token and get a new access token',
      description:
        'Each refresh token works once. Presenting a rotated token again is treated as theft: ' +
        'the whole session (token family) is revoked and TOKEN_REUSED is returned.',
      security: [{ refreshCookie: [] }],
      responses: {
        200: ok('New access token; cookie rotated', ref('AuthResponse')),
        401: err('No, expired or reused refresh token (TOKEN_REUSED)'),
        429: common[429],
      },
    },
  },
  '/auth/logout': {
    post: {
      tags: ['Auth'],
      summary: 'End the current session',
      security: [{ refreshCookie: [] }],
      responses: { 204: ok('Signed out; cookie cleared') },
    },
  },
  '/auth/me': {
    get: {
      tags: ['Auth'],
      summary: 'The signed-in user',
      security: bearer,
      responses: {
        200: ok('Current user', { type: 'object', properties: { user: ref('User') } }),
        401: common[401],
      },
    },
    patch: {
      tags: ['Auth'],
      summary: 'Update your own name or theme preference',
      security: bearer,
      requestBody: body(updateMeSchema),
      responses: {
        200: ok('Updated', { type: 'object', properties: { user: ref('User') } }),
        400: err('Validation error'),
        401: common[401],
      },
    },
  },
  '/auth/sessions': {
    get: {
      tags: ['Auth'],
      summary: 'Your active sessions',
      security: bearer,
      responses: {
        200: ok('Sessions, most recently used first', {
          type: 'object',
          properties: { data: { type: 'array', items: ref('Session') } },
        }),
        401: common[401],
      },
    },
    delete: {
      tags: ['Auth'],
      summary: 'Sign out every other session',
      security: bearer,
      responses: { 204: ok('Other sessions revoked'), 401: common[401] },
    },
  },
  '/auth/sessions/{id}': {
    delete: {
      tags: ['Auth'],
      summary: 'Remote logout: revoke one of your sessions',
      security: bearer,
      parameters: [pathParam('id', 'Session id (refresh-token family)')],
      responses: { 204: ok('Revoked'), 401: common[401], 404: err('Not one of your sessions') },
    },
  },
  '/auth/invite': {
    post: {
      tags: ['Auth'],
      summary: 'Invite a user by email',
      description: `${perm('manageUsers')} Re-inviting a pending user replaces the old link.`,
      security: bearer,
      requestBody: body(inviteSchema),
      responses: {
        201: ok('Invited', {
          type: 'object',
          properties: {
            user: ref('User'),
            emailSent: { type: 'boolean' },
            expiresAt: { type: 'string', format: 'date-time' },
          },
        }),
        ...common,
        404: err('Plant not found'),
        409: err('A user with this email already exists'),
      },
    },
  },
  '/auth/invites/{token}': {
    get: {
      tags: ['Auth'],
      summary: 'Look up an invite link before accepting it',
      security: [],
      parameters: [pathParam('token', 'Token from the invite link')],
      responses: {
        200: ok('Invite details', ref('InviteInfo')),
        400: err('INVALID_TOKEN'),
        429: common[429],
      },
    },
  },
  '/auth/accept-invite': {
    post: {
      tags: ['Auth'],
      summary: 'Accept an invite, set a password and sign in',
      security: [],
      requestBody: body(acceptInviteSchema),
      responses: {
        201: ok('Account active and signed in', ref('AuthResponse')),
        400: err('Validation error or INVALID_TOKEN'),
        429: common[429],
      },
    },
  },
  '/auth/forgot-password': {
    post: {
      tags: ['Auth'],
      summary: 'Email a password reset link',
      description: 'Always 202, so the response does not reveal whether the email exists.',
      security: [],
      requestBody: body(forgotPasswordSchema),
      responses: { 202: ok('Accepted'), 400: err('Validation error'), 429: common[429] },
    },
  },
  '/auth/reset-password': {
    post: {
      tags: ['Auth'],
      summary: 'Set a new password with a reset token',
      description: 'The token works once. Every session of the user is signed out.',
      security: [],
      requestBody: body(resetPasswordSchema),
      responses: {
        204: ok('Password changed'),
        400: err('Validation error or INVALID_TOKEN'),
        429: common[429],
      },
    },
  },

  // ---- users ----
  '/users': {
    get: {
      tags: ['Users'],
      summary: 'List users',
      description: `${perm('manageUsers')} Cursor pagination; q searches name and email.`,
      security: bearer,
      parameters: queryParams(userListQuerySchema),
      responses: { 200: ok('A page of users', listOf('User')), 400: err('Bad query'), ...common },
    },
  },
  '/users/{id}': {
    get: {
      tags: ['Users'],
      summary: 'Get a user',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'User id')],
      responses: {
        200: ok('User', { type: 'object', properties: { user: ref('User') } }),
        ...common,
        404: err('Not found'),
      },
    },
    patch: {
      tags: ['Users'],
      summary: 'Change name, role, plant or status',
      description: `${perm('manageUsers')} Writes an audit entry. Deactivating revokes all sessions.`,
      security: bearer,
      parameters: [pathParam('id', 'User id')],
      requestBody: body(updateUserSchema),
      responses: {
        200: ok('Updated', { type: 'object', properties: { user: ref('User') } }),
        ...common,
        404: err('Not found'),
        409: err('Cannot change your own role/status, or reactivate a pending invite'),
      },
    },
    delete: {
      tags: ['Users'],
      summary: 'Deactivate a user (soft delete)',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'User id')],
      responses: {
        200: ok('Deactivated', { type: 'object', properties: { user: ref('User') } }),
        ...common,
        404: err('Not found'),
        409: err('Cannot deactivate yourself'),
      },
    },
  },

  // ---- plants ----
  '/plants': {
    get: {
      tags: ['Plants'],
      summary: 'List plants',
      description: 'Admins see all plants; everyone else sees only their own.',
      security: bearer,
      parameters: queryParams(plantListQuerySchema),
      responses: { 200: ok('A page of plants', listOf('Plant')), ...common },
    },
    post: {
      tags: ['Plants'],
      summary: 'Create a plant',
      description: perm('manageUsers'),
      security: bearer,
      requestBody: body(createPlantSchema),
      responses: {
        201: ok('Created', { type: 'object', properties: { plant: ref('Plant') } }),
        ...common,
        409: err('Name or code taken'),
      },
    },
  },
  '/plants/{id}': {
    get: {
      tags: ['Plants'],
      summary: 'Get a plant',
      description: 'Another plant than your own returns 404.',
      security: bearer,
      parameters: [pathParam('id', 'Plant id')],
      responses: {
        200: ok('Plant', { type: 'object', properties: { plant: ref('Plant') } }),
        ...common,
        404: err('Not found or not in your plant'),
      },
    },
    patch: {
      tags: ['Plants'],
      summary: 'Update a plant',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'Plant id')],
      requestBody: body(updatePlantSchema),
      responses: {
        200: ok('Updated', { type: 'object', properties: { plant: ref('Plant') } }),
        ...common,
        404: err('Not found'),
        409: err('Name or code taken'),
      },
    },
    delete: {
      tags: ['Plants'],
      summary: 'Delete a plant with no users',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'Plant id')],
      responses: {
        204: ok('Deleted'),
        ...common,
        404: err('Not found'),
        409: err('Plant still has users'),
      },
    },
  },

  // ---- lines ----
  '/lines': {
    get: {
      tags: ['Lines'],
      summary: 'List lines with their machines in flow order and the last editor',
      description: 'Plant-scoped. q searches the name.',
      security: bearer,
      parameters: queryParams(lineListQuerySchema),
      responses: {
        200: ok('A page of lines', listOf('LineSummary')),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Lines'],
      summary: 'Create an empty line (version 1)',
      description: `${perm('designLines')} Admins may pass plantId.`,
      security: bearer,
      requestBody: body(createLineSchema),
      responses: {
        201: ok('Created', obj('line', 'Line')),
        ...common,
        409: err('A line with this name exists in the plant'),
      },
    },
  },
  '/lines/overview': {
    get: {
      tags: ['Lines'],
      summary:
        'Compact status of every line: state, open work orders, latest throughput and bottleneck',
      description:
        'Plant-scoped, ordered by name. Status is down when a machine is down, degraded when one ' +
        'is in maintenance. Throughput and bottleneck come from the latest finished run.',
      security: bearer,
      responses: {
        200: ok('One row per line', {
          type: 'object',
          properties: { data: { type: 'array', items: ref('LineOverview') } },
        }),
        ...common,
      },
    },
  },
  '/lines/{id}': {
    get: {
      tags: ['Lines'],
      summary: 'Get a line with layout, buffers and machines',
      security: bearer,
      parameters: [pathParam('id', 'Line id')],
      responses: {
        200: ok('Line', obj('line', 'Line')),
        ...common,
        404: err('Not found or not in your plant'),
      },
    },
    put: {
      tags: ['Lines'],
      summary: 'Save the whole design (Line Designer autosave)',
      description:
        `${perm('designLines')} Optimistic concurrency: send the \`version\` you loaded. ` +
        'On success the version is incremented. If the line changed since, nothing is saved ' +
        'and the 409 carries the current line in `error.details.current`. Machines are created, ' +
        'updated and deleted to match `machines` (node id = machine id). A node feeds at most ' +
        'one next step and connections may not loop.',
      security: bearer,
      parameters: [pathParam('id', 'Line id')],
      requestBody: body(saveLineSchema),
      responses: {
        200: ok('Saved', obj('line', 'Line')),
        400: err('Invalid design (details list each problem with its path)'),
        ...common,
        404: err('Not found'),
        409: err('Stale version (details.current is the current line) or duplicate name'),
      },
    },
    delete: {
      tags: ['Lines'],
      summary: 'Delete a line and its machines',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Line id')],
      responses: { 204: ok('Deleted'), ...common, 404: err('Not found') },
    },
  },
  '/lines/{id}/import': {
    post: {
      tags: ['Lines'],
      summary: 'Import machines from CSV: validate, then commit',
      description:
        `${perm('designLines')} Body is the CSV as \`text/csv\`. Columns: ` +
        `${IMPORT_COLUMNS.map((c) => `\`${c}\``).join(', ')} (code and type required; empty ` +
        'cells use the type defaults; cycle_time is seconds, like `normal(2.5, 0.3)` or `1.2`). ' +
        '`mode=validate` (default) returns a per-row report and writes nothing. ' +
        '`mode=commit&version=N` saves only when every row is valid: existing codes are updated, ' +
        'new codes are added and chained after the end of the flow.',
      security: bearer,
      parameters: [pathParam('id', 'Line id'), ...queryParams(importQuerySchema)],
      requestBody: {
        required: true,
        content: {
          'text/csv': {
            schema: { type: 'string' },
            example: `${IMPORT_COLUMNS.join(',')}\nM01,Rinser,rinser,60,"normal(1, 0.1)",900,15,10,30,0.5`,
          },
        },
      },
      responses: {
        200: ok('Report (and on commit the saved line)', {
          type: 'object',
          properties: { report: ref('ImportReport'), line: ref('Line') },
        }),
        400: err('Bad header, empty file, or (commit) rows with errors: details is the report'),
        ...common,
        404: err('Line not found'),
        409: err('Stale version on commit'),
        415: err('Body is not text/csv'),
      },
    },
  },

  // ---- machines ----
  '/machines': {
    get: {
      tags: ['Machines'],
      summary: 'List machines',
      description: 'Plant-scoped. Filter by lineId and type; q searches code and name.',
      security: bearer,
      parameters: queryParams(machineListQuerySchema),
      responses: {
        200: ok('A page of machines', listOf('Machine')),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Machines'],
      summary: 'Add a machine to a line',
      description:
        `${perm('designLines')} Placed at x/y, or right of everything; code defaults to the ` +
        'next free M-number. Increments the line version.',
      security: bearer,
      requestBody: body(createMachineSchema),
      responses: {
        201: ok('Created', {
          type: 'object',
          properties: { machine: ref('Machine'), line: lineVersion },
        }),
        400: err('Validation error, e.g. duplicate code'),
        ...common,
        404: err('Line not found'),
      },
    },
  },
  '/machines/{id}': {
    get: {
      tags: ['Machines'],
      summary: 'Get a machine',
      security: bearer,
      parameters: [pathParam('id', 'Machine id')],
      responses: {
        200: ok('Machine', obj('machine', 'Machine')),
        ...common,
        404: err('Not found'),
      },
    },
    patch: {
      tags: ['Machines'],
      summary: 'Edit machine parameters',
      description: `${perm('designLines')} Increments the line version.`,
      security: bearer,
      parameters: [pathParam('id', 'Machine id')],
      requestBody: body(updateMachineSchema),
      responses: {
        200: ok('Updated', {
          type: 'object',
          properties: { machine: ref('Machine'), line: lineVersion },
        }),
        400: err('Validation error'),
        ...common,
        404: err('Not found'),
      },
    },
    delete: {
      tags: ['Machines'],
      summary: 'Remove a machine from its line',
      description: `${perm('designLines')} Its neighbours are reconnected. Increments the line version.`,
      security: bearer,
      parameters: [pathParam('id', 'Machine id')],
      responses: {
        200: ok('Removed', { type: 'object', properties: { line: lineVersion } }),
        ...common,
        404: err('Not found'),
      },
    },
  },

  // ---- products ----
  '/products': {
    get: {
      tags: ['Products'],
      summary: 'List products',
      description: 'Plant-scoped. Filter by type and container; q searches name and SKU.',
      security: bearer,
      parameters: queryParams(productListQuerySchema),
      responses: {
        200: ok('A page of products', listOf('Product')),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Products'],
      summary: 'Create a liquid, solid or powder product',
      description:
        `${perm('designLines')} The body is discriminated by \`type\`: each type has its own ` +
        'containers, fill fields and QC limits. Price is integer paise (₹1 = 100 paise).',
      security: bearer,
      requestBody: body(createProductSchema),
      responses: {
        201: ok('Created', obj('product', 'Product')),
        400: err('Validation error'),
        ...common,
        409: err('SKU taken in this plant'),
      },
    },
  },
  '/products/{id}': {
    get: {
      tags: ['Products'],
      summary: 'Get a product',
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: {
        200: ok('Product', obj('product', 'Product')),
        ...common,
        404: err('Not found'),
      },
    },
    put: {
      tags: ['Products'],
      summary: 'Replace the fields of a product (the type cannot change)',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      requestBody: body(updateProductSchema),
      responses: {
        200: ok('Updated', obj('product', 'Product')),
        400: err('Validation error or type change'),
        ...common,
        404: err('Not found'),
        409: err('SKU taken'),
      },
    },
    delete: {
      tags: ['Products'],
      summary: 'Delete a product and its image',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: { 204: ok('Deleted'), ...common, 404: err('Not found') },
    },
  },
  '/products/{id}/image': {
    get: {
      tags: ['Products'],
      summary: 'Download the product image (stored in GridFS)',
      description: 'Sends an ETag; a matching If-None-Match returns 304.',
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: {
        200: { description: 'The image', content: binaryImage },
        304: ok('Not modified'),
        ...common,
        404: err('No such product, or it has no image'),
      },
    },
    put: {
      tags: ['Products'],
      summary: 'Upload or replace the product image',
      description:
        `${perm('designLines')} Raw request body: PNG, JPEG or WebP, at most 2 MB. ` +
        'The bytes must match the Content-Type.',
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      requestBody: { required: true, content: binaryImage },
      responses: {
        200: ok('Uploaded', obj('product', 'Product')),
        400: err('Bytes do not match the content type'),
        ...common,
        404: err('Not found'),
        413: err('Larger than 2 MB'),
        415: err('Not PNG, JPEG or WebP'),
      },
    },
    delete: {
      tags: ['Products'],
      summary: 'Remove the product image',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: {
        200: ok('Removed', obj('product', 'Product')),
        ...common,
        404: err('Not found'),
      },
    },
  },

  // ---- scenarios ----
  '/scenarios': {
    get: {
      tags: ['Scenarios'],
      summary: 'List scenarios',
      description: 'Plant-scoped. Filter by lineId; q searches the name.',
      security: bearer,
      parameters: queryParams(scenarioListQuerySchema),
      responses: {
        200: ok('A page of scenarios', listOf('Scenario')),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Scenarios'],
      summary: 'Create a scenario from a line',
      description:
        `${perm('runSimulations')} Without \`config\`, the line is snapshotted as it is now: ` +
        'machines in flow order, the capacity of the buffer in front of each machine (2 when ' +
        'there is none) and a rework route from every QC inspection to the machine before it. ' +
        'The line must be one connected flow.',
      security: bearer,
      requestBody: body(createScenarioSchema),
      responses: {
        201: ok('Created (version 1)', obj('scenario', 'Scenario')),
        400: err('Validation error, or the line is not one connected flow'),
        ...common,
        404: err('Line not found'),
        409: err('A scenario with this name exists on the line'),
      },
    },
  },
  '/scenarios/{id}': {
    get: {
      tags: ['Scenarios'],
      summary: 'Get a scenario with its config and edit history',
      security: bearer,
      parameters: [pathParam('id', 'Scenario id')],
      responses: {
        200: ok('Scenario', obj('scenario', 'Scenario')),
        ...common,
        404: err('Not found or not in your plant'),
      },
    },
    put: {
      tags: ['Scenarios'],
      summary: 'Save a scenario',
      description:
        `${perm('runSimulations')} Optimistic concurrency: send the \`version\` you loaded. ` +
        'On success the version is incremented and a history entry lists what changed. ' +
        'A stale version saves nothing and the 409 carries the current scenario in ' +
        '`error.details.current`.',
      security: bearer,
      parameters: [pathParam('id', 'Scenario id')],
      requestBody: body(updateScenarioSchema),
      responses: {
        200: ok('Saved', obj('scenario', 'Scenario')),
        400: err('Validation error'),
        ...common,
        404: err('Not found'),
        409: err('Stale version (details.current) or duplicate name'),
      },
    },
    delete: {
      tags: ['Scenarios'],
      summary: 'Delete a scenario and its runs',
      description:
        `${perm('runSimulations')} Refused while one of its runs is queued or running. ` +
        'Clones of it move up to its parent.',
      security: bearer,
      parameters: [pathParam('id', 'Scenario id')],
      responses: {
        204: ok('Deleted'),
        ...common,
        404: err('Not found'),
        409: err('A run is queued or running'),
      },
    },
  },
  '/scenarios/{id}/clone': {
    post: {
      tags: ['Scenarios'],
      summary: 'Clone a scenario (a child version)',
      description:
        `${perm('runSimulations')} The clone copies the config, starts at version 1 and has ` +
        '`parentId` set to the source, so scenarios form a version tree. The default name is ' +
        '"<name> (copy)".',
      security: bearer,
      parameters: [pathParam('id', 'Scenario id')],
      requestBody: body(cloneScenarioSchema),
      responses: {
        201: ok('Cloned', obj('scenario', 'Scenario')),
        400: err('Validation error'),
        ...common,
        404: err('Not found'),
        409: err('Name taken on the line'),
      },
    },
  },

  // ---- simulations ----
  '/simulations': {
    get: {
      tags: ['Simulations'],
      summary: 'List simulation runs, newest first',
      description:
        'Plant-scoped. Filter by scenarioId, lineId and status; q searches the scenario name.',
      security: bearer,
      parameters: queryParams(simulationListQuerySchema),
      responses: {
        200: ok(
          'A page of runs (without config and per-machine results)',
          listOf('SimulationRunSummary'),
        ),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Simulations'],
      summary: 'Queue a simulation run',
      description:
        `${perm('runSimulations')} Saves the run as queued with a copy of the scenario config ` +
        'and adds an Agenda job; a worker thread runs the replications (each with its own seed ' +
        'derived from `seed`) and stores KPIs with 95% confidence intervals. Up to ' +
        `${SIM_LIMITS.maxReplications} replications of ${SIM_LIMITS.minShiftMinutes}-` +
        `${SIM_LIMITS.maxShiftMinutes} minutes. The same scenario, seed, replications and shift ` +
        'always give the same results. Sending an `idempotencyKey` used before returns that ' +
        'run (200) instead of queuing another. Poll GET /simulations/{id} for progress.',
      security: bearer,
      requestBody: body(createSimulationSchema),
      responses: {
        201: ok('Queued', obj('simulation', 'SimulationRun')),
        200: ok('Already queued with this idempotency key', obj('simulation', 'SimulationRun')),
        400: err('Validation error'),
        ...common,
        404: err('Scenario not found'),
        503: err('The job queue is not running'),
      },
    },
  },
  '/simulations/{id}': {
    get: {
      tags: ['Simulations'],
      summary: 'Get a run: status, progress, KPIs with confidence intervals',
      security: bearer,
      parameters: [pathParam('id', 'Run id')],
      responses: {
        200: ok('Run', obj('simulation', 'SimulationRun')),
        ...common,
        404: err('Not found or not in your plant'),
      },
    },
    delete: {
      tags: ['Simulations'],
      summary: 'Cancel a queued or running run',
      description:
        `${perm('runSimulations')} The run is kept with status \`cancelled\`; a running worker ` +
        'is stopped.',
      security: bearer,
      parameters: [pathParam('id', 'Run id')],
      responses: {
        200: ok('Cancelled', obj('simulation', 'SimulationRun')),
        ...common,
        404: err('Not found'),
        409: err('The run already finished'),
      },
    },
  },
  '/simulations/{id}/retry': {
    post: {
      tags: ['Simulations'],
      summary: 'Retry a failed or cancelled run',
      description:
        `${perm('runSimulations')} Queues a new attempt with the same config and seed (so the ` +
        'same results). Failed attempts are also retried automatically twice with backoff when ' +
        'the failure was not caused by the input.',
      security: bearer,
      parameters: [pathParam('id', 'Run id')],
      responses: {
        202: ok('Queued again', obj('simulation', 'SimulationRun')),
        ...common,
        404: err('Not found'),
        409: err('The run is not failed or cancelled'),
        503: err('The job queue is not running'),
      },
    },
  },
  '/simulations/{id}/events': {
    get: {
      tags: ['Simulations'],
      summary: 'Events of the stored replication (time-series)',
      description:
        'Replication 0 of a finished run: a `sample` per machine per simulated minute (seconds ' +
        'per state, queue average and max, output) and the incidents `breakdown`, `repair`, ' +
        '`changeover` and `rework`. `t` is in simulated seconds.',
      security: bearer,
      parameters: [pathParam('id', 'Run id'), ...queryParams(runEventsQuerySchema)],
      responses: {
        200: ok('Events in time order', {
          type: 'object',
          properties: { data: { type: 'array', items: ref('RunEvent') } },
        }),
        400: err('Bad query'),
        ...common,
        404: err('Run not found'),
      },
    },
  },

  // ---- orders and schedules (module 10), inventory (module 11) ----
  ...planningPaths(),
  ...aiPaths(),

  // ---- analysis (module 06) ----
  '/analysis/shifts': {
    get: {
      tags: ['Analysis'],
      summary: 'Bottleneck shift records',
      description:
        'One record per change of bottleneck machine in the stored replication of each run, ' +
        'with its cause (share of the new bottleneck’s active time) and a polymorphic source ' +
        '(the machine or the product behind it). Cursor pagination; `q` searches the summary ' +
        'and scenario name; `machineId` is the machine the bottleneck moved to.',
      security: bearer,
      parameters: queryParams(shiftListQuerySchema),
      responses: {
        200: ok('A page of shifts', {
          type: 'object',
          properties: {
            data: { type: 'array', items: ref('BottleneckShift') },
            nextCursor: { type: ['string', 'null'] },
          },
        }),
        400: err('Bad query'),
        ...common,
      },
    },
  },
  '/analysis/shifts/{id}': {
    get: {
      tags: ['Analysis'],
      summary: 'One shift with its source record populated',
      security: bearer,
      parameters: [pathParam('id', 'Shift id')],
      responses: {
        200: ok('The shift', { type: 'object', properties: { shift: ref('BottleneckShift') } }),
        ...common,
        404: err('Shift not found'),
      },
    },
  },
  '/analysis/runs/{id}': {
    get: {
      tags: ['Analysis'],
      summary: 'Bottleneck analysis of a run',
      description:
        'Active Period Method on replication 0: bottleneck intervals with their causes, ' +
        'per-machine bottleneck share (with a 95% interval over all replications and how ' +
        'often each machine was the primary bottleneck) and the shift records (first 500).',
      security: bearer,
      parameters: [pathParam('id', 'Run id')],
      responses: {
        200: ok('The analysis', ref('RunAnalysis')),
        ...common,
        404: err('Run not found'),
      },
    },
  },
  '/analysis/runs/{id}/playback': {
    get: {
      tags: ['Analysis'],
      summary: 'Per-minute frames of a run for the 3D twin',
      description:
        'Replication 0 of a run: for every machine (in flow order) the dominant state, average ' +
        'queue and units passed per bucket (`bucketSec`, 60 s), the same shape as the live ' +
        '`sim:tick` event, plus the incidents (breakdown, repair, changeover, rework) in time order.',
      security: bearer,
      parameters: [pathParam('id', 'Run id')],
      responses: { 200: ok('Frames and incidents'), ...common, 404: err('Run not found') },
    },
  },
  '/analysis/runs/{id}/flow': {
    get: {
      tags: ['Analysis'],
      summary: 'Unit flow of a finished run: counters over time, packing and unit journeys',
      description:
        'Replication 0 of a run. Per machine (flow order) the cumulative units in, out, ' +
        'rejected, reworked, scrapped and the WIP at the end of each bucket (`bucketSec`, 60 s); ' +
        'cumulative cases packed; per product the pack size, good units, cases (= floor(good / ' +
        'packSize)) and units in the open case; and the journeys (enter, start, pass, reject, ' +
        'rework, scrap, pack) of every 20th unit, capped at 30 000 events (`units.truncated`). ' +
        'Runs from before unit flow are simulated again (deterministic) and stored. Live runs ' +
        'send the same data to the line room as `sim:flow` chunks of one simulated hour.',
      security: bearer,
      parameters: [pathParam('id', 'Run id')],
      responses: {
        200: ok('The unit flow'),
        ...common,
        404: err('Run not found or not finished'),
      },
    },
  },
  '/analysis/latest': {
    get: {
      tags: ['Analysis'],
      summary: 'Bottleneck analysis of the latest finished run',
      security: bearer,
      parameters: queryParams(latestAnalysisQuerySchema),
      responses: {
        200: ok('The analysis', ref('RunAnalysis')),
        ...common,
        404: err('No finished run yet'),
      },
    },
  },

  // ---- docs ----
  '/openapi.json': {
    get: {
      tags: ['Platform'],
      summary: 'This OpenAPI document',
      security: [],
      responses: { 200: ok('OpenAPI 3.1 JSON') },
    },
  },
};

export function buildOpenApiSpec({ version }) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'FactoryFlow API',
      version,
      description:
        'Errors always use `{ error: { code, message, details } }`. ' +
        'Lists use cursor pagination: pass `nextCursor` back as `?cursor=`.',
    },
    servers: [{ url: '/api/v1' }],
    security: bearer,
    tags: [
      { name: 'Auth' },
      { name: 'Users' },
      { name: 'Plants' },
      { name: 'Lines' },
      { name: 'Machines' },
      { name: 'Products' },
      { name: 'Scenarios' },
      { name: 'Simulations' },
      { name: 'Analysis' },
      { name: 'Orders' },
      { name: 'Schedules' },
      { name: 'Inventory' },
      { name: 'Quality' },
      { name: 'Maintenance' },
      { name: 'Notifications' },
      { name: 'Analytics' },
      { name: 'Reports' },
      { name: 'Audit' },
      { name: 'Optimiser' },
      { name: 'AI' },
      { name: 'Prediction' },
      { name: 'Platform' },
    ],
    paths,
    components,
  };
}

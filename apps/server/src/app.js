import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { requestLogger } from './middleware/request-id.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createRateLimiters } from './middleware/rate-limit.js';
import { createHealthRouter } from './routes/health.js';
import { AUTH_MOUNT, createAuthRouter } from './routes/auth.js';
import { USERS_MOUNT, createUsersRouter } from './routes/users.js';
import { PLANTS_MOUNT, createPlantsRouter } from './routes/plants.js';
import { LINES_MOUNT, createLinesRouter } from './routes/lines.js';
import { MACHINES_MOUNT, createMachinesRouter } from './routes/machines.js';
import { PRODUCTS_MOUNT, createProductsRouter } from './routes/products.js';
import { SCENARIOS_MOUNT, createScenariosRouter } from './routes/scenarios.js';
import { SIMULATIONS_MOUNT, createSimulationsRouter } from './routes/simulations.js';
import { ANALYSIS_MOUNT, createAnalysisRouter } from './routes/analysis.js';
import { ORDERS_MOUNT, createOrdersRouter } from './routes/orders.js';
import { QC_MOUNT, TRACE_MOUNT, createQcRouter, createTraceRouter } from './routes/qc.js';
import {
  MAINTENANCE_MOUNT,
  NOTIFICATIONS_MOUNT,
  WORK_ORDERS_MOUNT,
  createMaintenanceRouter,
  createNotificationsRouter,
  createWorkOrdersRouter,
} from './routes/maintenance.js';
import { configureNotifier } from './services/notify.js';
import { configureReports } from './services/reports.js';
import { configureOptimiser } from './services/optimiser.js';
import { OPTIMISER_MOUNT, createOptimiserRouter } from './routes/optimiser.js';
import {
  ANALYTICS_MOUNT,
  AUDIT_MOUNT,
  PRODUCTION_LOGS_MOUNT,
  REPORTS_MOUNT,
  createAnalyticsRouter,
  createAuditRouter,
  createProductionLogsRouter,
  createReportsRouter,
} from './routes/analytics.js';
import { SCHEDULES_MOUNT, createSchedulesRouter } from './routes/schedules.js';
import {
  INVENTORY_MOUNT,
  STOCK_MOVEMENTS_MOUNT,
  createInventoryRouter,
  createStockMovementsRouter,
} from './routes/inventory.js';
import { createJobQueue } from './jobs/queue.js';
import { AI_MOUNT, createAiRouter } from './routes/ai.js';
import { SEARCH_MOUNT, createSearchRouter } from './routes/search.js';
import { PREDICTIONS_MOUNT, createPredictionsRouter } from './routes/predictions.js';
import { createAiAdapter } from './services/ai/adapters.js';
import { createDocsRouter } from './routes/docs.js';
import { buildOpenApiSpec } from './openapi.js';
import { createMailer } from './services/mailer.js';
import { clientApp } from './lib/client-app.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CLIENT_DIST = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'client',
  'dist',
);
import { version } from './version.js';

export const API_PREFIX = '/api/v1';

/**
 * Build the Express app. Takes validated config and a pino logger; does not touch the network.
 * `mailer` can be injected (tests capture invite and reset links this way). `jobs` is the
 * simulation job queue; the caller starts it once the database is connected.
 */
export function createApp({
  config,
  logger,
  mailer = createMailer(config, logger),
  jobs = createJobQueue({ config, logger }),
  ai = createAiAdapter(config),
}) {
  // Alerts (module 17) email through this app's mailer and link to APP_URL.
  configureNotifier({ mailer, config, logger });
  configureReports({ mailer, config, logger });
  configureOptimiser({ logger, config });
  const app = express();
  app.disable('x-powered-by');
  if (config.TRUST_PROXY > 0) app.set('trust proxy', config.TRUST_PROXY);

  app.use(requestLogger(logger));
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Requests without an Origin header (curl, server-to-server) are not browser CORS requests.
        callback(null, !origin || config.CORS_ORIGINS.includes(origin));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: config.BODY_LIMIT }));
  app.use(cookieParser());

  const limiters = createRateLimiters(config);
  app.use(API_PREFIX, limiters.api);
  app.use(API_PREFIX, createHealthRouter({ jobs, ai }));
  app.use(
    API_PREFIX,
    createDocsRouter({ spec: buildOpenApiSpec({ version }), serveUi: config.API_DOCS }),
  );
  app.use(`${API_PREFIX}${AUTH_MOUNT}`, createAuthRouter({ config, mailer, limiters }));
  app.use(`${API_PREFIX}${USERS_MOUNT}`, createUsersRouter({ config }));
  app.use(`${API_PREFIX}${PLANTS_MOUNT}`, createPlantsRouter({ config }));
  app.use(`${API_PREFIX}${LINES_MOUNT}`, createLinesRouter({ config }));
  app.use(`${API_PREFIX}${MACHINES_MOUNT}`, createMachinesRouter({ config }));
  app.use(`${API_PREFIX}${PRODUCTS_MOUNT}`, createProductsRouter({ config }));
  app.use(`${API_PREFIX}${SCENARIOS_MOUNT}`, createScenariosRouter({ config }));
  app.use(`${API_PREFIX}${SIMULATIONS_MOUNT}`, createSimulationsRouter({ config, jobs }));
  app.use(`${API_PREFIX}${ANALYSIS_MOUNT}`, createAnalysisRouter({ config }));
  app.use(`${API_PREFIX}${ORDERS_MOUNT}`, createOrdersRouter({ config }));
  app.use(`${API_PREFIX}${SCHEDULES_MOUNT}`, createSchedulesRouter({ config, jobs }));
  app.use(`${API_PREFIX}${INVENTORY_MOUNT}`, createInventoryRouter({ config }));
  app.use(`${API_PREFIX}${STOCK_MOVEMENTS_MOUNT}`, createStockMovementsRouter({ config }));
  app.use(`${API_PREFIX}${QC_MOUNT}`, createQcRouter({ config }));
  app.use(`${API_PREFIX}${TRACE_MOUNT}`, createTraceRouter({ config }));
  app.use(`${API_PREFIX}${WORK_ORDERS_MOUNT}`, createWorkOrdersRouter({ config }));
  app.use(`${API_PREFIX}${MAINTENANCE_MOUNT}`, createMaintenanceRouter({ config }));
  app.use(`${API_PREFIX}${NOTIFICATIONS_MOUNT}`, createNotificationsRouter({ config }));
  app.use(`${API_PREFIX}${PRODUCTION_LOGS_MOUNT}`, createProductionLogsRouter({ config }));
  app.use(`${API_PREFIX}${ANALYTICS_MOUNT}`, createAnalyticsRouter({ config }));
  app.use(`${API_PREFIX}${REPORTS_MOUNT}`, createReportsRouter({ config }));
  app.use(`${API_PREFIX}${AUDIT_MOUNT}`, createAuditRouter({ config }));
  app.use(`${API_PREFIX}${OPTIMISER_MOUNT}`, createOptimiserRouter({ config }));
  app.use(`${API_PREFIX}${PREDICTIONS_MOUNT}`, createPredictionsRouter({ config }));
  app.use(`${API_PREFIX}${SEARCH_MOUNT}`, createSearchRouter({ config }));
  app.use(`${API_PREFIX}${AI_MOUNT}`, createAiRouter({ config, jobs, ai, limiters }));

  // The built web client on the same origin (production, or CLIENT_DIST_DIR set).
  const clientDir =
    config.CLIENT_DIST_DIR ?? (config.NODE_ENV === 'production' ? DEFAULT_CLIENT_DIST : null);
  const client = clientDir ? clientApp(clientDir) : null;
  if (client) app.use(client.router);
  else if (clientDir) logger.warn({ clientDir }, 'No built client found; serving the API only');

  app.use(notFoundHandler);
  app.use(errorHandler);
  app.locals.jobs = jobs;
  app.locals.ai = ai;
  return app;
}

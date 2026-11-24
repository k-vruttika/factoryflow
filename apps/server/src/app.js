import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { requestLogger } from './middleware/request-id.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { healthRouter } from './routes/health.js';

/** Build the Express app. Takes validated config and a pino logger; does not touch the network. */
export function createApp({ config, logger }) {
  const app = express();
  app.disable('x-powered-by');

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

  app.use('/api/v1', healthRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

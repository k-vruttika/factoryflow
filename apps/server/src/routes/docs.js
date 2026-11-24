import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

export function createDocsRouter({ spec, serveUi }) {
  const router = Router();
  router.get('/openapi.json', (_req, res) => res.json(spec));
  if (serveUi) router.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { explorer: false }));
  return router;
}

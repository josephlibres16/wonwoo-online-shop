import express from 'express';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { adminRouter } from './modules/admin/routes.js';
import { catalogRouter } from './modules/catalog/routes.js';
import { healthRouter } from './modules/health/routes.js';
import { meRouter } from './modules/me/routes.js';

// Builds the Express app without listening, so it can also be used as a Vercel Function entry.
// Keep it stateless: no in-memory state between requests, no local disk.
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1', healthRouter);
  app.use('/api/v1', catalogRouter);
  app.use('/api/v1', meRouter);
  app.use('/api/v1', adminRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
export default app;

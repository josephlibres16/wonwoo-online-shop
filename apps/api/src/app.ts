import express from 'express';
import { getEnv } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { securityHeaders } from './middleware/securityHeaders.js';
import { addressesRouter } from './modules/addresses/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import { cartRouter } from './modules/cart/routes.js';
import { catalogRouter } from './modules/catalog/routes.js';
import { checkoutRouter } from './modules/checkout/routes.js';
import type { EmailSender } from './lib/email/sender.js';
import { jobsRouter } from './modules/jobs/routes.js';
import { healthRouter } from './modules/health/routes.js';
import { meRouter } from './modules/me/routes.js';
import { ordersRouter } from './modules/orders/routes.js';
import { psgcRouter } from './modules/psgc/routes.js';
import { signupRouter } from './modules/signup/routes.js';
import { siteRouter } from './modules/site/routes.js';

// Builds the Express app without listening, so it can also be used as a Vercel Function entry.
// Keep it stateless: no in-memory state between requests, no local disk.
export function createApp(opts: { emailSender?: EmailSender } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // How many proxies sit in front (Vercel: 1), so `req.ip` is the visitor for the IP rate limits.
  // 0 = none: X-Forwarded-For is ignored and cannot be used to dodge a limit.
  // Read per request, not at start-up: the environment is parsed lazily (and once).
  app.set('trust proxy', (_ip: string, hop: number) => hop < getEnv().TRUST_PROXY);
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1', healthRouter);
  app.use('/api/v1', catalogRouter);
  app.use('/api/v1', siteRouter);
  app.use('/api/v1', psgcRouter);
  app.use('/api/v1', signupRouter);
  app.use('/api/v1', meRouter);
  app.use('/api/v1', addressesRouter);
  app.use('/api/v1', cartRouter);
  app.use('/api/v1', checkoutRouter);
  app.use('/api/v1', ordersRouter);
  app.use('/api/v1', adminRouter);
  app.use('/api/v1', jobsRouter({ emailSender: opts.emailSender }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
export default app;

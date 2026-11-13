import { Router } from 'express';
import { healthResponseSchema } from '@wonwoo/shared';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json(healthResponseSchema.parse({ status: 'ok', time: new Date().toISOString() }));
});

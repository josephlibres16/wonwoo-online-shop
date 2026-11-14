import { Router, type RequestHandler } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { adminAuditLogRouter } from './auditLog.js';
import { adminCatalogRouter } from './catalogAdmin.js';
import { adminOwnerRouter } from './owner.js';
import { adminOrdersRouter } from './orders.js';
import { adminPaymentsRouter } from './payments.js';
import { adminProductsRouter } from './products.js';

// Everything under /admin/* needs a signed-in staff member or owner. Owner-only routes add
// `requireRole('owner')` themselves. Phase 9 adds orders, products, batches and settings here.
export const adminRouter = Router();

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

adminRouter.use('/admin', authenticate, requireRole('staff'), noStore);
adminRouter.use(adminPaymentsRouter);
adminRouter.use(adminOrdersRouter);
adminRouter.use(adminProductsRouter);
adminRouter.use(adminCatalogRouter);
adminRouter.use(adminOwnerRouter);
adminRouter.use(adminAuditLogRouter);

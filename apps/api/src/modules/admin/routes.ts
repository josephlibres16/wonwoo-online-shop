import { Router } from 'express';
import { authenticate, getAuth, requireRole } from '../../middleware/auth.js';

// Everything under /admin/* needs a signed-in staff member or owner. Later phases add their routes
// to this router; owner-only ones add `requireRole('owner')`.
export const adminRouter = Router();
adminRouter.use('/admin', authenticate, requireRole('staff'));

// Lets the web app (and tests) check what the guard lets through. Replaced by the real dashboard in phase 8.
adminRouter.get('/admin/ping', (req, res) => {
  res.json({ ok: true, role: getAuth(req).role });
});

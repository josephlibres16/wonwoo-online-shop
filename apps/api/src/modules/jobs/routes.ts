import { createHash, timingSafeEqual } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { getEnv } from '../../config/env.js';
import { serviceClient } from '../../db/serviceClient.js';
import { createEmailSender, type EmailSender } from '../../lib/email/sender.js';
import { sendQueuedEmails } from '../../lib/email/worker.js';
import { HttpError } from '../../middleware/errorHandler.js';

// Job routes (architecture §9 "Internal"): called by pg_cron through pg_net, never by a browser.
// Protected by a shared secret, not by user auth. The shop's other scheduled work (auto-cancel,
// reminders) runs inside Postgres and needs no route.

function sameSecret(given: string, expected: string): boolean {
  // Hash first so both buffers have the same length and the comparison takes constant time.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

const requireCronSecret: RequestHandler = (req, _res, next) => {
  const secret = getEnv().CRON_SECRET;
  if (!secret) return next(new HttpError(503, 'jobs_disabled', 'Job routes are not configured'));
  const given = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
  if (!sameSecret(given, secret))
    return next(new HttpError(401, 'unauthorized', 'Invalid job secret'));
  next();
};

export function jobsRouter(opts: { emailSender?: EmailSender } = {}) {
  const router = Router();
  router.use('/jobs', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const sendEmails: RequestHandler = async (_req, res, next) => {
    try {
      const db = serviceClient();
      const { data: allowed, error } = await db.rpc('check_rate_limit', {
        p_key: 'jobs:send-emails',
        p_window_seconds: 60,
        p_max: 30,
      });
      if (error) throw new Error(error.message);
      if (allowed !== true) throw new HttpError(429, 'rate_limited', 'Too many calls');

      const env = getEnv();
      const sender = opts.emailSender ?? createEmailSender();
      const summary = await sendQueuedEmails(db, sender, {
        siteUrl: env.PUBLIC_SITE_URL ?? 'http://localhost:5173',
        limit: 25,
      });
      res.json({ provider: sender.name, ...summary });
    } catch (e) {
      next(e);
    }
  };

  // GET as well as POST, so Vercel Cron (which only issues GET) could call it too.
  router.post('/jobs/send-emails', requireCronSecret, sendEmails);
  router.get('/jobs/send-emails', requireCronSecret, sendEmails);
  return router;
}

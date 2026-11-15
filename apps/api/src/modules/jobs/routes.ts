import { createHash, timingSafeEqual } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { serviceClient } from '../../db/serviceClient.js';
import { createEmailSender, type EmailSender } from '../../lib/email/sender.js';
import { sendQueuedEmails } from '../../lib/email/worker.js';
import { HttpError } from '../../middleware/errorHandler.js';

// Job routes (architecture §9 "Internal"): called by pg_cron through pg_net, never by a browser.
// Protected by a shared secret, not by user auth. The shop's other scheduled work (auto-cancel,
// reminders) runs inside Postgres and needs no route.

/** How long one send-emails call keeps starting sends. pg_cron calls it every 30 seconds. */
const SEND_SECONDS = 12;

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
      // As many as can start in SEND_SECONDS at the provider's rate (claim_emails caps it at 100),
      // so the call ends well inside pg_net's 20 s timeout and unsent rows are not leased for nothing.
      const perSecond = env.EMAIL_MAX_PER_SECOND;
      const summary = await sendQueuedEmails(db, sender, {
        siteUrl: env.PUBLIC_SITE_URL ?? 'http://localhost:5173',
        limit: Math.min(100, perSecond * SEND_SECONDS),
        perSecond,
      });
      res.json({ provider: sender.name, ...summary });
    } catch (e) {
      next(e);
    }
  };

  // Daily (pg_cron 'cleanup-files'): deletes uploads that never became a payment or a picture, and
  // receipt files past the retention period (security review U1, P2). The database lists the files;
  // they are removed through the Storage API so the stored bytes go too, then marked as deleted.
  const cleanupFiles: RequestHandler = async (_req, res, next) => {
    try {
      const db = serviceClient();
      const { data: allowed, error: limitError } = await db.rpc('check_rate_limit', {
        p_key: 'jobs:cleanup-files',
        p_window_seconds: 60,
        p_max: 6,
      });
      if (limitError) throw new Error(limitError.message);
      if (allowed !== true) throw new HttpError(429, 'rate_limited', 'Too many calls');

      const { data, error } = await db.rpc('files_to_delete', { p_limit: 200 });
      if (error) throw new Error(`files_to_delete failed: ${error.message}`);
      const files = z
        .array(
          z.object({ bucket: z.string(), path: z.string(), receipt_id: z.string().nullable() }),
        )
        .parse(data ?? []);

      const summary = { orphanUploads: 0, expiredReceipts: 0, failed: 0 };
      for (const bucket of ['receipts', 'media']) {
        const batch = files.filter((f) => f.bucket === bucket);
        if (batch.length === 0) continue;
        const { error: removeError } = await db.storage
          .from(bucket)
          .remove(batch.map((f) => f.path));
        if (removeError) {
          console.warn(`cleanup-files: could not delete from ${bucket}`, removeError.message);
          summary.failed += batch.length;
          continue;
        }
        const expired = batch.flatMap((f) => (f.receipt_id ? [f.receipt_id] : []));
        if (expired.length > 0) {
          const { error: markError } = await db.rpc('mark_receipt_files_deleted', {
            p_receipt_ids: expired,
          });
          if (markError) throw new Error(`mark_receipt_files_deleted failed: ${markError.message}`);
        }
        summary.expiredReceipts += expired.length;
        summary.orphanUploads += batch.length - expired.length;
      }
      res.json(summary);
    } catch (e) {
      next(e);
    }
  };
  router.post('/jobs/cleanup-files', requireCronSecret, cleanupFiles);
  router.get('/jobs/cleanup-files', requireCronSecret, cleanupFiles);

  // GET as well as POST, so Vercel Cron (which only issues GET) could call it too.
  router.post('/jobs/send-emails', requireCronSecret, sendEmails);
  router.get('/jobs/send-emails', requireCronSecret, sendEmails);
  return router;
}

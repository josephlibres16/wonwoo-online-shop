import { Router } from 'express';
import { meResponseSchema, updateProfileSchema } from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { authenticate, getAuth } from '../../middleware/auth.js';

export const meRouter = Router();

meRouter.get('/me', authenticate, (req, res) => {
  res.json(meResponseSchema.parse({ profile: getAuth(req).profile }));
});

// Name and mobile only. The schema is strict, so role / is_blocked / email in the body are rejected
// with a 400. This is the one write in phase 3; it is not a stock or money change, so it is a plain
// update (the audit trigger on profiles records it, crediting updated_by).
meRouter.patch('/me', authenticate, async (req, res) => {
  const { userId } = getAuth(req);
  const changes = parseRequest(updateProfileSchema, req.body);

  const { data, error } = await serviceClient()
    .from('profiles')
    .update({ ...changes, updated_by: userId })
    .eq('id', userId)
    .select('id, email, full_name, mobile, role, is_blocked, consent_at')
    .single();
  if (error) throw error;

  res.json(meResponseSchema.parse({ profile: data }));
});

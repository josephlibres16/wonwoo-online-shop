import { createClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { deleteAccountInputSchema, meResponseSchema, updateProfileSchema } from '@wonwoo/shared';
import { getEnv } from '../../config/env.js';
import { serviceClient } from '../../db/serviceClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { authenticate, getAuth } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';

export const meRouter = Router();

meRouter.get('/me', authenticate, (req, res) => {
  res.json(meResponseSchema.parse({ profile: getAuth(req).profile }));
});

// Name and mobile only. The schema is strict, so role / is_blocked / email in the body are rejected
// with a 400. This is the one write in phase 3; it is not a stock or money change, so it is a plain
// update (the audit trigger on profiles records it, crediting updated_by).
meRouter.patch('/me', authenticate, rateLimit(limits.profileUpdate), async (req, res) => {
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

// Account deletion (spec §17, Data Privacy Act). The password confirms it is the owner at the keyboard
// and not just someone holding a token. delete_account refuses while orders are open, anonymises the
// profile and addresses and keeps orders and payments without personal details; only then is the
// login removed. If removing the login fails, the profile is already marked deleted, so the account
// is locked out (authenticate refuses it) and the login can be removed by hand.
// Limited per account: without it, a stolen session could guess the password here at full speed.
meRouter.post('/me/delete', authenticate, rateLimit(limits.accountDelete), async (req, res) => {
  const { userId, profile } = getAuth(req);
  const { password } = parseRequest(deleteAccountInputSchema, req.body);
  if (!profile.email) throw new HttpError(403, 'forbidden', 'This account cannot be deleted');

  const env = getEnv();
  const verifier = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: passwordError } = await verifier.auth.signInWithPassword({
    email: profile.email,
    password,
  });
  if (passwordError) {
    if (passwordError.status && passwordError.status >= 500) throw passwordError;
    throw new HttpError(403, 'wrong_password', 'That password is not right.');
  }

  const service = serviceClient();
  const { error } = await service.rpc('delete_account', { p_user_id: userId });
  throwIfDbError(error);

  let removed = await service.auth.admin.deleteUser(userId);
  if (removed.error) removed = await service.auth.admin.deleteUser(userId);
  if (removed.error) console.error('account deleted, but the login could not be removed', userId);
  res.status(204).end();
});

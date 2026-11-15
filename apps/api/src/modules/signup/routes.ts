import { Router } from 'express';
import { z } from 'zod';
import { emailSchema } from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';

// Sign-up itself goes from the browser to Supabase Auth. This one call comes first (security review
// A2): Supabase Auth keeps the FIRST password when an address signs up twice before it is confirmed,
// so someone could sign up with another person's email and wait for them to confirm it. A pending,
// never-confirmed account for the address is thrown away here, and the sign-up that follows creates
// a fresh one with the new password. The answer is the same whatever happened, so it cannot be used
// to find out who is registered.
export const signupRouter = Router();

const prepareSchema = z.strictObject({ email: emailSchema });

signupRouter.post('/signups/prepare', rateLimit(limits.signupPrepare), async (req, res) => {
  const { email } = parseRequest(prepareSchema, req.body);
  const { error } = await serviceClient().rpc('discard_unconfirmed_signup', { p_email: email });
  throwIfDbError(error);
  res.status(204).end();
});

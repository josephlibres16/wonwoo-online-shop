import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { emailSchema } from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { enforceRateLimit, limits, rateLimit } from '../../middleware/rateLimit.js';

// Sign-up itself goes from the browser to Supabase Auth. This one call comes first (security review
// A2): Supabase Auth keeps the FIRST password when an address signs up twice before it is confirmed,
// so someone could sign up with another person's email and wait for them to confirm it. A pending,
// never-confirmed account for the address is thrown away here, and the sign-up that follows creates
// a fresh one. The answer is the same whatever happened, so it cannot be used to find out who is
// registered.
//
// Since X1 the sign-up form sends no password the person chose (it is set from the confirmation
// link), so a squatted sign-up gains nothing; this step only drops the stale sign-up's name and
// mobile. The web carries on with the sign-up if this call fails, so the per-email limit below cannot
// be used to block a stranger from signing up. The email is counted as a hash, never stored.
export const signupRouter = Router();

const prepareSchema = z.strictObject({ email: emailSchema });

signupRouter.post('/signups/prepare', rateLimit(limits.signupPrepare), async (req, res) => {
  const { email } = parseRequest(prepareSchema, req.body);
  const emailHash = createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 32);
  await enforceRateLimit(
    limits.signupPrepareEmail,
    `${limits.signupPrepareEmail.name}:e:${emailHash}`,
    res,
  );
  const { error } = await serviceClient().rpc('discard_unconfirmed_signup', { p_email: email });
  throwIfDbError(error);
  res.status(204).end();
});

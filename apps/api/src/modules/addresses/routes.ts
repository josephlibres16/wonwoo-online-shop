import { Router, type Request } from 'express';
import { z } from 'zod';
import { addressResponseSchema, addressesResponseSchema, saveAddressSchema } from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { resolveAddress } from '../../lib/psgc/index.js';
import { authenticate, getAuth } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';

// Saved addresses (spec §16; the account page that manages them is phase 10, checkout uses them now).
// Reads run as the caller (RLS: own rows). Writes go through save_address / set_default_address /
// delete_address, which keep exactly one default per customer.
export const addressesRouter = Router();

export const ADDRESS_COLUMNS =
  'id, recipient_name, mobile, region_code, region_name, province_code, province_name, city_code, ' +
  'city_name, barangay_code, barangay_name, street_line, postal_code, is_default';

addressesRouter.use('/me/addresses', authenticate, (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

function idParam(req: Request): string {
  const parsed = z.uuid().safeParse(req.params.id);
  if (!parsed.success) throw new HttpError(404, 'not_found', 'Address not found');
  return parsed.data;
}

const writeLimit = rateLimit(limits.addressWrite);

addressesRouter.get('/me/addresses', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('addresses')
    .select(ADDRESS_COLUMNS)
    .eq('user_id', getAuth(req).userId)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  res.json(addressesResponseSchema.parse({ addresses: data }));
});

async function save(req: Request, id: string | null) {
  const { make_default, ...input } = parseRequest(saveAddressSchema, req.body);
  const { data, error } = await serviceClient().rpc('save_address', {
    p_user_id: getAuth(req).userId,
    p_address_id: id,
    p_address: resolveAddress(input),
    p_make_default: make_default,
  });
  throwIfDbError(error);
  return addressResponseSchema.parse({ address: data });
}

addressesRouter.post('/me/addresses', writeLimit, async (req, res) => {
  res.status(201).json(await save(req, null));
});

addressesRouter.patch('/me/addresses/:id', writeLimit, async (req, res) => {
  res.json(await save(req, idParam(req)));
});

addressesRouter.post('/me/addresses/:id/default', writeLimit, async (req, res) => {
  const { error } = await serviceClient().rpc('set_default_address', {
    p_user_id: getAuth(req).userId,
    p_address_id: idParam(req),
  });
  throwIfDbError(error);
  res.status(204).end();
});

addressesRouter.delete('/me/addresses/:id', writeLimit, async (req, res) => {
  const { error } = await serviceClient().rpc('delete_address', {
    p_user_id: getAuth(req).userId,
    p_address_id: idParam(req),
  });
  throwIfDbError(error);
  res.status(204).end();
});

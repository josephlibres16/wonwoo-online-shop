import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  addCartItemSchema,
  cartMergeResultSchema,
  guestCartSchema,
  setCartQtySchema,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { authenticate, getAuth } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';
import { buildCartView, loadAccountLines } from './view.js';

// Cart (architecture §9). Reads run as the caller; every write is a cart_* database function called
// with the service role, which takes the customer lock first so a cart edit cannot race a checkout.
// The user id always comes from the verified token.
export const cartRouter = Router();

cartRouter.use('/cart', (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

async function accountCart(req: Request) {
  const { userId } = getAuth(req);
  const db = userClient(req);
  return buildCartView(db, await loadAccountLines(db, userId), userId);
}

function variantParam(req: Request): string {
  const parsed = z.uuid().safeParse(req.params.variantId);
  if (!parsed.success) throw new HttpError(404, 'not_found', 'Item not found');
  return parsed.data;
}

/** A guest's cart (kept in the browser): same view, nothing is written. */
const writeLimit = rateLimit(limits.cartWrite);

cartRouter.post('/cart/guest', rateLimit(limits.guestCart), async (req, res) => {
  const { items } = parseRequest(guestCartSchema, req.body);
  res.json(await buildCartView(userClient(req), items, null));
});

cartRouter.get('/cart', authenticate, async (req, res) => {
  res.json(await accountCart(req));
});

/** Add to cart: adds to the quantity already there (capped at 99). */
cartRouter.post('/cart/items', authenticate, writeLimit, async (req, res) => {
  const { variantId, qty } = parseRequest(addCartItemSchema, req.body);
  const { error } = await serviceClient().rpc('cart_set_item', {
    p_user_id: getAuth(req).userId,
    p_variant_id: variantId,
    p_qty: qty,
    p_add: true,
  });
  throwIfDbError(error);
  res.json(await accountCart(req));
});

cartRouter.put('/cart/items/:variantId', authenticate, writeLimit, async (req, res) => {
  const variantId = variantParam(req);
  const { qty } = parseRequest(setCartQtySchema, req.body);
  const { error } = await serviceClient().rpc('cart_set_item', {
    p_user_id: getAuth(req).userId,
    p_variant_id: variantId,
    p_qty: qty,
    p_add: false,
  });
  throwIfDbError(error);
  res.json(await accountCart(req));
});

cartRouter.delete('/cart/items/:variantId', authenticate, writeLimit, async (req, res) => {
  const variantId = variantParam(req);
  const { error } = await serviceClient().rpc('cart_remove_item', {
    p_user_id: getAuth(req).userId,
    p_variant_id: variantId,
  });
  throwIfDbError(error);
  res.json(await accountCart(req));
});

/** Guest cart → account cart at login. Per line the larger quantity wins; unavailable lines are skipped. */
cartRouter.post('/cart/merge', authenticate, writeLimit, async (req, res) => {
  const { items } = parseRequest(guestCartSchema, req.body);
  const { data, error } = await serviceClient().rpc('cart_merge', {
    p_user_id: getAuth(req).userId,
    p_items: items.map((i) => ({ variant_id: i.variantId, qty: i.qty })),
  });
  throwIfDbError(error);
  const counts = z.object({ merged: z.number(), skipped: z.number() }).parse(data);
  res.json(cartMergeResultSchema.parse({ ...counts, cart: await accountCart(req) }));
});

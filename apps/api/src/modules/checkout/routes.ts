import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  IDEMPOTENCY_KEY_HEADER,
  addressSchema,
  bankAccountsResponseSchema,
  checkoutPreviewInputSchema,
  checkoutPreviewSchema,
  checkoutResultSchema,
  couriersResponseSchema,
  formatAddress,
  idempotencyKeySchema,
  placeOrderInputSchema,
  type CheckoutResult,
  type Courier,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { isRetryableDbError, mapDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { resolveAddress, type ResolvedAddress } from '../../lib/psgc/index.js';
import { authenticate, getAuth, requireNotBlocked } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { ADDRESS_COLUMNS } from '../addresses/routes.js';
import { toOne } from '../catalog/mappers.js';
import { buildCartView, loadAccountLines } from '../cart/view.js';

// Checkout (architecture §6 place_order, §9). The browser never sends prices or fees; place_order reads
// them inside its transaction. Reads run as the caller; the order itself is one place_order call.
export const checkoutRouter = Router();

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

// Couriers are public (RLS: active ones); cached briefly like the catalog.
checkoutRouter.get('/couriers', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('couriers')
    .select('id, name, fee_centavos')
    .eq('is_active', true)
    .order('sort');
  if (error) throw error;
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.json(
    couriersResponseSchema.parse({
      couriers: (data ?? []).map((c) => ({ id: c.id, name: c.name, feeCentavos: c.fee_centavos })),
    }),
  );
});

// Bank accounts are shown to signed-in customers only (RLS), after an order is placed (A7).
checkoutRouter.get('/bank-accounts', authenticate, noStore, async (req, res) => {
  const { data, error } = await userClient(req)
    .from('bank_accounts')
    .select('id, kind, bank_name, account_name, account_number, instructions')
    .eq('is_active', true)
    .order('sort');
  if (error) throw error;
  res.json(
    bankAccountsResponseSchema.parse({
      bankAccounts: (data ?? []).map((b) => ({
        id: b.id,
        kind: b.kind,
        bankName: b.bank_name,
        accountName: b.account_name,
        accountNumber: b.account_number,
        instructions: b.instructions,
      })),
    }),
  );
});

/** Public settings that checkout needs. Same defaults as place_order. */
async function checkoutSettings(req: Request) {
  const { data, error } = await userClient(req)
    .from('settings')
    .select('key, value')
    .in('key', ['packaging_fee_centavos', 'payment_deadline_hours']);
  if (error) throw error;
  const get = (key: string, fallback: number) => {
    const n = Number(data?.find((s) => s.key === key)?.value);
    return Number.isInteger(n) && n >= 0 ? n : fallback;
  };
  return {
    packagingFeeCentavos: get('packaging_fee_centavos', 0),
    paymentDeadlineHours: get('payment_deadline_hours', 24) || 24,
  };
}

async function loadCourier(req: Request, id: string): Promise<Courier | null> {
  const { data, error } = await userClient(req)
    .from('couriers')
    .select('id, name, fee_centavos')
    .eq('id', id)
    .eq('is_active', true)
    .maybeSingle();
  if (error) throw error;
  return data ? { id: data.id, name: data.name, feeCentavos: data.fee_centavos } : null;
}

/** The split orders with fees, as place_order will create them (display only). */
checkoutRouter.post('/checkout/preview', authenticate, noStore, async (req, res) => {
  const { courier_id } = parseRequest(checkoutPreviewInputSchema, req.body);
  const { userId } = getAuth(req);
  const db = userClient(req);
  const [cart, courier, settings] = await Promise.all([
    loadAccountLines(db, userId).then((lines) => buildCartView(db, lines, userId)),
    courier_id ? loadCourier(req, courier_id) : Promise.resolve(null),
    checkoutSettings(req),
  ]);
  const shipping = courier?.feeCentavos ?? 0;
  const orders = cart.groups.map((g) => ({
    ...g,
    shippingFeeCentavos: shipping,
    packagingFeeCentavos: settings.packagingFeeCentavos,
    totalCentavos: g.subtotalCentavos + shipping + settings.packagingFeeCentavos,
  }));
  res.json(
    checkoutPreviewSchema.parse({
      cart,
      courier,
      orders,
      totalCentavos: orders.reduce((sum, o) => sum + o.totalCentavos, 0),
      paymentDeadlineHours: settings.paymentDeadlineHours,
    }),
  );
});

// --- the checkout view (POST /checkout response and GET /checkouts/:id) -------------------------

const ORDER_SELECT =
  'id, order_number, kind, status, subtotal_centavos, shipping_fee_centavos, packaging_fee_centavos, ' +
  'total_centavos, paid_centavos, payment_due_at, courier_name, shipping_address, ' +
  'batch:preorder_batches(name, eta_text), ' +
  'items:order_items(variant_id, product_name, variant_name, sku, unit_price_centavos, qty, pob_qty, ' +
  'created_at, product:products(pob:pob_offers(id)))';

const orderRowSchema = z.object({
  id: z.string(),
  order_number: z.string(),
  kind: z.enum(['onhand', 'preorder']),
  status: z.string(),
  subtotal_centavos: z.number().int(),
  shipping_fee_centavos: z.number().int(),
  packaging_fee_centavos: z.number().int(),
  total_centavos: z.number().int(),
  paid_centavos: z.number().int(),
  payment_due_at: z.string().nullable(),
  courier_name: z.string().nullable(),
  shipping_address: z.record(z.string(), z.unknown()),
  batch: toOne(z.object({ name: z.string(), eta_text: z.string().nullable() })),
  items: z.array(
    z.object({
      variant_id: z.string(),
      product_name: z.string(),
      variant_name: z.string(),
      sku: z.string(),
      unit_price_centavos: z.number().int(),
      qty: z.number().int(),
      pob_qty: z.number().int(),
      created_at: z.string(),
      product: toOne(z.object({ pob: toOne(z.object({ id: z.string() })) })),
    }),
  ),
});

const str = (v: unknown) => (typeof v === 'string' ? v : null);

async function loadCheckout(
  req: Request,
  checkoutId: string,
  replayed: boolean,
): Promise<CheckoutResult | null> {
  const { userId } = getAuth(req);
  const db = userClient(req);
  // checkouts is readable only by its owner; the user filter keeps staff to their own as well.
  const { data: checkout, error } = await db
    .from('checkouts')
    .select('id, created_at')
    .eq('id', checkoutId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!checkout) return null;

  const { data, error: ordersError } = await db
    .from('orders')
    .select(ORDER_SELECT)
    .eq('checkout_id', checkoutId)
    .eq('user_id', userId)
    .order('kind')
    .order('order_number');
  if (ordersError) throw ordersError;

  const orders = (data ?? []).map((raw) => {
    const o = orderRowSchema.parse(raw);
    const a = o.shipping_address;
    return {
      id: o.id,
      orderNumber: o.order_number,
      kind: o.kind,
      batch:
        o.kind === 'preorder' && o.batch ? { name: o.batch.name, etaText: o.batch.eta_text } : null,
      status: o.status,
      subtotalCentavos: o.subtotal_centavos,
      shippingFeeCentavos: o.shipping_fee_centavos,
      packagingFeeCentavos: o.packaging_fee_centavos,
      totalCentavos: o.total_centavos,
      paidCentavos: o.paid_centavos,
      balanceCentavos: Math.max(o.total_centavos - o.paid_centavos, 0),
      paymentDueAt: o.payment_due_at,
      courierName: o.courier_name,
      shippingAddress: {
        recipient_name: str(a.recipient_name) ?? '',
        mobile: str(a.mobile) ?? '',
        line: formatAddress({
          street_line: str(a.street_line) ?? '',
          barangay_name: str(a.barangay_name) ?? '',
          city_name: str(a.city_name) ?? '',
          province_name: str(a.province_name),
          region_name: str(a.region_name) ?? '',
          postal_code: str(a.postal_code),
        }),
      },
      items: [...o.items]
        .sort((x, y) => x.created_at.localeCompare(y.created_at))
        .map((i) => ({
          variantId: i.variant_id,
          productName: i.product_name,
          variantName: i.variant_name,
          sku: i.sku,
          unitPriceCentavos: i.unit_price_centavos,
          qty: i.qty,
          pobQty: i.pob_qty,
          hasPob: i.pob_qty > 0 || !!i.product?.pob,
        })),
    };
  });

  return checkoutResultSchema.parse({
    checkoutId: checkout.id,
    replayed,
    placedAt: checkout.created_at,
    orders,
    totalCentavos: orders.reduce((sum, o) => sum + o.totalCentavos, 0),
  });
}

checkoutRouter.get('/checkouts/:id', authenticate, noStore, async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  const result = id.success ? await loadCheckout(req, id.data, false) : null;
  if (!result) throw new HttpError(404, 'not_found', 'Order not found');
  res.json(result);
});

// --- POST /checkout ----------------------------------------------------------------------------

/** A saved address of the caller (read as the caller), as the snapshot place_order stores. */
async function savedAddress(req: Request, id: string): Promise<ResolvedAddress> {
  const { data, error } = await userClient(req)
    .from('addresses')
    .select(ADDRESS_COLUMNS)
    .eq('id', id)
    .eq('user_id', getAuth(req).userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'not_found', 'Saved address not found');
  const { id: _id, is_default: _default, ...snapshot } = addressSchema.parse(data); // eslint-disable-line @typescript-eslint/no-unused-vars
  return snapshot;
}

const MAX_ATTEMPTS = 3;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Calls place_order, retrying a deadlock or serialization failure. Safe because of the idempotency
 * key: a retry of a checkout that did commit returns the same orders instead of new ones.
 */
async function placeOrder(params: Record<string, unknown>) {
  for (let attempt = 1; ; attempt += 1) {
    const { data, error } = await serviceClient().rpc('place_order', params);
    if (!error) return data as unknown;
    if (attempt < MAX_ATTEMPTS && isRetryableDbError(error)) {
      await pause(50 * attempt + Math.floor(Math.random() * 50));
      continue;
    }
    throw mapDbError(error);
  }
}

const placeOrderResultSchema = z.object({ checkout_id: z.string(), replayed: z.boolean() });

checkoutRouter.post('/checkout', authenticate, requireNotBlocked, noStore, async (req, res) => {
  const key = idempotencyKeySchema.safeParse(req.get(IDEMPOTENCY_KEY_HEADER));
  if (!key.success) {
    throw new HttpError(
      400,
      'idempotency_key_required',
      `Send an ${IDEMPOTENCY_KEY_HEADER} header (8 to 200 letters, digits, - _ . :)`,
    );
  }
  const input = parseRequest(placeOrderInputSchema, req.body);
  const auth = getAuth(req);

  const address = input.address_id
    ? await savedAddress(req, input.address_id)
    : resolveAddress(input.address!);

  // Data Privacy Act consent is required to order (the checkouts trigger refuses without it). An
  // account that never gave it can tick the box at checkout; it is recorded once, before the order.
  if (!auth.profile.consent_at && input.consent) {
    const { error } = await serviceClient()
      .from('profiles')
      .update({ consent_at: new Date().toISOString(), updated_by: auth.userId })
      .eq('id', auth.userId)
      .is('consent_at', null);
    if (error) throw error;
  }

  const placed = placeOrderResultSchema.parse(
    await placeOrder({
      p_user_id: auth.userId,
      p_idempotency_key: key.data,
      p_address: address,
      p_courier_id: input.courier_id,
      p_note: input.note ?? null,
    }),
  );

  // Save the new address only once the order went through (and not again on a replay). A failure
  // here (e.g. the 20-address limit) must not hide the placed order.
  if (input.address && input.save_address && !placed.replayed) {
    const { error } = await serviceClient().rpc('save_address', {
      p_user_id: auth.userId,
      p_address_id: null,
      p_address: address,
      p_make_default: false,
    });
    if (error) console.warn('checkout: could not save the address', error.message);
  }

  const result = await loadCheckout(req, placed.checkout_id, placed.replayed);
  if (!result) throw new Error('placed checkout is not readable by its owner');
  res.status(placed.replayed ? 200 : 201).json(result);
});

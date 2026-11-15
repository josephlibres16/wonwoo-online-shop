import { randomUUID } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  ORDERS_PAGE_SIZE,
  ORDER_FILTER_STATUSES,
  orderDetailResponseSchema,
  orderFilterOf,
  orderListQuerySchema,
  orderListSchema,
  receiptLinkSchema,
  receiptMimeTypeSchema,
  receiptUploadInputSchema,
  receiptUploadSchema,
  submitPaymentInputSchema,
  submitPaymentResultSchema,
  type CustomerOrder,
  type OrderFilter,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { mapDbError, throwIfDbError } from '../../lib/dbErrors.js';
import { GateFullError, createGate } from '../../lib/gate.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { ReceiptFileError, inspectReceipt } from '../../lib/receiptFile.js';
import { RECEIPTS_BUCKET, RECEIPT_LINK_SECONDS, withoutOrigin } from '../../lib/storage.js';
import { authenticate, getAuth, requireNotBlocked } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';
import {
  CUSTOMER_ORDER_SELECT,
  customerOrderRowSchema,
  lateUploadDays,
  toCustomerOrder,
  toOrderSummary,
} from './view.js';

// Orders and receipt upload (architecture §8, §9; phase 7). Reads run as the caller. The receipt file
// never passes through the API (D2): the browser uploads it to the private bucket with a one-time
// signed link for a path chosen here, then the API reads the stored file back, checks it and calls
// submit_payment. The receipts bucket has no storage policies: only the service role can touch it.
export const ordersRouter = Router();

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

const notFound = () => new HttpError(404, 'not_found', 'Order not found');
const actionLimit = rateLimit(limits.orderAction);
// Receipt checks per API instance: 2 at a time (one downloads while the other decodes), 6 waiting.
const receiptChecks = createGate(2, 6);

/** `{order_id}/{user_id}/{upload_id}`: the only shape submit_payment accepts (migration 17). */
const receiptPath = (orderId: string, userId: string, uploadId: string) =>
  `${orderId}/${userId}/${uploadId}`;

/** The caller's own order (read as the caller; the user filter also keeps staff to their own). */
async function loadOrder(
  req: Request,
  by: { id: string } | { orderNumber: string },
): Promise<CustomerOrder | null> {
  const query = userClient(req)
    .from('orders')
    .select(CUSTOMER_ORDER_SELECT)
    .eq('user_id', getAuth(req).userId);
  const [{ data, error }, days] = await Promise.all([
    'id' in by
      ? query.eq('id', by.id).maybeSingle()
      : query.eq('order_number', by.orderNumber).maybeSingle(),
    lateUploadDays(req),
  ]);
  if (error) throw error;
  return data ? toCustomerOrder(customerOrderRowSchema.parse(data), days) : null;
}

/** `:id` must be a uuid; anything else is simply not one of the caller's orders. */
function orderIdParam(req: Request): string {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw notFound();
  return id.data;
}

// --- My orders: the list with status tabs, read as the caller --------------------------------------

ordersRouter.get('/orders', authenticate, noStore, async (req, res) => {
  const { status, page } = parseRequest(orderListQuerySchema, req.query);
  const { userId } = getAuth(req);
  const db = userClient(req);

  // Tab counts: a light read of every status the customer has (orders per customer stay small).
  const { data: all, error: countError } = await db
    .from('orders')
    .select('status')
    .eq('user_id', userId);
  if (countError) throw countError;
  const counts: Record<OrderFilter, number> = {
    all: 0,
    to_pay: 0,
    under_review: 0,
    processing: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
  };
  for (const row of all ?? []) {
    counts.all += 1;
    counts[orderFilterOf(row.status)] += 1;
  }

  const from = (page - 1) * ORDERS_PAGE_SIZE;
  let query = db
    .from('orders')
    .select(CUSTOMER_ORDER_SELECT)
    .eq('user_id', userId)
    .order('placed_at', { ascending: false })
    .range(from, from + ORDERS_PAGE_SIZE - 1);
  if (status !== 'all') query = query.in('status', ORDER_FILTER_STATUSES[status]);
  const [{ data, error }, days] = await Promise.all([query, lateUploadDays(req)]);
  if (error) throw error;

  res.json(
    orderListSchema.parse({
      orders: (data ?? []).map((row) => toOrderSummary(customerOrderRowSchema.parse(row), days)),
      counts,
      page,
      pageCount: Math.max(1, Math.ceil(counts[status] / ORDERS_PAGE_SIZE)),
    }),
  );
});

ordersRouter.get('/orders/:orderNumber', authenticate, noStore, async (req, res) => {
  const orderNumber = z
    .string()
    .regex(/^[A-Z]{1,5}-\d{1,12}$/)
    .safeParse(req.params.orderNumber);
  const order = orderNumber.success
    ? await loadOrder(req, { orderNumber: orderNumber.data })
    : null;
  if (!order) throw notFound();
  res.json(orderDetailResponseSchema.parse({ order }));
});

// --- cancel an unpaid order, confirm receipt ----------------------------------------------------------

// Ownership is checked as the caller (another customer's order is a 404). The database decides the
// rest: cancel_order refuses an order that is not awaiting payment, and (A5) one with money approved.
ordersRouter.post('/orders/:id/cancel', authenticate, actionLimit, noStore, async (req, res) => {
  const orderId = orderIdParam(req);
  if (!(await loadOrder(req, { id: orderId }))) throw notFound();
  const { error } = await serviceClient().rpc('cancel_order', {
    p_actor_id: getAuth(req).userId,
    p_order_id: orderId,
    p_reason: 'Cancelled by customer',
  });
  throwIfDbError(error);
  const order = await loadOrder(req, { id: orderId });
  if (!order) throw notFound();
  res.json(orderDetailResponseSchema.parse({ order }));
});

// "Order received": set_order_status lets the customer make this one move (shipped to delivered).
ordersRouter.post('/orders/:id/received', authenticate, actionLimit, noStore, async (req, res) => {
  const orderId = orderIdParam(req);
  if (!(await loadOrder(req, { id: orderId }))) throw notFound();
  const { error } = await serviceClient().rpc('set_order_status', {
    p_actor_id: getAuth(req).userId,
    p_order_id: orderId,
    p_to_status: 'delivered',
    p_note: 'Confirmed received by customer',
  });
  throwIfDbError(error);
  const order = await loadOrder(req, { id: orderId });
  if (!order) throw notFound();
  res.json(orderDetailResponseSchema.parse({ order }));
});

// --- step 1: a one-time signed upload link ------------------------------------------------------

ordersRouter.post(
  '/orders/:id/receipt-uploads',
  authenticate,
  requireNotBlocked,
  rateLimit(limits.receiptUpload),
  noStore,
  async (req, res) => {
    const orderId = orderIdParam(req);
    // Declared type and size are only an early refusal; the stored file is checked in step 3.
    parseRequest(receiptUploadInputSchema, req.body);
    const order = await loadOrder(req, { id: orderId });
    if (!order) throw notFound();
    if (!order.canPay) {
      throw new HttpError(
        409,
        'payment_not_needed',
        order.status === 'cancelled' || order.status === 'refunded'
          ? 'This order can no longer take a payment.'
          : 'Nothing is owed on this order right now.',
      );
    }

    const uploadId = randomUUID();
    const { data, error } = await serviceClient()
      .storage.from(RECEIPTS_BUCKET)
      .createSignedUploadUrl(receiptPath(order.id, getAuth(req).userId, uploadId));
    if (error) throw error;

    res
      .status(201)
      .json(receiptUploadSchema.parse({ uploadId, signedPath: withoutOrigin(data.signedUrl) }));
  },
);

// --- step 3: check the stored file, then submit_payment -----------------------------------------

/** Refusals after which the upload is kept, so the shopper can fix the form and submit it again. */
const KEEP_UPLOAD_ON = new Set([
  'invalid_amount',
  'reference_required',
  'invalid_date',
  'invalid_bank_account',
  // A double submit: the object belongs to the payment the first submit created.
  'receipt_already_used',
]);

const submitResultSchema = z.object({ payment_id: z.string() });

ordersRouter.post(
  '/orders/:id/payments',
  authenticate,
  requireNotBlocked,
  rateLimit(limits.paymentSubmit),
  rateLimit(limits.paymentSubmitIp),
  noStore,
  async (req, res) => {
    const orderId = orderIdParam(req);
    const input = parseRequest(submitPaymentInputSchema, req.body);
    const { userId } = getAuth(req);

    // Ownership first, as the caller: another customer's order is a 404 before any storage access.
    const order = await loadOrder(req, { id: orderId });
    if (!order) throw notFound();

    // Rebuilt from the verified user and order: an upload id can only point into the caller's folder.
    const path = receiptPath(order.id, userId, input.upload_id);
    const storage = serviceClient().storage.from(RECEIPTS_BUCKET);
    const discard = async () => {
      // Never delete a file that a recorded payment points at (security review S1).
      const { data: used } = await serviceClient()
        .from('receipts')
        .select('id')
        .eq('storage_path', path)
        .maybeSingle();
      if (used) return;
      const { error } = await storage.remove([path]);
      if (error) console.warn('receipts: could not delete a refused upload', error.message);
    };

    let file;
    try {
      // One receipt is downloaded and checked at a time per API instance (security review X4).
      file = await receiptChecks.run(async () => {
        const { data: blob, error: downloadError } = await storage.download(path);
        if (downloadError || !blob) {
          throw new HttpError(
            400,
            'upload_not_found',
            "We couldn't find your uploaded receipt. Choose the file and upload it again.",
          );
        }
        return inspectReceipt(Buffer.from(await blob.arrayBuffer()));
      });
    } catch (err) {
      if (err instanceof GateFullError) {
        res.setHeader('Retry-After', '30');
        throw new HttpError(
          503,
          'busy',
          'We are checking a lot of receipts right now. Please try again in a minute.',
        );
      }
      if (!(err instanceof ReceiptFileError)) throw err;
      await discard();
      throw new HttpError(400, err.code, err.message);
    }

    const { data, error } = await serviceClient().rpc('submit_payment', {
      p_user_id: userId,
      p_order_id: order.id,
      p_declared_amount_centavos: input.amount_centavos,
      p_reference_number: input.reference_number,
      p_transferred_on: input.transferred_on,
      p_bank_account_id: input.bank_account_id,
      p_storage_path: path,
      p_mime_type: file.mimeType,
      p_size_bytes: file.sizeBytes,
      p_sha256: file.sha256,
      // A decimal string: Postgres bigint is 64-bit, a JSON number would lose the low bits.
      p_phash: file.phash,
    });
    if (error) {
      const mapped = mapDbError(error);
      if (!(mapped instanceof HttpError && KEEP_UPLOAD_ON.has(mapped.code))) await discard();
      throw mapped;
    }

    const { payment_id } = submitResultSchema.parse(data);
    const updated = await loadOrder(req, { id: order.id });
    if (!updated) throw new Error('order is not readable by its owner after submit_payment');
    res
      .status(201)
      .json(submitPaymentResultSchema.parse({ paymentId: payment_id, order: updated }));
  },
);

// --- the customer's own receipt (A10) -----------------------------------------------------------

ordersRouter.get('/payments/:id/receipt-link', authenticate, noStore, async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  const notFoundReceipt = new HttpError(404, 'not_found', 'Receipt not found');
  if (!id.success) throw notFoundReceipt;

  // Ownership as the caller. Staff open receipts through the admin route (phase 8, audited), so
  // this route is limited to the caller's own payments even for staff.
  const { data: payment, error } = await userClient(req)
    .from('payments')
    .select('id')
    .eq('id', id.data)
    .eq('user_id', getAuth(req).userId)
    .maybeSingle();
  if (error) throw error;
  if (!payment) throw notFoundReceipt;

  // receipts is a staff-only table: read with the service client only after the ownership check.
  const service = serviceClient();
  const { data: receipt, error: receiptError } = await service
    .from('receipts')
    .select('storage_path, mime_type, file_deleted_at')
    .eq('payment_id', payment.id)
    .maybeSingle();
  if (receiptError) throw receiptError;
  if (!receipt) throw notFoundReceipt;
  if (receipt.file_deleted_at)
    throw new HttpError(
      410,
      'receipt_deleted',
      'This receipt file was deleted after the retention period.',
    );

  const { data: signed, error: signError } = await service.storage
    .from(RECEIPTS_BUCKET)
    .createSignedUrl(receipt.storage_path as string, RECEIPT_LINK_SECONDS);
  if (signError) throw signError;

  res.json(
    receiptLinkSchema.parse({
      signedPath: withoutOrigin(signed.signedUrl),
      mimeType: receiptMimeTypeSchema.parse(receipt.mime_type),
      expiresInSeconds: RECEIPT_LINK_SECONDS,
    }),
  );
});

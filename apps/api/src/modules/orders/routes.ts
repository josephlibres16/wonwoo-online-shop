import { randomUUID } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  orderDetailResponseSchema,
  receiptLinkSchema,
  receiptMimeTypeSchema,
  receiptUploadInputSchema,
  receiptUploadSchema,
  submitPaymentInputSchema,
  submitPaymentResultSchema,
  type OrderDetail,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { mapDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { ReceiptFileError, inspectReceipt } from '../../lib/receiptFile.js';
import { authenticate, getAuth, requireNotBlocked } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { ORDER_DETAIL_SELECT, orderDetailRowSchema, toOrderDetail } from './view.js';

// Orders and receipt upload (architecture §8, §9; phase 7). Reads run as the caller. The receipt file
// never passes through the API (D2): the browser uploads it to the private bucket with a one-time
// signed link for a path chosen here, then the API reads the stored file back, checks it and calls
// submit_payment. The receipts bucket has no storage policies: only the service role can touch it.
export const ordersRouter = Router();

const RECEIPTS_BUCKET = 'receipts';
/** How long a customer's receipt link works (architecture §8). */
const RECEIPT_LINK_SECONDS = 120;

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

const notFound = () => new HttpError(404, 'not_found', 'Order not found');

/** `{order_id}/{user_id}/{upload_id}`: the only shape submit_payment accepts (migration 17). */
const receiptPath = (orderId: string, userId: string, uploadId: string) =>
  `${orderId}/${userId}/${uploadId}`;

/** A Supabase signed URL without its origin, for the browser to prefix with its own Supabase URL. */
function withoutOrigin(signedUrl: string): string {
  const url = new URL(signedUrl);
  return `${url.pathname}${url.search}`;
}

/** Public setting (A6): how many days after an unpaid cancellation a late receipt is accepted. */
async function lateUploadDays(req: Request): Promise<number> {
  const { data, error } = await userClient(req)
    .from('settings')
    .select('value')
    .eq('key', 'late_upload_days')
    .maybeSingle();
  if (error) throw error;
  const n = Number(data?.value);
  return Number.isInteger(n) && n >= 0 ? n : 7;
}

/** The caller's own order (read as the caller; the user filter also keeps staff to their own). */
async function loadOrder(
  req: Request,
  by: { id: string } | { orderNumber: string },
): Promise<OrderDetail | null> {
  const query = userClient(req)
    .from('orders')
    .select(ORDER_DETAIL_SELECT)
    .eq('user_id', getAuth(req).userId);
  const [{ data, error }, days] = await Promise.all([
    'id' in by
      ? query.eq('id', by.id).maybeSingle()
      : query.eq('order_number', by.orderNumber).maybeSingle(),
    lateUploadDays(req),
  ]);
  if (error) throw error;
  return data ? toOrderDetail(orderDetailRowSchema.parse(data), days) : null;
}

/** `:id` must be a uuid; anything else is simply not one of the caller's orders. */
function orderIdParam(req: Request): string {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw notFound();
  return id.data;
}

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

// --- step 1: a one-time signed upload link ------------------------------------------------------

ordersRouter.post(
  '/orders/:id/receipt-uploads',
  authenticate,
  requireNotBlocked,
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
      const { error } = await storage.remove([path]);
      if (error) console.warn('receipts: could not delete a refused upload', error.message);
    };

    const { data: blob, error: downloadError } = await storage.download(path);
    if (downloadError || !blob) {
      throw new HttpError(
        400,
        'upload_not_found',
        "We couldn't find your uploaded receipt. Choose the file and upload it again.",
      );
    }

    let file;
    try {
      file = inspectReceipt(Buffer.from(await blob.arrayBuffer()));
    } catch (err) {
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
    .select('storage_path, mime_type')
    .eq('payment_id', payment.id)
    .maybeSingle();
  if (receiptError) throw receiptError;
  if (!receipt) throw notFoundReceipt;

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

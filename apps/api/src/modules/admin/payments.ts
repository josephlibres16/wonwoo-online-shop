import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  ADMIN_PAYMENTS_PAGE_SIZE,
  adminPaymentDetailSchema,
  adminPaymentQueueQuerySchema,
  adminPaymentQueueSchema,
  adminPaymentStatsSchema,
  adminReceiptLinkSchema,
  approvePaymentInputSchema,
  orderStatusSchema,
  receiptMimeTypeSchema,
  reinstateOrderInputSchema,
  reinstateOrderResultSchema,
  rejectPaymentInputSchema,
  type AdminPaymentDetail,
  type AdminPaymentQueueQuery,
  type AdminPaymentRow,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { RECEIPTS_BUCKET, RECEIPT_LINK_SECONDS, withoutOrigin } from '../../lib/storage.js';
import { getAuth } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import {
  ORDER_DETAIL_SELECT,
  lateUploadDays,
  orderDetailRowSchema,
  toOrderDetail,
} from '../orders/view.js';

// Payment verification (feature-spec §19, architecture §9 Staff; phase 8). Mounted on the admin
// router, so every route already needs a signed-in, unblocked staff member or owner.
//
// Reads run as the caller (`userClient`), so RLS applies: staff read payments, payment_checks and
// receipts. Writes are the database functions review_payment and reinstate_order, called with the
// service role and the staff id from the verified token; they lock rows, apply the state machine and
// write the audit log, order events and customer emails.
export const adminPaymentsRouter = Router();

const paymentNotFound = () => new HttpError(404, 'not_found', 'Payment not found');

function uuidParam(req: Request, notFound: () => HttpError): string {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw notFound();
  return id.data;
}

// --- queue -------------------------------------------------------------------------------------

const queueRowSchema = z.object({
  id: z.string(),
  order_id: z.string(),
  order_number: z.string(),
  order_status: orderStatusSchema,
  total_centavos: z.number().int(),
  balance_centavos: z.number().int(),
  pending_total_centavos: z.number().int(),
  customer_name: z.string().nullable(),
  customer_email: z.string().nullable(),
  bank_name: z.string(),
  declared_amount_centavos: z.number().int(),
  approved_amount_centavos: z.number().int().nullable(),
  reference_number: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  is_late: z.boolean(),
  created_at: z.string(),
  reviewed_at: z.string().nullable(),
  amount_diff_centavos: z.number().int().nullable(),
  reference_reused: z.boolean().nullable(),
  duplicate_receipt: z.boolean().nullable(),
  is_flagged: z.boolean(),
});

function toQueueRow(r: z.infer<typeof queueRowSchema>): AdminPaymentRow {
  return {
    id: r.id,
    orderId: r.order_id,
    orderNumber: r.order_number,
    orderStatus: r.order_status,
    totalCentavos: r.total_centavos,
    balanceCentavos: r.balance_centavos,
    pendingTotalCentavos: r.pending_total_centavos,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    bankName: r.bank_name,
    declaredAmountCentavos: r.declared_amount_centavos,
    approvedAmountCentavos: r.approved_amount_centavos,
    referenceNumber: r.reference_number,
    status: r.status,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
    checks: {
      amountDiffCentavos: r.amount_diff_centavos,
      referenceReused: !!r.reference_reused,
      duplicateReceipt: !!r.duplicate_receipt,
      isLate: r.is_late,
      isFlagged: r.is_flagged,
    },
  };
}

/**
 * The search box as a PostgREST `or` filter: order number, customer name or email, and the
 * reference number compared the way `reference_norm` stores it (letters and digits, upper case).
 * Only letters, digits, space and `@ . - _` survive, so the input cannot change the filter's syntax.
 */
export function searchFilter(q: string): string | null {
  const text = q
    .replace(/[^\p{L}\p{N}@._ -]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const like = `"*${text}*"`;
  const clauses = [
    `order_number.ilike.${like}`,
    `customer_name.ilike.${like}`,
    `customer_email.ilike.${like}`,
  ];
  const ref = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (ref) clauses.push(`reference_norm.like.*${ref}*`);
  return clauses.join(',');
}

async function loadQueue(req: Request, query: AdminPaymentQueueQuery) {
  const from = (query.page - 1) * ADMIN_PAYMENTS_PAGE_SIZE;
  let builder = userClient(req)
    .from('admin_payment_queue')
    .select('*', { count: 'exact' })
    .range(from, from + ADMIN_PAYMENTS_PAGE_SIZE - 1);

  switch (query.tab) {
    case 'pending':
      builder = builder.eq('status', 'pending').order('created_at', { ascending: true });
      break;
    case 'flagged':
      builder = builder
        .eq('status', 'pending')
        .eq('is_flagged', true)
        .order('created_at', { ascending: true });
      break;
    case 'approved':
    case 'rejected':
      builder = builder
        .eq('status', query.tab)
        .order('reviewed_at', { ascending: false, nullsFirst: false });
      break;
    case 'all':
      builder = builder.order('created_at', { ascending: false });
      break;
  }
  builder = builder.order('id', { ascending: true });
  const filter = query.q ? searchFilter(query.q) : null;
  if (filter) builder = builder.or(filter);

  const { data, error, count } = await builder;
  // PGRST103: the page is past the end. Show an empty page rather than an error.
  if (error?.code === 'PGRST103') return { rows: [], total: count ?? 0 };
  if (error) throw error;
  return { rows: z.array(queueRowSchema).parse(data).map(toQueueRow), total: count ?? 0 };
}

adminPaymentsRouter.get('/admin/payments', async (req, res) => {
  const query = parseRequest(adminPaymentQueueQuerySchema, req.query);
  const { rows, total } = await loadQueue(req, query);
  res.json(
    adminPaymentQueueSchema.parse({
      rows,
      page: query.page,
      pageSize: ADMIN_PAYMENTS_PAGE_SIZE,
      total,
    }),
  );
});

// --- stats -------------------------------------------------------------------------------------

const statsRowSchema = z.object({
  pending_count: z.number().int(),
  oldest_pending_at: z.string().nullable(),
  flagged_count: z.number().int(),
  approved_today_count: z.number().int(),
  approved_today_centavos: z.number().int(),
  due_soon_count: z.number().int(),
});

adminPaymentsRouter.get('/admin/payments/stats', async (req, res) => {
  const { data, error } = await userClient(req).from('admin_payment_stats').select('*').single();
  if (error) throw error;
  const s = statsRowSchema.parse(data);
  res.json(
    adminPaymentStatsSchema.parse({
      pendingCount: s.pending_count,
      oldestPendingAt: s.oldest_pending_at,
      flaggedCount: s.flagged_count,
      approvedTodayCount: s.approved_today_count,
      approvedTodayCentavos: s.approved_today_centavos,
      dueSoonCount: s.due_soon_count,
    }),
  );
});

// --- detail ------------------------------------------------------------------------------------

const paymentRowSchema = z.object({
  id: z.string(),
  order_id: z.string(),
  user_id: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  declared_amount_centavos: z.number().int(),
  approved_amount_centavos: z.number().int().nullable(),
  bank_name: z.string(),
  reference_number: z.string(),
  transferred_on: z.string(),
  reject_reason: z.string().nullable(),
  is_late: z.boolean(),
  created_at: z.string(),
  reviewed_at: z.string().nullable(),
  reviewed_by: z.string().nullable(),
});

const checksRowSchema = z.object({
  amount_diff_centavos: z.number().int(),
  reference_reused_payment_id: z.string().nullable(),
  duplicate_receipt_id: z.string().nullable(),
  is_late: z.boolean(),
  is_flagged: z.boolean(),
});

const receiptRowSchema = z.object({
  mime_type: receiptMimeTypeSchema,
  size_bytes: z.number().int(),
  sha256: z.string(),
});

const profileRowSchema = z.object({
  id: z.string(),
  full_name: z.string().nullable(),
  email: z.string().nullable(),
  mobile: z.string().nullable(),
});

const adminOrderRowSchema = orderDetailRowSchema.extend({
  user_id: z.string(),
  refunded_centavos: z.number().int(),
});

/** A payment's order number, as staff see it. */
const matchRowSchema = z.object({
  id: z.string(),
  order: z.object({ order_number: z.string() }),
});

async function loadDetail(req: Request, paymentId: string): Promise<AdminPaymentDetail | null> {
  const db = userClient(req);
  const { data: paymentData, error: paymentError } = await db
    .from('payments')
    .select(
      'id, order_id, user_id, status, declared_amount_centavos, approved_amount_centavos, bank_name, ' +
        'reference_number, transferred_on, reject_reason, is_late, created_at, reviewed_at, reviewed_by',
    )
    .eq('id', paymentId)
    .maybeSingle();
  throwIfDbError(paymentError);
  if (!paymentData) return null;
  const payment = paymentRowSchema.parse(paymentData);

  const profileIds = [payment.user_id, payment.reviewed_by].filter((v): v is string => !!v);
  const [orderRes, checksRes, receiptRes, profilesRes, days] = await Promise.all([
    db
      .from('orders')
      .select(`${ORDER_DETAIL_SELECT}, user_id, refunded_centavos`)
      .eq('id', payment.order_id)
      .single(),
    db
      .from('payment_checks')
      .select(
        'amount_diff_centavos, reference_reused_payment_id, duplicate_receipt_id, is_late, is_flagged',
      )
      .eq('payment_id', payment.id)
      .maybeSingle(),
    db
      .from('receipts')
      .select('mime_type, size_bytes, sha256')
      .eq('payment_id', payment.id)
      .maybeSingle(),
    db.from('profiles').select('id, full_name, email, mobile').in('id', profileIds),
    lateUploadDays(req),
  ]);
  throwIfDbError(orderRes.error ?? checksRes.error ?? receiptRes.error ?? profilesRes.error);

  const order = adminOrderRowSchema.parse(orderRes.data);
  const checks = checksRes.data ? checksRowSchema.parse(checksRes.data) : null;
  const receipt = receiptRes.data ? receiptRowSchema.parse(receiptRes.data) : null;
  const profiles = z.array(profileRowSchema).parse(profilesRes.data);
  const customer = profiles.find((p) => p.id === payment.user_id);
  const reviewer = profiles.find((p) => p.id === payment.reviewed_by);

  // What the checks matched: the other payment's order number, and whether the duplicate is the
  // same file (sha256) or a look-alike image (perceptual hash).
  const [reusedRes, duplicateRes] = await Promise.all([
    checks?.reference_reused_payment_id
      ? db
          .from('payments')
          .select('id, order:orders(order_number)')
          .eq('id', checks.reference_reused_payment_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    checks?.duplicate_receipt_id
      ? db
          .from('receipts')
          .select('sha256, payment:payments(id, order:orders(order_number))')
          .eq('id', checks.duplicate_receipt_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  throwIfDbError(reusedRes.error ?? duplicateRes.error);
  const reused = reusedRes.data ? matchRowSchema.parse(reusedRes.data) : null;
  const duplicate = duplicateRes.data
    ? z.object({ sha256: z.string(), payment: matchRowSchema }).parse(duplicateRes.data)
    : null;

  const orderDetail = toOrderDetail(order, days);
  const hasPending = orderDetail.payments.some((p) => p.status === 'pending');

  return adminPaymentDetailSchema.parse({
    payment: {
      id: payment.id,
      status: payment.status,
      declaredAmountCentavos: payment.declared_amount_centavos,
      approvedAmountCentavos: payment.approved_amount_centavos,
      bankName: payment.bank_name,
      referenceNumber: payment.reference_number,
      transferredOn: payment.transferred_on,
      rejectReason: payment.reject_reason,
      isLate: payment.is_late,
      createdAt: payment.created_at,
      reviewedAt: payment.reviewed_at,
      reviewedByName: reviewer ? (reviewer.full_name ?? reviewer.email) : null,
    },
    checks: {
      // A pending payment is judged with the order's other pending payments against the balance
      // (same rule as the queue view); a decided one keeps its upload-time check.
      amountDiffCentavos:
        payment.status === 'pending'
          ? orderDetail.pendingCentavos - orderDetail.balanceCentavos
          : (checks?.amount_diff_centavos ?? null),
      referenceReused: reused
        ? { paymentId: reused.id, orderNumber: reused.order.order_number }
        : null,
      duplicateReceipt: duplicate
        ? {
            paymentId: duplicate.payment.id,
            orderNumber: duplicate.payment.order.order_number,
            kind: receipt && duplicate.sha256 === receipt.sha256 ? 'exact' : 'lookalike',
          }
        : null,
      isLate: checks?.is_late ?? payment.is_late,
      isFlagged:
        payment.status === 'pending'
          ? orderDetail.pendingCentavos !== orderDetail.balanceCentavos ||
            !!reused ||
            !!duplicate ||
            (checks?.is_late ?? payment.is_late)
          : (checks?.is_flagged ?? false),
    },
    receipt: receipt ? { mimeType: receipt.mime_type, sizeBytes: receipt.size_bytes } : null,
    order: {
      ...orderDetail,
      cancelledAt: order.cancelled_at,
      refundedCentavos: order.refunded_centavos,
    },
    customer: {
      id: payment.user_id,
      name: customer?.full_name ?? null,
      email: customer?.email ?? null,
      mobile: customer?.mobile ?? null,
    },
    // Mirrors reinstate_order (A6): cancelled, nothing refunded, and a late payment waiting or money
    // already approved on it. The database still decides (stock, limits).
    canReinstate:
      order.status === 'cancelled' &&
      order.refunded_centavos === 0 &&
      (hasPending || order.paid_centavos > 0),
    isOwnOrder: order.user_id === getAuth(req).userId,
  });
}

async function detailOr404(req: Request, paymentId: string): Promise<AdminPaymentDetail> {
  const detail = await loadDetail(req, paymentId);
  if (!detail) throw paymentNotFound();
  return detail;
}

adminPaymentsRouter.get('/admin/payments/:id', async (req, res) => {
  res.json(await detailOr404(req, uuidParam(req, paymentNotFound)));
});

// --- receipt link (A10): staff open any receipt; every view is audited --------------------------

const receiptViewSchema = z.object({ storage_path: z.string(), mime_type: receiptMimeTypeSchema });

adminPaymentsRouter.get('/admin/payments/:id/receipt-link', async (req, res) => {
  const paymentId = uuidParam(req, paymentNotFound);
  const service = serviceClient();
  // One call checks the caller is staff, returns the path and writes the receipt.view audit row.
  const { data, error } = await service.rpc('log_receipt_view', {
    p_staff_id: getAuth(req).userId,
    p_payment_id: paymentId,
  });
  throwIfDbError(error);
  const receipt = receiptViewSchema.parse(data);

  const { data: signed, error: signError } = await service.storage
    .from(RECEIPTS_BUCKET)
    .createSignedUrl(receipt.storage_path, RECEIPT_LINK_SECONDS);
  if (signError) throw signError;

  res.json(
    adminReceiptLinkSchema.parse({
      signedPath: withoutOrigin(signed.signedUrl),
      mimeType: receipt.mime_type,
      expiresInSeconds: RECEIPT_LINK_SECONDS,
    }),
  );
});

// --- approve / reject (review_payment) ----------------------------------------------------------

adminPaymentsRouter.post('/admin/payments/:id/approve', async (req, res) => {
  const paymentId = uuidParam(req, paymentNotFound);
  const input = parseRequest(approvePaymentInputSchema, req.body);
  const { error } = await serviceClient().rpc('review_payment', {
    p_staff_id: getAuth(req).userId,
    p_payment_id: paymentId,
    p_decision: 'approve',
    p_approved_amount_centavos: input.approved_amount_centavos,
    p_reason: null,
  });
  throwIfDbError(error);
  res.json(await detailOr404(req, paymentId));
});

adminPaymentsRouter.post('/admin/payments/:id/reject', async (req, res) => {
  const paymentId = uuidParam(req, paymentNotFound);
  const input = parseRequest(rejectPaymentInputSchema, req.body);
  const { error } = await serviceClient().rpc('review_payment', {
    p_staff_id: getAuth(req).userId,
    p_payment_id: paymentId,
    p_decision: 'reject',
    p_approved_amount_centavos: null,
    p_reason: input.reason,
  });
  throwIfDbError(error);
  res.json(await detailOr404(req, paymentId));
});

// --- reinstate a cancelled order after a late receipt (A6) --------------------------------------

const orderNotFound = () => new HttpError(404, 'not_found', 'Order not found');

adminPaymentsRouter.post('/admin/orders/:id/reinstate', async (req, res) => {
  const orderId = uuidParam(req, orderNotFound);
  const input = parseRequest(reinstateOrderInputSchema, req.body ?? {});
  const { data, error } = await serviceClient().rpc('reinstate_order', {
    p_staff_id: getAuth(req).userId,
    p_order_id: orderId,
    p_note: input.note ?? null,
  });
  throwIfDbError(error);
  const order = z.object({ id: z.string(), status: orderStatusSchema }).parse(data);
  res.json(reinstateOrderResultSchema.parse({ orderId: order.id, status: order.status }));
});

import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  ADMIN_ORDERS_PAGE_SIZE,
  IDEMPOTENCY_KEY_HEADER,
  idempotencyKeySchema,
  addOrderNoteInputSchema,
  adminOrderDetailSchema,
  adminOrderListQuerySchema,
  adminOrderListSchema,
  cancelOrderInputSchema,
  orderStatusSchema,
  recordRefundInputSchema,
  setOrderStatusInputSchema,
  type AdminOrderDetail,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { getAuth } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import {
  ORDER_DETAIL_SELECT,
  lateUploadDays,
  orderDetailRowSchema,
  toOrderDetail,
} from '../orders/view.js';
import { likeFilter, profileNames, uuidParam } from './util.js';

// Orders (feature-spec §20, architecture §5, §6, §9 Staff; phase 9). Mounted on the admin router, so
// every route needs a signed-in staff member or owner. Reads run as the caller (RLS: staff read every
// order); every change goes through a database function with the staff id from the verified token,
// which enforces the state machine, writes the order event and the audit row.
export const adminOrdersRouter = Router();

const orderNotFound = () => new HttpError(404, 'not_found', 'Order not found');

// --- list --------------------------------------------------------------------------------------

const listRowSchema = z.object({
  id: z.string(),
  order_number: z.string(),
  kind: z.enum(['onhand', 'preorder']),
  status: orderStatusSchema,
  total_centavos: z.number().int(),
  paid_centavos: z.number().int(),
  refunded_centavos: z.number().int(),
  customer_name: z.string().nullable(),
  customer_email: z.string().nullable(),
  batch_name: z.string().nullable(),
  item_count: z.number().int(),
  courier_name: z.string().nullable(),
  tracking_number: z.string().nullable(),
  placed_at: z.string(),
});

adminOrdersRouter.get('/admin/orders', async (req, res) => {
  const query = parseRequest(adminOrderListQuerySchema, req.query);
  const from = (query.page - 1) * ADMIN_ORDERS_PAGE_SIZE;
  let builder = userClient(req)
    .from('admin_order_list')
    .select('*', { count: 'exact' })
    .order('placed_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, from + ADMIN_ORDERS_PAGE_SIZE - 1);
  if (query.tab !== 'all') builder = builder.eq('status', query.tab);
  const filter = query.q
    ? likeFilter(query.q, ['order_number', 'customer_name', 'customer_email', 'tracking_number'])
    : null;
  if (filter) builder = builder.or(filter);

  const { data, error, count } = await builder;
  // PGRST103: the page is past the end. Show an empty page rather than an error.
  if (error && error.code !== 'PGRST103') throw error;
  const rows = error ? [] : z.array(listRowSchema).parse(data);
  res.json(
    adminOrderListSchema.parse({
      rows: rows.map((r) => ({
        id: r.id,
        orderNumber: r.order_number,
        kind: r.kind,
        status: r.status,
        totalCentavos: r.total_centavos,
        paidCentavos: r.paid_centavos,
        refundedCentavos: r.refunded_centavos,
        customerName: r.customer_name,
        customerEmail: r.customer_email,
        batchName: r.batch_name,
        itemCount: r.item_count,
        courierName: r.courier_name,
        trackingNumber: r.tracking_number,
        placedAt: r.placed_at,
      })),
      page: query.page,
      pageSize: ADMIN_ORDERS_PAGE_SIZE,
      total: count ?? 0,
    }),
  );
});

// --- detail ------------------------------------------------------------------------------------

const adminOrderRowSchema = orderDetailRowSchema.extend({
  user_id: z.string(),
  refunded_centavos: z.number().int(),
  cancel_reason: z.string().nullable(),
  courier_id: z.string().nullable(),
  tracking_number: z.string().nullable(),
  shipped_at: z.string().nullable(),
  delivered_at: z.string().nullable(),
  customer_note: z.string().nullable(),
});

const eventRowSchema = z.object({
  id: z.string(),
  from_status: orderStatusSchema.nullable(),
  to_status: orderStatusSchema,
  actor_id: z.string().nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
});
const noteRowSchema = z.object({
  id: z.string(),
  author_id: z.string(),
  body: z.string(),
  created_at: z.string(),
});
const refundRowSchema = z.object({
  id: z.string(),
  amount_centavos: z.number().int(),
  method: z.string(),
  reference_number: z.string().nullable(),
  reason: z.string(),
  created_by: z.string(),
  created_at: z.string(),
});

const PAID_STATES = ['processing', 'arrived_ph', 'packed', 'shipped', 'delivered'];

/** The fulfilment steps §5 allows next. The database function is the authority; this drives the UI. */
function nextStatuses(status: string, kind: 'onhand' | 'preorder'): string[] {
  switch (status) {
    case 'processing':
      return kind === 'preorder' ? ['arrived_ph'] : ['packed'];
    case 'arrived_ph':
      return ['packed'];
    case 'packed':
      return ['shipped'];
    case 'shipped':
      return ['delivered'];
    default:
      return [];
  }
}

async function loadDetail(req: Request, orderId: string): Promise<AdminOrderDetail | null> {
  const db = userClient(req);
  const { data, error } = await db
    .from('orders')
    .select(
      `${ORDER_DETAIL_SELECT}, user_id, refunded_centavos, cancel_reason, courier_id, tracking_number, ` +
        'shipped_at, delivered_at, customer_note',
    )
    .eq('id', orderId)
    .maybeSingle();
  throwIfDbError(error);
  if (!data) return null;
  const order = adminOrderRowSchema.parse(data);

  const [eventsRes, notesRes, refundsRes, days] = await Promise.all([
    db
      .from('order_events')
      .select('id, from_status, to_status, actor_id, note, created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true }),
    db
      .from('order_notes')
      .select('id, author_id, body, created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false }),
    db
      .from('refunds')
      .select('id, amount_centavos, method, reference_number, reason, created_by, created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true }),
    lateUploadDays(req),
  ]);
  throwIfDbError(eventsRes.error ?? notesRes.error ?? refundsRes.error);
  const events = z.array(eventRowSchema).parse(eventsRes.data);
  const notes = z.array(noteRowSchema).parse(notesRes.data);
  const refunds = z.array(refundRowSchema).parse(refundsRes.data);

  const names = await profileNames(req, [
    order.user_id,
    ...events.map((e) => e.actor_id),
    ...notes.map((n) => n.author_id),
    ...refunds.map((r) => r.created_by),
  ]);
  const { data: customerRow, error: customerError } = await db
    .from('profiles')
    .select('id, full_name, email, mobile')
    .eq('id', order.user_id)
    .maybeSingle();
  throwIfDbError(customerError);

  const detail = toOrderDetail(order, days);
  const hasPending = detail.payments.some((p) => p.status === 'pending');
  return adminOrderDetailSchema.parse({
    order: {
      ...detail,
      cancelledAt: order.cancelled_at,
      cancelReason: order.cancel_reason,
      refundedCentavos: order.refunded_centavos,
      courierId: order.courier_id,
      trackingNumber: order.tracking_number,
      shippedAt: order.shipped_at,
      deliveredAt: order.delivered_at,
      customerNote: order.customer_note,
    },
    customer: {
      id: order.user_id,
      name: (customerRow?.full_name as string | null) ?? null,
      email: (customerRow?.email as string | null) ?? null,
      mobile: (customerRow?.mobile as string | null) ?? null,
    },
    events: events.map((e) => ({
      id: e.id,
      fromStatus: e.from_status,
      toStatus: e.to_status,
      actorName: e.actor_id ? (names.get(e.actor_id) ?? null) : null,
      note: e.note,
      createdAt: e.created_at,
    })),
    notes: notes.map((n) => ({
      id: n.id,
      authorName: names.get(n.author_id) ?? null,
      body: n.body,
      createdAt: n.created_at,
    })),
    refunds: refunds.map((r) => ({
      id: r.id,
      amountCentavos: r.amount_centavos,
      method: r.method,
      referenceNumber: r.reference_number,
      reason: r.reason,
      createdByName: names.get(r.created_by) ?? null,
      createdAt: r.created_at,
    })),
    nextStatuses: nextStatuses(order.status, order.kind),
    // Mirrors cancel_order (staff may cancel unpaid and part-paid orders) and record_refund; the
    // database still decides.
    canCancel: ['awaiting_payment', 'receipt_rejected'].includes(order.status),
    canRefund:
      (PAID_STATES.includes(order.status) || ['cancelled', 'refunded'].includes(order.status)) &&
      order.refunded_centavos < order.paid_centavos,
    canReinstate:
      order.status === 'cancelled' &&
      order.refunded_centavos === 0 &&
      (hasPending || order.paid_centavos > 0),
  });
}

async function detailOr404(req: Request, orderId: string): Promise<AdminOrderDetail> {
  const detail = await loadDetail(req, orderId);
  if (!detail) throw orderNotFound();
  return detail;
}

adminOrdersRouter.get('/admin/orders/:id', async (req, res) => {
  res.json(await detailOr404(req, uuidParam(req, orderNotFound)));
});

// --- changes -----------------------------------------------------------------------------------

adminOrdersRouter.post('/admin/orders/:id/status', async (req, res) => {
  const orderId = uuidParam(req, orderNotFound);
  const input = parseRequest(setOrderStatusInputSchema, req.body);
  const { error } = await serviceClient().rpc('set_order_status', {
    p_actor_id: getAuth(req).userId,
    p_order_id: orderId,
    p_to_status: input.to_status,
    p_note: input.note,
    p_courier_id: input.courier_id ?? null,
    p_tracking_number: input.tracking_number ?? null,
  });
  throwIfDbError(error);
  res.json(await detailOr404(req, orderId));
});

adminOrdersRouter.post('/admin/orders/:id/cancel', async (req, res) => {
  const orderId = uuidParam(req, orderNotFound);
  const input = parseRequest(cancelOrderInputSchema, req.body ?? {});
  const { error } = await serviceClient().rpc('cancel_order', {
    p_actor_id: getAuth(req).userId,
    p_order_id: orderId,
    p_reason: input.reason,
  });
  throwIfDbError(error);
  res.json(await detailOr404(req, orderId));
});

adminOrdersRouter.post('/admin/orders/:id/refunds', async (req, res) => {
  const orderId = uuidParam(req, orderNotFound);
  const input = parseRequest(recordRefundInputSchema, req.body);
  // One key per refund form: a double click or a retry returns the refund already recorded
  // instead of recording it twice (security review M1).
  const key = idempotencyKeySchema.safeParse(req.get(IDEMPOTENCY_KEY_HEADER));
  if (!key.success)
    throw new HttpError(
      400,
      'idempotency_key_required',
      `Send an ${IDEMPOTENCY_KEY_HEADER} header (8 to 200 letters, digits, - _ . :)`,
    );
  const { error } = await serviceClient().rpc('record_refund', {
    p_staff_id: getAuth(req).userId,
    p_order_id: orderId,
    p_amount_centavos: input.amount_centavos,
    p_method: input.method,
    p_reference_number: input.reference_number,
    p_reason: input.reason,
    p_idempotency_key: key.data,
  });
  throwIfDbError(error);
  res.json(await detailOr404(req, orderId));
});

// Internal notes: a plain insert (no money, stock or status). `author_id` is the staff member, so the
// audit trigger on order_notes credits them.
adminOrdersRouter.post('/admin/orders/:id/notes', async (req, res) => {
  const orderId = uuidParam(req, orderNotFound);
  const input = parseRequest(addOrderNoteInputSchema, req.body);
  await detailOr404(req, orderId); // 404 for an unknown order, not a foreign-key 500
  const { error } = await serviceClient()
    .from('order_notes')
    .insert({ order_id: orderId, author_id: getAuth(req).userId, body: input.body });
  throwIfDbError(error);
  res.status(201).json(await detailOr404(req, orderId));
});

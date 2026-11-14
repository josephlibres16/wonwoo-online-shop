import type { Request } from 'express';
import { z } from 'zod';
import {
  formatAddress,
  type CustomerOrder,
  type OrderDetail,
  type OrderSummary,
  type Payment,
  type PlacedOrder,
} from '@wonwoo/shared';
import { userClient } from '../../db/userClient.js';
import { toOne } from '../catalog/mappers.js';

// How an order reads to its customer: shared by the order-placed page (checkout) and the order page.
// Rows are read as the caller, so RLS limits them to the customer's own orders.

export const ORDER_SELECT =
  'id, order_number, kind, status, subtotal_centavos, shipping_fee_centavos, packaging_fee_centavos, ' +
  'total_centavos, paid_centavos, payment_due_at, courier_name, shipping_address, ' +
  'batch:preorder_batches(name, eta_text), ' +
  'items:order_items(variant_id, product_name, variant_name, sku, unit_price_centavos, qty, pob_qty, ' +
  'created_at, product:products(pob:pob_offers(id)))';

export const ORDER_DETAIL_SELECT =
  `${ORDER_SELECT}, placed_at, cancelled_at, cancelled_unpaid, ` +
  'payments(id, status, declared_amount_centavos, approved_amount_centavos, bank_name, ' +
  'reference_number, transferred_on, reject_reason, is_late, created_at)';

export const orderRowSchema = z.object({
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
type OrderRow = z.infer<typeof orderRowSchema>;

const paymentRowSchema = z.object({
  id: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  declared_amount_centavos: z.number().int(),
  approved_amount_centavos: z.number().int().nullable(),
  bank_name: z.string(),
  reference_number: z.string(),
  transferred_on: z.string(),
  reject_reason: z.string().nullable(),
  is_late: z.boolean(),
  created_at: z.string(),
});

export const orderDetailRowSchema = orderRowSchema.extend({
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  cancelled_unpaid: z.boolean(),
  payments: z.array(paymentRowSchema),
});
type OrderDetailRow = z.infer<typeof orderDetailRowSchema>;

/** What the customer's own pages read: the detail plus the timeline and tracking (phase 10). */
export const CUSTOMER_ORDER_SELECT =
  `${ORDER_DETAIL_SELECT}, tracking_number, shipped_at, delivered_at, ` +
  'events:order_events(from_status, to_status, note, created_at)';

export const customerOrderRowSchema = orderDetailRowSchema.extend({
  tracking_number: z.string().nullable(),
  shipped_at: z.string().nullable(),
  delivered_at: z.string().nullable(),
  events: z.array(
    z.object({
      from_status: z.string().nullable(),
      to_status: z.string(),
      note: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
});
type CustomerOrderRow = z.infer<typeof customerOrderRowSchema>;

const str = (v: unknown) => (typeof v === 'string' ? v : null);

/** Public setting (A6): how many days after an unpaid cancellation a late receipt is accepted. */
export async function lateUploadDays(req: Request): Promise<number> {
  const { data, error } = await userClient(req)
    .from('settings')
    .select('value')
    .eq('key', 'late_upload_days')
    .maybeSingle();
  if (error) throw error;
  const n = Number(data?.value);
  return Number.isInteger(n) && n >= 0 ? n : 7;
}

/** Still owed: the order total less approved payments (A1). Pending payments do not count yet. */
export const balanceDue = (o: { total_centavos: number; paid_centavos: number }) =>
  Math.max(o.total_centavos - o.paid_centavos, 0);

export function toPlacedOrder(o: OrderRow): PlacedOrder {
  const a = o.shipping_address;
  return {
    id: o.id,
    orderNumber: o.order_number,
    kind: o.kind,
    batch:
      o.kind === 'preorder' && o.batch ? { name: o.batch.name, etaText: o.batch.eta_text } : null,
    status: o.status as PlacedOrder['status'],
    subtotalCentavos: o.subtotal_centavos,
    shippingFeeCentavos: o.shipping_fee_centavos,
    packagingFeeCentavos: o.packaging_fee_centavos,
    totalCentavos: o.total_centavos,
    paidCentavos: o.paid_centavos,
    balanceCentavos: balanceDue(o),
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
}

const PAID_STATES = new Set(['processing', 'arrived_ph', 'packed', 'shipped', 'delivered']);

/**
 * Whether the order takes a payment now. Mirrors submit_payment (migration 17), which still decides:
 * unpaid, rejected or under review with money still owed; a top-up on a paid order that is short;
 * or cancelled for non-payment, nothing paid, within `late_upload_days` (A6).
 */
export function paymentWindow(
  o: Pick<
    OrderDetailRow,
    'status' | 'total_centavos' | 'paid_centavos' | 'cancelled_unpaid' | 'cancelled_at'
  >,
  pendingCentavos: number,
  lateUploadDays: number,
  now = Date.now(),
): { canPay: boolean; late: boolean } {
  const owed = balanceDue(o) - pendingCentavos;
  switch (o.status) {
    case 'awaiting_payment':
    case 'receipt_rejected':
      return { canPay: true, late: false };
    case 'under_review':
      return { canPay: owed > 0, late: false };
    case 'cancelled': {
      const within =
        o.cancelled_unpaid &&
        o.paid_centavos === 0 &&
        !!o.cancelled_at &&
        now - Date.parse(o.cancelled_at) <= lateUploadDays * 86_400_000;
      return { canPay: within && owed > 0, late: within };
    }
    default:
      return { canPay: PAID_STATES.has(o.status) && owed > 0, late: false };
  }
}

export function toOrderDetail(o: OrderDetailRow, lateUploadDays: number): OrderDetail {
  const payments: Payment[] = [...o.payments]
    .sort((x, y) => x.created_at.localeCompare(y.created_at))
    .map((p) => ({
      id: p.id,
      status: p.status,
      declaredAmountCentavos: p.declared_amount_centavos,
      approvedAmountCentavos: p.approved_amount_centavos,
      bankName: p.bank_name,
      referenceNumber: p.reference_number,
      transferredOn: p.transferred_on,
      rejectReason: p.reject_reason,
      isLate: p.is_late,
      createdAt: p.created_at,
    }));
  const pendingCentavos = payments
    .filter((p) => p.status === 'pending')
    .reduce((sum, p) => sum + p.declaredAmountCentavos, 0);
  const { canPay, late } = paymentWindow(o, pendingCentavos, lateUploadDays);
  return {
    ...toPlacedOrder(o),
    placedAt: o.placed_at,
    cancelledUnpaid: o.cancelled_unpaid,
    payments,
    pendingCentavos,
    canPay,
    lateUpload: late,
  };
}

/** A customer may cancel only while nothing is approved and no receipt waits for review (A5). */
export const customerCanCancel = (o: { status: string; paid_centavos: number }) =>
  (o.status === 'awaiting_payment' || o.status === 'receipt_rejected') && o.paid_centavos === 0;

export function toCustomerOrder(o: CustomerOrderRow, lateUploadDays: number): CustomerOrder {
  return {
    ...toOrderDetail(o, lateUploadDays),
    events: [...o.events]
      .sort((x, y) => x.created_at.localeCompare(y.created_at))
      .map((e) => ({
        fromStatus: e.from_status as CustomerOrder['status'] | null,
        toStatus: e.to_status as CustomerOrder['status'],
        note: e.note,
        createdAt: e.created_at,
      })),
    trackingNumber: o.tracking_number,
    shippedAt: o.shipped_at,
    deliveredAt: o.delivered_at,
    canCancel: customerCanCancel(o),
    canMarkReceived: o.status === 'shipped',
  };
}

export function toOrderSummary(o: CustomerOrderRow, lateUploadDays: number): OrderSummary {
  const d = toCustomerOrder(o, lateUploadDays);
  const rejected = [...d.payments].reverse().find((p) => p.status === 'rejected');
  return {
    id: d.id,
    orderNumber: d.orderNumber,
    kind: d.kind,
    batch: d.batch,
    status: d.status,
    placedAt: d.placedAt,
    totalCentavos: d.totalCentavos,
    paidCentavos: d.paidCentavos,
    balanceCentavos: d.balanceCentavos,
    paymentDueAt: d.paymentDueAt,
    courierName: d.courierName,
    trackingNumber: d.trackingNumber,
    rejectReason: d.status === 'receipt_rejected' ? (rejected?.rejectReason ?? null) : null,
    canPay: d.canPay,
    partPaid: d.paidCentavos > 0 && d.balanceCentavos > 0,
    items: d.items.map((i) => ({
      productName: i.productName,
      variantName: i.variantName,
      qty: i.qty,
    })),
  };
}

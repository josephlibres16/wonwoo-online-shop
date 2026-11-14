import { z } from 'zod';
import { orderStatusSchema, type OrderStatusValue } from './checkout.js';
import { productTypeSchema } from './catalog.js';
import { centavosSchema } from './money.js';

// Customer account contracts (phase 10): the My orders list and account deletion.

/** The status tabs on My orders. Each one is a group of order statuses. */
export const ORDER_FILTERS = [
  'all',
  'to_pay',
  'under_review',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
] as const;
export const orderFilterSchema = z.enum(ORDER_FILTERS);
export type OrderFilter = z.infer<typeof orderFilterSchema>;

export const ORDER_FILTER_LABELS: Record<OrderFilter, string> = {
  all: 'All',
  to_pay: 'To pay',
  under_review: 'Under review',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** Statuses behind each tab ('all' is every status). */
export const ORDER_FILTER_STATUSES: Record<Exclude<OrderFilter, 'all'>, OrderStatusValue[]> = {
  to_pay: ['awaiting_payment', 'receipt_rejected'],
  under_review: ['under_review'],
  processing: ['processing', 'arrived_ph', 'packed'],
  shipped: ['shipped'],
  delivered: ['delivered'],
  cancelled: ['cancelled', 'refunded'],
};

export function orderFilterOf(status: OrderStatusValue): Exclude<OrderFilter, 'all'> {
  for (const [filter, statuses] of Object.entries(ORDER_FILTER_STATUSES)) {
    if (statuses.includes(status)) return filter as Exclude<OrderFilter, 'all'>;
  }
  return 'processing';
}

export const ORDERS_PAGE_SIZE = 10;

export const orderListQuerySchema = z.object({
  status: orderFilterSchema.default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** One card on My orders. */
export const orderSummarySchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  kind: productTypeSchema,
  batch: z.object({ name: z.string(), etaText: z.string().nullable() }).nullable(),
  status: orderStatusSchema,
  placedAt: z.string(),
  totalCentavos: centavosSchema,
  paidCentavos: centavosSchema,
  balanceCentavos: centavosSchema,
  paymentDueAt: z.string().nullable(),
  courierName: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  /** Why the latest receipt was rejected, while the order waits for a new one. */
  rejectReason: z.string().nullable(),
  /** The order takes a payment now (upload a receipt, or pay a balance). */
  canPay: z.boolean(),
  /** Some money is approved but a balance remains. */
  partPaid: z.boolean(),
  items: z.array(
    z.object({
      productName: z.string(),
      variantName: z.string(),
      qty: z.number().int().positive(),
    }),
  ),
});
export type OrderSummary = z.infer<typeof orderSummarySchema>;

export const orderListSchema = z.object({
  orders: z.array(orderSummarySchema),
  /** Orders per tab, for the badges (all tabs, whatever the current filter). */
  counts: z.record(orderFilterSchema, z.number().int().nonnegative()),
  page: z.number().int().positive(),
  pageCount: z.number().int().positive(),
});
export type OrderList = z.infer<typeof orderListSchema>;

/** POST /me/delete: the password confirms it is the owner of the account. */
export const deleteAccountInputSchema = z.strictObject({
  password: z.string().min(1, 'Enter your password').max(200),
});
export type DeleteAccountInput = z.infer<typeof deleteAccountInputSchema>;

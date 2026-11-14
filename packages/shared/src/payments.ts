import { z } from 'zod';
import { orderStatusSchema, placedOrderSchema } from './checkout.js';
import { centavosSchema } from './money.js';

// Receipt upload and payments (architecture §8, phase 7). The file goes from the browser straight to
// the private bucket with a one-time signed link; the API then checks the stored file and calls
// submit_payment. Money is integer centavos.

/** Largest receipt the shop takes (the bucket enforces the same limit). */
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const RECEIPT_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const receiptMimeTypeSchema = z.enum(RECEIPT_MIME_TYPES);
export type ReceiptMimeType = z.infer<typeof receiptMimeTypeSchema>;
/** For the file picker's `accept`. */
export const RECEIPT_ACCEPT = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf';

/** Today's date in the Philippines as YYYY-MM-DD (transfer dates are PH dates). */
export function manilaToday(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** POST /orders/:id/receipt-uploads: what the browser is about to upload (checked again later). */
export const receiptUploadInputSchema = z.object({
  content_type: receiptMimeTypeSchema,
  size_bytes: z.number().int().positive().max(RECEIPT_MAX_BYTES, 'Receipts can be up to 5 MB'),
});
export type ReceiptUploadInput = z.infer<typeof receiptUploadInputSchema>;

/**
 * A signed Storage link without its origin (`/storage/v1/...?token=...`). The browser prefixes its
 * own Supabase URL, so it works even when the API reaches Supabase on an internal host (Docker).
 */
export const signedStoragePathSchema = z.string().startsWith('/storage/v1/');

/**
 * A one-time signed upload link for a path the server chose. The browser sends the file with
 * `PUT {SUPABASE_URL}{signedPath}` and then confirms it with `uploadId`.
 */
export const receiptUploadSchema = z.object({
  uploadId: z.uuid(),
  signedPath: signedStoragePathSchema,
});
export type ReceiptUpload = z.infer<typeof receiptUploadSchema>;

const isoDate = z.iso.date('Enter the date of the transfer');

/** POST /orders/:id/payments: the stored upload plus the transfer details. */
export const submitPaymentInputSchema = z.object({
  upload_id: z.uuid(),
  amount_centavos: z
    .number()
    .int()
    .positive('Enter the amount you sent')
    .max(100_000_000, 'Check the amount you sent'),
  reference_number: z
    .string()
    .trim()
    .min(1, 'Enter the reference number')
    .max(100, 'Keep the reference number under 100 characters'),
  transferred_on: isoDate.refine((d) => d <= manilaToday(), {
    error: 'The transfer date cannot be in the future',
  }),
  bank_account_id: z.uuid('Choose the account you paid into'),
});
export type SubmitPaymentInput = z.infer<typeof submitPaymentInputSchema>;

export const paymentStatusSchema = z.enum(['pending', 'approved', 'rejected']);
export type PaymentStatusValue = z.infer<typeof paymentStatusSchema>;

/** One transfer on an order, as its customer sees it (no fraud-check results). */
export const paymentSchema = z.object({
  id: z.string(),
  status: paymentStatusSchema,
  declaredAmountCentavos: centavosSchema,
  /** Set once approved: the amount the shop actually received (A1). */
  approvedAmountCentavos: centavosSchema.nullable(),
  bankName: z.string(),
  referenceNumber: z.string(),
  transferredOn: z.string(),
  /** Why staff rejected it (shown to the customer). */
  rejectReason: z.string().nullable(),
  isLate: z.boolean(),
  createdAt: z.string(),
});
export type Payment = z.infer<typeof paymentSchema>;

/** GET /orders/:orderNumber: the order with its payments and what is still owed. */
export const orderDetailSchema = placedOrderSchema.extend({
  placedAt: z.string(),
  cancelledUnpaid: z.boolean(),
  payments: z.array(paymentSchema),
  /** Declared amounts of payments still waiting for review. */
  pendingCentavos: centavosSchema,
  /** The order can take a payment now (mirrors submit_payment). */
  canPay: z.boolean(),
  /** A payment now would be a late one (A6: the order was cancelled for non-payment). */
  lateUpload: z.boolean(),
});
export type OrderDetail = z.infer<typeof orderDetailSchema>;

/** One step of an order's history (order_events), as its customer sees it. */
export const customerOrderEventSchema = z.object({
  /** Null for the first event ("Order placed"). */
  fromStatus: orderStatusSchema.nullable(),
  toStatus: orderStatusSchema,
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type CustomerOrderEvent = z.infer<typeof customerOrderEventSchema>;

/** The order as its customer reads it on the order page: detail plus timeline and actions. */
export const customerOrderSchema = orderDetailSchema.extend({
  events: z.array(customerOrderEventSchema),
  trackingNumber: z.string().nullable(),
  shippedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  /** Unpaid and cancellable by the customer (A5: nothing approved yet). */
  canCancel: z.boolean(),
  /** Shipped: the customer can confirm "Order received". */
  canMarkReceived: z.boolean(),
});
export type CustomerOrder = z.infer<typeof customerOrderSchema>;

export const orderDetailResponseSchema = z.object({ order: customerOrderSchema });

export const submitPaymentResultSchema = z.object({
  paymentId: z.string(),
  order: customerOrderSchema,
});
export type SubmitPaymentResult = z.infer<typeof submitPaymentResultSchema>;

/** GET /payments/:id/receipt-link: a short-lived link to the customer's own receipt (A10). */
export const receiptLinkSchema = z.object({
  signedPath: signedStoragePathSchema,
  mimeType: receiptMimeTypeSchema,
  expiresInSeconds: z.number().int().positive(),
});
export type ReceiptLink = z.infer<typeof receiptLinkSchema>;

import { z } from 'zod';
import { userRoleSchema } from './auth.js';
import { orderStatusSchema } from './checkout.js';
import { centavosSchema } from './money.js';
import {
  orderDetailSchema,
  paymentSchema,
  paymentStatusSchema,
  receiptLinkSchema,
  receiptMimeTypeSchema,
} from './payments.js';

// Admin payment verification (feature-spec §19, architecture §9 Staff; phase 8). Money is integer
// centavos. Request bodies use snake_case like the rest of the API; responses use camelCase.

/** Queue tabs. Pending and flagged are oldest first; approved and rejected newest reviewed first. */
export const ADMIN_PAYMENT_TABS = ['pending', 'flagged', 'approved', 'rejected', 'all'] as const;
export const adminPaymentTabSchema = z.enum(ADMIN_PAYMENT_TABS);
export type AdminPaymentTab = z.infer<typeof adminPaymentTabSchema>;

export const ADMIN_PAYMENTS_PAGE_SIZE = 20;

/** GET /admin/payments: query string. */
export const adminPaymentQueueQuerySchema = z.object({
  tab: adminPaymentTabSchema.default('pending'),
  /** Order number, reference number, customer name or email. */
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type AdminPaymentQueueQuery = z.infer<typeof adminPaymentQueueQuerySchema>;

/** The auto-check results in short form, for the queue's chip (staff-only). */
export const adminCheckSummarySchema = z.object({
  /**
   * Pending payment: all pending payments on the order minus the balance still owed (negative =
   * short). Approved or rejected payment: the check taken at upload. Null for rows without checks.
   */
  amountDiffCentavos: z.number().int().nullable(),
  referenceReused: z.boolean(),
  duplicateReceipt: z.boolean(),
  isLate: z.boolean(),
  isFlagged: z.boolean(),
});
export type AdminCheckSummary = z.infer<typeof adminCheckSummarySchema>;

export const adminPaymentRowSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  orderNumber: z.string(),
  orderStatus: orderStatusSchema,
  totalCentavos: centavosSchema,
  /** Total less approved payments. */
  balanceCentavos: centavosSchema,
  /** Every pending payment on the order together; a pending row's check compares this to the balance. */
  pendingTotalCentavos: centavosSchema,
  customerName: z.string().nullable(),
  customerEmail: z.string().nullable(),
  bankName: z.string(),
  declaredAmountCentavos: centavosSchema,
  approvedAmountCentavos: centavosSchema.nullable(),
  referenceNumber: z.string(),
  status: paymentStatusSchema,
  createdAt: z.string(),
  reviewedAt: z.string().nullable(),
  checks: adminCheckSummarySchema,
});
export type AdminPaymentRow = z.infer<typeof adminPaymentRowSchema>;

export const adminPaymentQueueSchema = z.object({
  rows: z.array(adminPaymentRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type AdminPaymentQueue = z.infer<typeof adminPaymentQueueSchema>;

/** GET /admin/payments/stats: the stat cards and the sidebar badge. "Today" is the Manila date. */
export const adminPaymentStatsSchema = z.object({
  pendingCount: z.number().int(),
  oldestPendingAt: z.string().nullable(),
  flaggedCount: z.number().int(),
  approvedTodayCount: z.number().int(),
  approvedTodayCentavos: centavosSchema,
  /** Unpaid orders whose payment deadline is within 6 hours. */
  dueSoonCount: z.number().int(),
});
export type AdminPaymentStats = z.infer<typeof adminPaymentStatsSchema>;

/** Another payment a check matched, so staff can look at it. */
export const matchedPaymentSchema = z.object({
  paymentId: z.string(),
  orderNumber: z.string(),
});

/** The full auto-check results for one payment (staff-only, never sent to customers). */
export const adminPaymentChecksSchema = z.object({
  amountDiffCentavos: z.number().int().nullable(),
  /** The first earlier payment with the same normalised reference number. */
  referenceReused: matchedPaymentSchema.nullable(),
  /** An earlier receipt with the same file (exact) or a perceptual hash within 8 bits (look-alike). */
  duplicateReceipt: matchedPaymentSchema
    .extend({ kind: z.enum(['exact', 'lookalike']) })
    .nullable(),
  isLate: z.boolean(),
  isFlagged: z.boolean(),
});
export type AdminPaymentChecks = z.infer<typeof adminPaymentChecksSchema>;

/** One transfer as staff see it: the customer's view plus who reviewed it and when. */
export const adminPaymentSchema = paymentSchema.extend({
  reviewedAt: z.string().nullable(),
  reviewedByName: z.string().nullable(),
});
export type AdminPayment = z.infer<typeof adminPaymentSchema>;

/** GET /admin/payments/:id: everything the detail panel shows. */
export const adminPaymentDetailSchema = z.object({
  payment: adminPaymentSchema,
  checks: adminPaymentChecksSchema,
  receipt: z.object({ mimeType: receiptMimeTypeSchema, sizeBytes: z.number().int() }).nullable(),
  /** The order with its items, totals, balance due and every payment on it. */
  order: orderDetailSchema.extend({
    cancelledAt: z.string().nullable(),
    refundedCentavos: centavosSchema,
  }),
  customer: z.object({
    id: z.string(),
    name: z.string().nullable(),
    email: z.string().nullable(),
    mobile: z.string().nullable(),
  }),
  /** A late receipt on a cancelled, unrefunded order that can be brought back (A6). */
  canReinstate: z.boolean(),
  /** The order belongs to the staff member looking at it: they cannot review it. */
  isOwnOrder: z.boolean(),
});
export type AdminPaymentDetail = z.infer<typeof adminPaymentDetailSchema>;

/** GET /admin/payments/:id/receipt-link: same shape as the customer's link. */
export const adminReceiptLinkSchema = receiptLinkSchema;

const MAX_CENTAVOS = 100_000_000;

/** POST /admin/payments/:id/approve: the amount actually received (A1). */
export const approvePaymentInputSchema = z.object({
  approved_amount_centavos: z
    .number()
    .int('Enter the amount in centavos')
    .positive('Enter the amount actually received')
    .max(MAX_CENTAVOS, 'Check the amount'),
});
export type ApprovePaymentInput = z.infer<typeof approvePaymentInputSchema>;

/** POST /admin/payments/:id/reject: shown to the customer. */
export const rejectPaymentInputSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Tell the customer why the receipt was rejected')
    .max(500, 'Keep the reason under 500 characters'),
});
export type RejectPaymentInput = z.infer<typeof rejectPaymentInputSchema>;

/** POST /admin/orders/:id/reinstate (A6). */
export const reinstateOrderInputSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ReinstateOrderInput = z.infer<typeof reinstateOrderInputSchema>;

export const reinstateOrderResultSchema = z.object({
  orderId: z.string(),
  status: orderStatusSchema,
});

// Audit log (owner only) ---------------------------------------------------------------------------

export const AUDIT_LOG_PAGE_SIZE = 50;

export const auditLogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  /** Exact action, e.g. `payment.approve`, or a prefix ending in a dot, e.g. `payment.`. */
  action: z
    .string()
    .trim()
    .regex(/^[a-z_]+(\.[a-z_]*)?$/, 'Unknown action')
    .max(60)
    .optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

export const auditLogEntrySchema = z.object({
  id: z.number().int(),
  createdAt: z.string(),
  actorId: z.string().nullable(),
  actorName: z.string().nullable(),
  actorEmail: z.string().nullable(),
  actorRole: userRoleSchema.nullable(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

export const auditLogPageSchema = z.object({
  rows: z.array(auditLogEntrySchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;

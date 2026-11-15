import { HttpError } from '../middleware/errorHandler.js';

// The transaction functions raise SQLSTATE P0001 with a stable code in HINT and optional JSON in
// DETAIL (architecture §6, phase 2 notes). This maps them to the API's error shape. Codes are sent
// to the client in lower case; the message is the function's own (written for shoppers).

const statusByCode: Record<string, number> = {
  // The cart cannot be ordered as it is: the shopper changes the cart and tries again.
  SOLD_OUT: 409,
  LIMIT_EXCEEDED: 409,
  PAST_CUTOFF: 409,
  NOT_YET_OPEN: 409,
  ITEM_UNAVAILABLE: 409,
  CART_EMPTY: 409,
  STORE_CLOSED: 409,
  ADDRESS_LIMIT: 409,
  // The order cannot take this payment (submit_payment).
  RECEIPT_ALREADY_USED: 409,
  ORDER_CANCELLED: 409,
  ORDER_CLOSED: 409,
  LATE_WINDOW_PASSED: 409,
  TOO_MANY_PENDING: 409,
  // The receipt file was deleted after the retention period.
  RECEIPT_DELETED: 410,
  // Staff review and reinstatement (review_payment, reinstate_order): the state moved on.
  ALREADY_REVIEWED: 409,
  INVALID_TRANSITION: 409,
  NO_PENDING_PAYMENT: 409,
  // Fulfilment, refunds and stock (set_order_status, record_refund, set_stock, mark_batch_arrived).
  BATCH_STILL_OPEN: 409,
  REFUND_NOT_ALLOWED: 409,
  REFUND_EXCEEDS_PAID: 409,
  STOCK_BELOW_RESERVED: 409,
  ORDER_PART_PAID: 409,
  NO_HARD_DELETE: 409,
  ACCOUNT_HAS_OPEN_ORDERS: 409,
  EMAIL_NOT_CONFIRMED: 409,
  // Not allowed for this account.
  SELF_REVIEW: 403,
  CONSENT_REQUIRED: 403,
  ACCOUNT_BLOCKED: 403,
  FORBIDDEN: 403,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  // Bad input that got past the zod schemas.
  INVALID_ADDRESS: 400,
  INVALID_COURIER: 400,
  INVALID_QTY: 400,
  INVALID_CART: 400,
  INVALID_IDEMPOTENCY_KEY: 400,
  INVALID_AMOUNT: 400,
  REFERENCE_REQUIRED: 400,
  INVALID_DATE: 400,
  INVALID_RECEIPT: 400,
  INVALID_BANK_ACCOUNT: 400,
  INVALID_DECISION: 400,
  REASON_REQUIRED: 400,
  TRACKING_REQUIRED: 400,
  COURIER_REQUIRED: 400,
  INVALID_REFUND: 400,
  INVALID_STOCK: 400,
  INVALID_ROLE: 400,
};

interface PgError {
  code?: string;
  message?: string;
  hint?: string | null;
  details?: string | null;
}

function isPgError(err: unknown): err is PgError {
  return typeof err === 'object' && err !== null && 'code' in err && 'message' in err;
}

/** Deadlock or serialization failure: the transaction rolled back and can be retried as a whole. */
export function isRetryableDbError(err: unknown): boolean {
  return isPgError(err) && (err.code === '40P01' || err.code === '40001');
}

/** A database function's business error as an HttpError, or the original error (a 500). */
export function mapDbError(err: unknown): unknown {
  if (!isPgError(err) || err.code !== 'P0001' || !err.hint) return err;
  const status = statusByCode[err.hint];
  if (!status) return err;
  let details: unknown;
  if (err.details) {
    try {
      details = JSON.parse(err.details);
    } catch {
      details = undefined;
    }
  }
  // SOLD_OUT carries the exact units left; the shop never shows stock counts (security review X12).
  if (details && typeof details === 'object' && 'available' in details) {
    const rest = { ...(details as Record<string, unknown>) };
    delete rest.available;
    details = rest;
  }
  return new HttpError(status, err.hint.toLowerCase(), err.message ?? 'Request refused', details);
}

/** Throws the mapped error when a supabase-js call returned one. */
export function throwIfDbError(error: unknown): void {
  if (error) throw mapDbError(error);
}

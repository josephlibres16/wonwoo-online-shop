import type { Request, RequestHandler, Response } from 'express';
import { serviceClient } from '../db/serviceClient.js';
import { clientIp } from '../lib/clientIp.js';
import { HttpError } from './errorHandler.js';

// Rate limits (architecture §9 Cross-cutting; security review R1). The counter lives in Postgres
// (`check_rate_limit`, a fixed window per key) because a serverless API has no shared memory.
// Login, sign-up and password reset go straight to Supabase Auth and are limited there.

export interface RateLimitRule {
  /** Short stable name; part of the counter key. */
  name: string;
  max: number;
  windowSeconds: number;
  /**
   * `user`: the signed-in account (use after `authenticate`). `ip`: the caller's address.
   * `key`: the route builds the key and calls `enforceRateLimit` itself (e.g. per email address).
   */
  by: 'user' | 'ip' | 'key';
}

/** True while the key is within the limit. Replaceable in tests. */
export type RateLimitCheck = (key: string, windowSeconds: number, max: number) => Promise<boolean>;

const databaseCheck: RateLimitCheck = async (key, windowSeconds, max) => {
  const { data, error } = await serviceClient().rpc('check_rate_limit', {
    p_key: key,
    p_window_seconds: windowSeconds,
    p_max: max,
  });
  if (error) throw new Error(`check_rate_limit failed: ${error.message}`);
  return data === true;
};

export function rateLimitKey(rule: RateLimitRule, req: Request): string {
  if (rule.by === 'user') {
    // A wiring mistake (limit placed before `authenticate`) must not become one shared bucket.
    if (!req.auth) throw new Error(`rate limit "${rule.name}" needs authenticate before it`);
    return `${rule.name}:u:${req.auth.userId}`;
  }
  if (rule.by === 'key') throw new Error(`rate limit "${rule.name}" needs enforceRateLimit`);
  return `${rule.name}:ip:${clientIp(req)}`;
}

/** Counts one call against `key`; throws 429 `rate_limited` (with Retry-After) when over the limit. */
export async function enforceRateLimit(
  rule: RateLimitRule,
  key: string,
  res: Response,
  check: RateLimitCheck = databaseCheck,
): Promise<void> {
  const allowed = await check(key, rule.windowSeconds, rule.max);
  if (!allowed) {
    // Fixed windows start on multiples of the window length, so this is when the count resets.
    const now = Math.floor(Date.now() / 1000);
    res.setHeader('Retry-After', String(rule.windowSeconds - (now % rule.windowSeconds)));
    throw new HttpError(
      429,
      'rate_limited',
      'Too many requests. Please wait a little and try again.',
    );
  }
}

export function rateLimit(
  rule: RateLimitRule,
  check: RateLimitCheck = databaseCheck,
): RequestHandler {
  return async (req, res, next) => {
    await enforceRateLimit(rule, rateLimitKey(rule, req), res, check);
    next();
  };
}

const MINUTE = 60;
const HOUR = 3600;

/** Every limit in one place (the numbers are in docs/architecture.md §9 and docs/security-review.md). */
export const limits = {
  checkout: { name: 'checkout', max: 20, windowSeconds: HOUR, by: 'user' },
  checkoutPreview: { name: 'checkout-preview', max: 60, windowSeconds: MINUTE, by: 'user' },
  receiptUpload: { name: 'receipt-upload', max: 10, windowSeconds: HOUR, by: 'user' },
  paymentSubmit: { name: 'payment-submit', max: 20, windowSeconds: HOUR, by: 'user' },
  // Each submit decodes an image; this caps one address running many accounts (security review X4).
  paymentSubmitIp: { name: 'payment-submit-ip', max: 120, windowSeconds: HOUR, by: 'ip' },
  accountDelete: { name: 'account-delete', max: 5, windowSeconds: 15 * MINUTE, by: 'user' },
  profileUpdate: { name: 'profile-update', max: 30, windowSeconds: MINUTE, by: 'user' },
  cartWrite: { name: 'cart-write', max: 120, windowSeconds: MINUTE, by: 'user' },
  addressWrite: { name: 'address-write', max: 30, windowSeconds: MINUTE, by: 'user' },
  orderAction: { name: 'order-action', max: 30, windowSeconds: MINUTE, by: 'user' },
  mediaUpload: { name: 'media-upload', max: 60, windowSeconds: HOUR, by: 'user' },
  guestCart: { name: 'guest-cart', max: 60, windowSeconds: MINUTE, by: 'ip' },
  catalog: { name: 'catalog', max: 120, windowSeconds: MINUTE, by: 'ip' },
  suggest: { name: 'suggest', max: 60, windowSeconds: MINUTE, by: 'ip' },
  // Many Philippine mobile users share one address (carrier NAT), so the per-address number is high;
  // the per-email one stops anyone cancelling a stranger's pending sign-up over and over (X5).
  signupPrepare: { name: 'signup-prepare', max: 30, windowSeconds: 10 * MINUTE, by: 'ip' },
  signupPrepareEmail: { name: 'signup-prepare-email', max: 5, windowSeconds: HOUR, by: 'key' },
} as const satisfies Record<string, RateLimitRule>;

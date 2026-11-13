import { MAX_CART_LINES, MAX_CART_QTY, guestCartSchema, type CartLineInput } from '@wonwoo/shared';

// A guest's cart lives in this browser only (spec §7) and is merged into the account at login.
// Storage can be blocked (private mode) or cleared: every access is wrapped, and an unreadable or
// malformed cart is treated as empty.

export const GUEST_CART_KEY = 'wonwoo.cart.v1';

export function readGuestCart(): CartLineInput[] {
  try {
    const raw = localStorage.getItem(GUEST_CART_KEY);
    if (!raw) return [];
    const parsed = guestCartSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.items : [];
  } catch {
    return [];
  }
}

export function writeGuestCart(items: CartLineInput[]): void {
  try {
    if (items.length === 0) localStorage.removeItem(GUEST_CART_KEY);
    else localStorage.setItem(GUEST_CART_KEY, JSON.stringify({ items }));
  } catch {
    // Storage blocked: the cart lasts for this page only.
  }
}

export const countUnits = (items: CartLineInput[]) => items.reduce((sum, l) => sum + l.qty, 0);

/** Adds (`add`) or sets the quantity of a line; quantities are capped at 99, lines at 50. */
export function upsertLine(
  items: CartLineInput[],
  variantId: string,
  qty: number,
  add: boolean,
): CartLineInput[] {
  const existing = items.find((i) => i.variantId === variantId);
  if (existing) {
    const next = Math.min(add ? existing.qty + qty : qty, MAX_CART_QTY);
    return items.map((i) => (i.variantId === variantId ? { ...i, qty: next } : i));
  }
  if (items.length >= MAX_CART_LINES) throw new Error('Your cart is full (50 different items).');
  return [...items, { variantId, qty: Math.min(qty, MAX_CART_QTY) }];
}

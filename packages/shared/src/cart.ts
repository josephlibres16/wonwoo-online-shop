import { z } from 'zod';
import { productTypeSchema } from './catalog.js';
import { centavosSchema } from './money.js';

// Cart contracts (architecture §9, phase 6). Nothing in the cart is reserved: stock, cut-off, limits
// and POB are decided by `place_order` at checkout. The issues below are warnings for display.

export const MAX_CART_QTY = 99;
export const MAX_CART_LINES = 50;

export const cartQtySchema = z.number().int().min(1).max(MAX_CART_QTY);

/** One line of a guest cart held in the browser, or one line sent to merge / add. */
export const cartLineInputSchema = z.object({
  variantId: z.uuid(),
  qty: cartQtySchema,
});
export type CartLineInput = z.infer<typeof cartLineInputSchema>;

export const guestCartSchema = z.object({
  items: z.array(cartLineInputSchema).max(MAX_CART_LINES),
});
export type GuestCart = z.infer<typeof guestCartSchema>;

/** POST /cart/items (add to what is there) and PUT /cart/items/:variantId (set). */
export const addCartItemSchema = cartLineInputSchema;
export const setCartQtySchema = z.object({ qty: cartQtySchema });

/**
 * Why a line may not go through at checkout. `low_stock` is only a hint (few left).
 * `over_limit`: this line plus earlier orders would pass the per-customer limit (A9).
 */
export const cartIssueSchema = z.enum([
  'unavailable',
  'not_open',
  'past_cutoff',
  'sold_out',
  'over_limit',
  'low_stock',
]);
export type CartIssue = z.infer<typeof cartIssueSchema>;

/** Issues that make `place_order` refuse the whole cart. */
export const BLOCKING_CART_ISSUES: readonly CartIssue[] = [
  'unavailable',
  'not_open',
  'past_cutoff',
  'sold_out',
  'over_limit',
];

export const cartBatchSchema = z.object({
  id: z.string(),
  name: z.string(),
  cutoffAt: z.string(),
  etaText: z.string().nullable(),
});
export type CartBatch = z.infer<typeof cartBatchSchema>;

export const cartLineSchema = z.object({
  variantId: z.string(),
  productId: z.string(),
  slug: z.string(),
  productName: z.string(),
  variantName: z.string(),
  artistName: z.string().nullable(),
  imageUrl: z.string().nullable(),
  type: productTypeSchema,
  batch: cartBatchSchema.nullable(),
  unitPriceCentavos: centavosSchema,
  qty: z.number().int().positive(),
  lineTotalCentavos: centavosSchema,
  perCustomerLimit: z.number().int().positive().nullable(),
  /** Units of this product in the customer's earlier orders that are not cancelled or refunded. */
  alreadyOrdered: z.number().int().nonnegative(),
  hasPob: z.boolean(),
  issues: z.array(cartIssueSchema),
});
export type CartLine = z.infer<typeof cartLineSchema>;

/** How the cart will be split at checkout: one order for on-hand items, one per pre-order batch. */
export const cartGroupSchema = z.object({
  key: z.string(),
  kind: productTypeSchema,
  batch: cartBatchSchema.nullable(),
  variantIds: z.array(z.string()),
  subtotalCentavos: centavosSchema,
});
export type CartGroup = z.infer<typeof cartGroupSchema>;

export const cartViewSchema = z.object({
  lines: z.array(cartLineSchema),
  groups: z.array(cartGroupSchema),
  subtotalCentavos: centavosSchema,
  itemCount: z.number().int().nonnegative(),
  /** False when any line has a blocking issue or the cart is empty. */
  canCheckout: z.boolean(),
});
export type CartView = z.infer<typeof cartViewSchema>;

export const cartMergeResultSchema = z.object({
  merged: z.number().int(),
  skipped: z.number().int(),
  cart: cartViewSchema,
});
export type CartMergeResult = z.infer<typeof cartMergeResultSchema>;

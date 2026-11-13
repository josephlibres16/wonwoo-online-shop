import { z } from 'zod';
import { addressInputSchema } from './address.js';
import { cartBatchSchema, cartViewSchema } from './cart.js';
import { productTypeSchema } from './catalog.js';
import { centavosSchema } from './money.js';

// Checkout contracts (architecture §6 place_order, §9). Prices and fees in a request are never
// trusted: the server reads them from the database inside place_order.

/** Header carrying the idempotency key of one "Place order" attempt (8–200 characters). */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(200)
  .regex(/^[\w.:-]+$/);

export const courierSchema = z.object({
  id: z.string(),
  name: z.string(),
  feeCentavos: centavosSchema,
});
export type Courier = z.infer<typeof courierSchema>;
export const couriersResponseSchema = z.object({ couriers: z.array(courierSchema) });

export const bankAccountSchema = z.object({
  id: z.string(),
  kind: z.enum(['bank', 'ewallet']),
  bankName: z.string(),
  accountName: z.string(),
  accountNumber: z.string(),
  instructions: z.string().nullable(),
});
export type BankAccount = z.infer<typeof bankAccountSchema>;
export const bankAccountsResponseSchema = z.object({ bankAccounts: z.array(bankAccountSchema) });

/** POST /checkout/preview: what the split orders will cost with this courier. */
export const checkoutPreviewInputSchema = z.object({ courier_id: z.uuid().nullable() });

export const previewOrderSchema = z.object({
  key: z.string(),
  kind: productTypeSchema,
  batch: cartBatchSchema.nullable(),
  variantIds: z.array(z.string()),
  subtotalCentavos: centavosSchema,
  shippingFeeCentavos: centavosSchema,
  packagingFeeCentavos: centavosSchema,
  totalCentavos: centavosSchema,
});
export type PreviewOrder = z.infer<typeof previewOrderSchema>;

export const checkoutPreviewSchema = z.object({
  cart: cartViewSchema,
  courier: courierSchema.nullable(),
  orders: z.array(previewOrderSchema),
  totalCentavos: centavosSchema,
  paymentDeadlineHours: z.number().int().positive(),
});
export type CheckoutPreview = z.infer<typeof checkoutPreviewSchema>;

/** POST /checkout. Ship to a saved address, or to a new one (optionally saved afterwards). */
export const placeOrderInputSchema = z
  .object({
    address_id: z.uuid().optional(),
    address: addressInputSchema.optional(),
    save_address: z.boolean().default(false),
    courier_id: z.uuid(),
    note: z.string().trim().max(1000, 'Keep the note under 1,000 characters').optional(),
    /** Data Privacy Act consent, for an account that has not given it yet (required to order). */
    consent: z.literal(true).optional(),
  })
  .refine((v) => (v.address_id ? !v.address : !!v.address), {
    error: 'Choose a saved address or enter a new one',
    path: ['address'],
  });
export type PlaceOrderInput = z.infer<typeof placeOrderInputSchema>;

export const orderStatusSchema = z.enum([
  'awaiting_payment',
  'under_review',
  'receipt_rejected',
  'processing',
  'arrived_ph',
  'packed',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
]);
export type OrderStatusValue = z.infer<typeof orderStatusSchema>;

export const placedOrderItemSchema = z.object({
  variantId: z.string(),
  productName: z.string(),
  variantName: z.string(),
  sku: z.string(),
  unitPriceCentavos: centavosSchema,
  qty: z.number().int().positive(),
  /** Units of this line that got a POB slot. */
  pobQty: z.number().int().nonnegative(),
  /** The product had a POB offer, so `pobQty < qty` means slots ran out. */
  hasPob: z.boolean(),
});
export type PlacedOrderItem = z.infer<typeof placedOrderItemSchema>;

export const placedOrderSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  kind: productTypeSchema,
  batch: z.object({ name: z.string(), etaText: z.string().nullable() }).nullable(),
  status: orderStatusSchema,
  subtotalCentavos: centavosSchema,
  shippingFeeCentavos: centavosSchema,
  packagingFeeCentavos: centavosSchema,
  totalCentavos: centavosSchema,
  paidCentavos: centavosSchema,
  balanceCentavos: centavosSchema,
  paymentDueAt: z.string().nullable(),
  courierName: z.string().nullable(),
  shippingAddress: z.object({
    recipient_name: z.string(),
    mobile: z.string(),
    line: z.string(),
  }),
  items: z.array(placedOrderItemSchema),
});
export type PlacedOrder = z.infer<typeof placedOrderSchema>;

/** POST /checkout and GET /checkouts/:id. `replayed`: the same idempotency key was used before. */
export const checkoutResultSchema = z.object({
  checkoutId: z.string(),
  replayed: z.boolean(),
  placedAt: z.string(),
  orders: z.array(placedOrderSchema),
  totalCentavos: centavosSchema,
});
export type CheckoutResult = z.infer<typeof checkoutResultSchema>;

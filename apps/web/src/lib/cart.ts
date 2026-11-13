import {
  cartMergeResultSchema,
  cartViewSchema,
  type CartLineInput,
  type CartView,
} from '@wonwoo/shared';
import { apiFetch, apiSend } from './api';

// Typed wrappers for the cart routes (phase 6). Each response is checked with its shared schema.

export async function getAccountCart(): Promise<CartView> {
  return cartViewSchema.parse(await apiFetch('/cart'));
}

/** A guest cart's view (product details and warnings); nothing is stored on the server. */
export async function getGuestCartView(items: CartLineInput[]): Promise<CartView> {
  return cartViewSchema.parse(await apiSend('POST', '/cart/guest', { items }));
}

export async function addToAccountCart(variantId: string, qty: number): Promise<CartView> {
  return cartViewSchema.parse(await apiSend('POST', '/cart/items', { variantId, qty }));
}

export async function setAccountCartQty(variantId: string, qty: number): Promise<CartView> {
  return cartViewSchema.parse(
    await apiSend('PUT', `/cart/items/${encodeURIComponent(variantId)}`, { qty }),
  );
}

export async function removeFromAccountCart(variantId: string): Promise<CartView> {
  return cartViewSchema.parse(
    await apiSend('DELETE', `/cart/items/${encodeURIComponent(variantId)}`),
  );
}

export async function mergeGuestCart(items: CartLineInput[]) {
  return cartMergeResultSchema.parse(await apiSend('POST', '/cart/merge', { items }));
}

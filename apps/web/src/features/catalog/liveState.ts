import type { ProductDetail, ProductState } from '@wonwoo/shared';

/**
 * The product's state at `now`, moved on from what the server sent when an opening time or a
 * pre-order cut-off has passed since (the page stays open, and guests may get a cached copy).
 * Mirrors `productState` in the API; `place_order` still decides, so this is display only.
 */
export function liveProductState(product: ProductDetail, now: number): ProductState {
  let state = product.state;
  if (state === 'scheduled') {
    if (!product.opensAt || new Date(product.opensAt).getTime() > now) return state;
    state = product.variants.some((v) => v.availability !== 'sold_out') ? 'open' : 'sold_out';
  }
  if (product.type === 'preorder' && state !== 'closed') {
    if (!product.batch || new Date(product.batch.cutoffAt).getTime() <= now) return 'closed';
  }
  return state;
}

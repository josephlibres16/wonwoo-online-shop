import { createContext, useContext } from 'react';
import type { CartView } from '@wonwoo/shared';

export interface CartContextValue {
  /** The cart with product details and warnings; undefined until the first load. */
  view: CartView | undefined;
  loading: boolean;
  error: Error | undefined;
  /** Units in the cart (header badge). */
  count: number;
  /** Each action throws an `ApiError` (or Error) with a message to show when it is refused. */
  add: (variantId: string, qty: number) => Promise<void>;
  setQty: (variantId: string, qty: number) => Promise<void>;
  remove: (variantId: string) => Promise<void>;
  reload: () => void;
}

export const CartContext = createContext<CartContextValue | null>(null);

export function useCart(): CartContextValue {
  const value = useContext(CartContext);
  if (!value) throw new Error('useCart must be used inside <CartProvider>');
  return value;
}

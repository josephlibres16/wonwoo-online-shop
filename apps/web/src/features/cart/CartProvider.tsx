import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CartLineInput, CartView } from '@wonwoo/shared';
import {
  addToAccountCart,
  getAccountCart,
  getGuestCartView,
  mergeGuestCart,
  removeFromAccountCart,
  setAccountCartQty,
} from '../../lib/cart';
import { useAuth } from '../auth/context';
import { CartContext, type CartContextValue } from './context';
import { GUEST_CART_KEY, countUnits, readGuestCart, upsertLine, writeGuestCart } from './guestCart';

const EMPTY: CartView = {
  lines: [],
  groups: [],
  subtotalCentavos: 0,
  itemCount: 0,
  canCheckout: false,
};

async function loadGuestView(items: CartLineInput[]) {
  return items.length === 0 ? EMPTY : getGuestCartView(items);
}

type Mode = 'waiting' | 'guest' | 'account';

/**
 * The cart for the whole site. Signed out: the cart is kept in this browser. Signed in: it is the
 * account cart on the server; a guest cart left in the browser is merged into it once, at login.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const { status, session } = useAuth();
  const userId = status === 'signedIn' ? (session?.user.id ?? '') : '';
  const mode: Mode =
    status === 'signedIn' ? 'account' : status === 'signedOut' ? 'guest' : 'waiting';

  const [tick, setTick] = useState(0);
  const owner = `${mode}:${userId}`;
  const key = `${owner}:${tick}`;
  // `owner` on the stored view: after a change we keep showing the last cart of the same person
  // while it reloads, but never someone else's cart after a sign-in or sign-out.
  const [result, setResult] = useState<{
    key: string;
    owner: string;
    view?: CartView;
    error?: Error;
  }>({ key: '', owner: '' });
  // Units in a guest cart, known before its details load (instant header badge).
  const [guestCount, setGuestCount] = useState(() => countUnits(readGuestCart()));

  useEffect(() => {
    if (mode === 'waiting') return;
    let cancelled = false;
    const load = async (): Promise<CartView> => {
      if (mode === 'guest') return loadGuestView(readGuestCart());
      const guest = readGuestCart();
      if (guest.length === 0) return getAccountCart();
      // Merge is idempotent (the larger quantity wins), so a repeat after a failure is harmless.
      const merged = await mergeGuestCart(guest);
      writeGuestCart([]);
      return merged.cart;
    };
    load().then(
      (view) => {
        if (!cancelled) setResult({ key, owner, view });
      },
      (error: unknown) => {
        if (!cancelled)
          setResult({
            key,
            owner,
            error: error instanceof Error ? error : new Error(String(error)),
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, owner, mode]);

  // Another tab changed the guest cart.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== GUEST_CART_KEY) return;
      setGuestCount(countUnits(readGuestCart()));
      setTick((t) => t + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const current = result.key === key ? result : undefined;
  const view = result.owner === owner && mode !== 'waiting' ? result.view : undefined;

  const show = useCallback((next: CartView) => setResult({ key, owner, view: next }), [key, owner]);

  const changeGuest = useCallback(
    async (change: (items: CartLineInput[]) => CartLineInput[]) => {
      const items = change(readGuestCart());
      writeGuestCart(items);
      setGuestCount(countUnits(items));
      show(await loadGuestView(items));
    },
    [show],
  );

  const add = useCallback(
    async (variantId: string, qty: number) => {
      if (mode === 'account') show(await addToAccountCart(variantId, qty));
      else await changeGuest((items) => upsertLine(items, variantId, qty, true));
    },
    [mode, show, changeGuest],
  );

  const setQty = useCallback(
    async (variantId: string, qty: number) => {
      if (mode === 'account') show(await setAccountCartQty(variantId, qty));
      else await changeGuest((items) => upsertLine(items, variantId, qty, false));
    },
    [mode, show, changeGuest],
  );

  const remove = useCallback(
    async (variantId: string) => {
      if (mode === 'account') show(await removeFromAccountCart(variantId));
      else await changeGuest((items) => items.filter((i) => i.variantId !== variantId));
    },
    [mode, show, changeGuest],
  );

  const reload = useCallback(() => setTick((t) => t + 1), []);

  const count = view?.itemCount ?? (mode === 'guest' ? guestCount : 0);
  const value = useMemo<CartContextValue>(
    () => ({
      view,
      loading: !current,
      error: current?.error,
      count,
      add,
      setQty,
      remove,
      reload,
    }),
    [view, current, count, add, setQty, remove, reload],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

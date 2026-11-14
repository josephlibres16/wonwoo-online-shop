import { render, screen, waitFor } from '@testing-library/react';
import type { CartView } from '@wonwoo/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = '11111111-1111-4111-8111-111111111111';

const cartApi = vi.hoisted(() => ({
  addToAccountCart: vi.fn(),
  getAccountCart: vi.fn(),
  getGuestCartView: vi.fn(),
  mergeGuestCart: vi.fn(),
  removeFromAccountCart: vi.fn(),
  setAccountCartQty: vi.fn(),
}));
const auth = vi.hoisted(() => ({ value: { status: 'signedOut', session: null } as unknown }));

vi.mock('../../lib/cart', () => cartApi);
vi.mock('../auth/context', () => ({ useAuth: () => auth.value }));

import { CartProvider } from './CartProvider';
import { useCart } from './context';
import { GUEST_CART_KEY, readGuestCart } from './guestCart';

const view = (itemCount: number): CartView => ({
  lines: [],
  groups: [],
  subtotalCentavos: 0,
  itemCount,
  canCheckout: itemCount > 0,
});

function Count() {
  const { count, loading } = useCart();
  return <p>{loading ? 'loading' : `count:${count}`}</p>;
}

const signedIn = { status: 'signedIn', session: { user: { id: 'user-1' } } };
const guestCartWith = (qty: number) =>
  localStorage.setItem(GUEST_CART_KEY, JSON.stringify({ items: [{ variantId: A, qty }] }));

describe('guest cart merge at login', () => {
  beforeEach(() => {
    Object.values(cartApi).forEach((f) => f.mockReset());
    auth.value = signedIn;
  });

  it('merges a guest cart into the account once, then clears it', async () => {
    guestCartWith(2);
    cartApi.mergeGuestCart.mockResolvedValue({ cart: view(2) });
    render(
      <CartProvider>
        <Count />
      </CartProvider>,
    );
    await screen.findByText('count:2');
    expect(cartApi.mergeGuestCart).toHaveBeenCalledTimes(1);
    expect(cartApi.mergeGuestCart).toHaveBeenCalledWith([{ variantId: A, qty: 2 }]);
    expect(cartApi.getAccountCart).not.toHaveBeenCalled();
    expect(readGuestCart()).toEqual([]);
  });

  it('keeps the guest cart when the merge fails, so a retry loses nothing', async () => {
    guestCartWith(2);
    cartApi.mergeGuestCart.mockRejectedValue(new Error('network'));
    render(
      <CartProvider>
        <Count />
      </CartProvider>,
    );
    await waitFor(() => expect(cartApi.mergeGuestCart).toHaveBeenCalled());
    expect(readGuestCart()).toEqual([{ variantId: A, qty: 2 }]);
  });

  it('loads the account cart without a merge when no guest cart exists', async () => {
    cartApi.getAccountCart.mockResolvedValue(view(4));
    render(
      <CartProvider>
        <Count />
      </CartProvider>,
    );
    await screen.findByText('count:4');
    expect(cartApi.mergeGuestCart).not.toHaveBeenCalled();
  });

  it('a signed-out visitor uses the guest cart and never the account cart', async () => {
    auth.value = { status: 'signedOut', session: null };
    guestCartWith(3);
    cartApi.getGuestCartView.mockResolvedValue(view(3));
    render(
      <CartProvider>
        <Count />
      </CartProvider>,
    );
    await screen.findByText('count:3');
    expect(cartApi.mergeGuestCart).not.toHaveBeenCalled();
    expect(cartApi.getAccountCart).not.toHaveBeenCalled();
  });
});

import { MAX_CART_LINES, MAX_CART_QTY } from '@wonwoo/shared';
import { describe, expect, it, vi } from 'vitest';
import { GUEST_CART_KEY, countUnits, readGuestCart, upsertLine, writeGuestCart } from './guestCart';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('guest cart storage', () => {
  it('round-trips and counts units', () => {
    writeGuestCart([
      { variantId: A, qty: 2 },
      { variantId: B, qty: 3 },
    ]);
    const items = readGuestCart();
    expect(items).toHaveLength(2);
    expect(countUnits(items)).toBe(5);
  });

  it('writing an empty cart removes the key', () => {
    writeGuestCart([{ variantId: A, qty: 1 }]);
    writeGuestCart([]);
    expect(localStorage.getItem(GUEST_CART_KEY)).toBeNull();
  });

  it('treats malformed or invalid stored carts as empty', () => {
    for (const raw of ['not json', '{"items":"x"}', '{"items":[{"variantId":"nope","qty":1}]}']) {
      localStorage.setItem(GUEST_CART_KEY, raw);
      expect(readGuestCart()).toEqual([]);
    }
  });

  it('survives storage that throws (private mode)', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readGuestCart()).toEqual([]);
    expect(() => writeGuestCart([{ variantId: A, qty: 1 }])).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});

describe('upsertLine', () => {
  it('adds to or sets an existing line', () => {
    const start = [{ variantId: A, qty: 2 }];
    expect(upsertLine(start, A, 3, true)).toEqual([{ variantId: A, qty: 5 }]);
    expect(upsertLine(start, A, 3, false)).toEqual([{ variantId: A, qty: 3 }]);
  });

  it('adds a new line without touching the others', () => {
    expect(upsertLine([{ variantId: A, qty: 1 }], B, 2, true)).toEqual([
      { variantId: A, qty: 1 },
      { variantId: B, qty: 2 },
    ]);
  });

  it('caps a line at the maximum quantity', () => {
    expect(upsertLine([{ variantId: A, qty: 90 }], A, 50, true)[0]!.qty).toBe(MAX_CART_QTY);
    expect(upsertLine([], A, 500, true)[0]!.qty).toBe(MAX_CART_QTY);
  });

  it('refuses a new line when the cart is full, but still changes existing ones', () => {
    const full = Array.from({ length: MAX_CART_LINES }, (_, i) => ({
      variantId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      qty: 1,
    }));
    expect(() => upsertLine(full, A, 1, true)).toThrow(/cart is full/);
    expect(upsertLine(full, full[0]!.variantId, 4, false)[0]!.qty).toBe(4);
  });
});

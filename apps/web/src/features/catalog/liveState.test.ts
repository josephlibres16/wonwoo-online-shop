import type { ProductDetail } from '@wonwoo/shared';
import { describe, expect, it } from 'vitest';
import { liveProductState } from './liveState';

const NOW = Date.parse('2026-11-16T12:00:00Z');
const past = '2026-11-16T11:59:59Z';
const future = '2026-11-16T12:00:01Z';

function product(over: Partial<ProductDetail>): ProductDetail {
  return {
    type: 'onhand',
    state: 'open',
    opensAt: null,
    batch: null,
    variants: [{ availability: 'in_stock' }],
    ...over,
  } as ProductDetail;
}

describe('liveProductState', () => {
  it('keeps a drop scheduled until its opening time', () => {
    expect(liveProductState(product({ state: 'scheduled', opensAt: future }), NOW)).toBe(
      'scheduled',
    );
  });

  it('opens a scheduled drop once its opening time passes', () => {
    expect(liveProductState(product({ state: 'scheduled', opensAt: past }), NOW)).toBe('open');
  });

  it('opens as sold out when no version has stock', () => {
    const p = product({
      state: 'scheduled',
      opensAt: past,
      variants: [{ availability: 'sold_out' }] as ProductDetail['variants'],
    });
    expect(liveProductState(p, NOW)).toBe('sold_out');
  });

  it('opens a scheduled pre-order whose cut-off is still ahead', () => {
    const p = product({
      type: 'preorder',
      state: 'scheduled',
      opensAt: past,
      batch: { name: 'B1', cutoffAt: future, etaText: null },
    });
    expect(liveProductState(p, NOW)).toBe('open');
  });

  it('closes an open pre-order once its cut-off passes', () => {
    const p = product({
      type: 'preorder',
      batch: { name: 'B1', cutoffAt: past, etaText: null },
    });
    expect(liveProductState(p, NOW)).toBe('closed');
  });

  it('leaves on-hand items without a schedule as the server sent them', () => {
    expect(liveProductState(product({ state: 'sold_out' }), NOW)).toBe('sold_out');
    expect(liveProductState(product({}), NOW)).toBe('open');
  });
});

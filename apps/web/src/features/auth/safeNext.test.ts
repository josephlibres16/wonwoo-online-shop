import { describe, expect, it } from 'vitest';
import { safeNext } from './guards';

describe('safeNext', () => {
  it('keeps same-site paths, with query and hash', () => {
    expect(safeNext('/account/orders')).toBe('/account/orders');
    expect(safeNext('/checkout?step=2#pay')).toBe('/checkout?step=2#pay');
  });

  it('falls back when there is nothing to follow', () => {
    expect(safeNext(null)).toBe('/');
    expect(safeNext(undefined, '/home')).toBe('/home');
    expect(safeNext('')).toBe('/');
    expect(safeNext('account')).toBe('/');
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    'javascript:alert(1)',
    '\\\\evil.example',
  ])('refuses %j (another origin)', (next) => {
    expect(safeNext(next)).toBe('/');
  });

  it('uses the given fallback when it refuses', () => {
    expect(safeNext('//evil.example', '/login')).toBe('/login');
  });
});

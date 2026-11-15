import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'jwt-123' } } }),
    },
  },
}));

import { apiFetch, publicFetch } from './api';
import { getProduct } from './catalog';

const fetchMock = vi.fn();

function authHeader(call: number) {
  const init = fetchMock.mock.calls[call]![1] as RequestInit;
  return new Headers(init.headers).get('Authorization');
}

describe('API client and the login token', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('apiFetch sends the signed-in shopper token', async () => {
    await apiFetch('/me');
    expect(authHeader(0)).toBe('Bearer jwt-123');
  });

  it('publicFetch leaves it out, so the CDN can cache catalog answers for signed-in shoppers', async () => {
    await publicFetch('/home');
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/home');
    expect(authHeader(0)).toBeNull();
  });

  it('catalog reads go out without the token', async () => {
    await getProduct('x').catch(() => undefined); // '{}' fails the schema; only the request matters
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/products/x');
    expect(authHeader(0)).toBeNull();
  });
});

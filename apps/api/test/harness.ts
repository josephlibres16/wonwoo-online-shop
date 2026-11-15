import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { RECEIPT_MAX_BYTES, type UserRole } from '@wonwoo/shared';
import { createApp } from '../src/app.js';
import { listBarangays, listCities, listRegions } from '../src/lib/psgc/index.js';

// Shared setup for the integration tests: they run the real app against the local Supabase stack
// (`npx supabase start`) and `apps/api/.env`, and are skipped when either is missing. Every test file
// creates its own throwaway users, tagged with a random run id.

export const {
  SUPABASE_URL = '',
  SUPABASE_ANON_KEY = '',
  SUPABASE_SERVICE_ROLE_KEY = '',
} = process.env;

export async function stackIsUp(): Promise<boolean> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: SUPABASE_ANON_KEY },
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

export interface ApiResult {
  status: number;
  json: Json | null;
}

export class Harness {
  service!: SupabaseClient;
  base = '';
  private server?: ReturnType<ReturnType<typeof createApp>['listen']>;
  private bankAccountId = '';

  constructor(
    /** Short label for this test file, used in emails and references. */
    readonly label: string,
    readonly run: string,
  ) {}

  async start() {
    this.service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    this.server = createApp().listen(0);
    await new Promise((resolve) => this.server!.once('listening', resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/api/v1`;
  }

  async stop() {
    await new Promise((resolve) => (this.server ? this.server.close(resolve) : resolve(null)));
  }

  async api(
    who: TestUser | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<ApiResult> {
    // Refunds need an Idempotency-Key (one per refund form). Tests that are not about the key get a
    // fresh one per call, like a new form each time.
    const refundKey: Record<string, string> =
      method === 'POST' && path.endsWith('/refunds') && !('Idempotency-Key' in headers)
        ? { 'Idempotency-Key': `test-${randomUUID()}` }
        : {};
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        ...refundKey,
        ...(who ? { Authorization: `Bearer ${who.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as Json | null;
    return { status: res.status, json };
  }

  /** A confirmed account that has agreed to the privacy policy, signed in; role set by the service. */
  async newUser(tag: string, role: UserRole = 'customer'): Promise<TestUser> {
    const email = `${this.label}-${tag}-${this.run}@wonwoo.test`;
    const password = 'password123';
    const { data, error } = await this.service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `${this.label} ${tag}`, mobile: '09171234567', consent: true },
    });
    if (error) throw error;
    if (role !== 'customer') {
      const { error: roleError } = await this.service
        .from('profiles')
        .update({ role })
        .eq('id', data.user.id);
      if (roleError) throw roleError;
    }
    const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const { data: login, error: loginError } = await anon.auth.signInWithPassword({
      email,
      password,
    });
    if (loginError) throw loginError;
    return { id: data.user.id, email, token: login.session.access_token };
  }

  /**
   * The orderable on-hand version from the seed with the most stock left (uncapped first), so
   * repeated runs do not use one up. Each test user orders one unit, under any per-customer limit.
   */
  async onhandVariant(): Promise<string> {
    const { data, error } = await this.service
      .from('product_variants')
      .select(
        'id, sku, products!inner(type, status, publish_at, opens_at), ' +
          'variant_stock!inner(stock_total, stock_reserved)',
      )
      .eq('is_active', true)
      .eq('products.type', 'onhand')
      .eq('products.status', 'published')
      .order('sku');
    if (error) throw error;
    const now = Date.now();
    const open = (at: string | null) => !at || Date.parse(at) <= now;
    const left = (v: Json) => {
      const s = Array.isArray(v.variant_stock) ? v.variant_stock[0] : v.variant_stock;
      return s.stock_total === null ? Infinity : s.stock_total - s.stock_reserved;
    };
    const best = (data as Json[])
      .filter((v) => open(v.products.publish_at) && open(v.products.opens_at) && left(v) > 0)
      .sort((a, b) => left(b) - left(a))[0];
    if (!best) throw new Error('the seed has no on-hand version in stock');
    return best.id as string;
  }

  /** A version of a published pre-order with an active POB offer that still has slots. */
  async pobVariant(): Promise<{ variantId: string; offerId: string }> {
    const { data, error } = await this.service
      .from('pob_offers')
      .select(
        'id, total_slots, claimed_slots, product:products!inner(type, status, variants:product_variants(id, is_active))',
      )
      .eq('is_active', true)
      .eq('product.type', 'preorder')
      .eq('product.status', 'published');
    if (error) throw error;
    for (const offer of data as Json[]) {
      const variant = (offer.product.variants as Json[]).find((v) => v.is_active);
      if (variant && offer.claimed_slots < offer.total_slots)
        return { variantId: variant.id as string, offerId: offer.id as string };
    }
    throw new Error('the seed has no pre-order with POB slots left');
  }

  /** Puts one unit in the cart and checks out through the API, like the browser. */
  async placeOrder(who: TestUser, variantId: string): Promise<{ id: string; total: number }> {
    const add = await this.api(who, 'POST', '/cart/items', { variantId, qty: 1 });
    assert.equal(add.status, 200, JSON.stringify(add.json));
    const ncr = listRegions().find((r) => /NCR|Capital/i.test(r.name))!;
    const city = listCities(ncr.code, 'none')![0]!;
    const barangay = listBarangays(city.code)![0]!;
    const courier = (await this.api(null, 'GET', '/couriers')).json!.couriers[0];
    const placed = await this.api(
      who,
      'POST',
      '/checkout',
      {
        courier_id: courier.id,
        address: {
          recipient_name: 'Test Buyer',
          mobile: '09171234567',
          region_code: ncr.code,
          province_code: null,
          city_code: city.code,
          barangay_code: barangay.code,
          street_line: '1 Test Street',
          postal_code: null,
        },
      },
      { 'Idempotency-Key': `${this.label}-${this.run}-${randomUUID()}` },
    );
    assert.equal(placed.status, 201, JSON.stringify(placed.json));
    assert.equal(placed.json!.orders.length, 1, 'one line makes one order');
    return { id: placed.json!.orders[0].id, total: placed.json!.orders[0].totalCentavos };
  }

  async bankAccount(who: TestUser): Promise<string> {
    if (!this.bankAccountId)
      this.bankAccountId = (await this.api(who, 'GET', '/bank-accounts')).json!.bankAccounts[0].id;
    return this.bankAccountId;
  }

  /** Step 1 and 2 of §8: a signed link from the API, then the bytes straight to Storage. */
  async upload(who: TestUser, orderId: string, bytes: Buffer, contentType: string) {
    const step1 = await this.api(who, 'POST', `/orders/${orderId}/receipt-uploads`, {
      content_type: contentType,
      size_bytes: Math.min(bytes.length, RECEIPT_MAX_BYTES),
    });
    assert.equal(step1.status, 201, JSON.stringify(step1.json));
    const put = await fetch(`${SUPABASE_URL}${step1.json!.signedPath}`, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: bytes,
    });
    return {
      uploadId: step1.json!.uploadId as string,
      signedPath: step1.json!.signedPath as string,
      put,
    };
  }

  async paymentBody(who: TestUser, uploadId: string, amount: number, ref: string) {
    return {
      upload_id: uploadId,
      amount_centavos: amount,
      reference_number: ref,
      transferred_on: new Date().toISOString().slice(0, 10),
      bank_account_id: await this.bankAccount(who),
    };
  }

  /** Upload and submit a receipt; returns the new payment id. */
  async pay(
    who: TestUser,
    orderId: string,
    bytes: Buffer,
    contentType: string,
    amount: number,
    ref: string,
  ): Promise<string> {
    const { uploadId, put } = await this.upload(who, orderId, bytes, contentType);
    assert.ok(put.ok, `upload status ${put.status}`);
    const res = await this.api(
      who,
      'POST',
      `/orders/${orderId}/payments`,
      await this.paymentBody(who, uploadId, amount, ref),
    );
    assert.equal(res.status, 201, JSON.stringify(res.json));
    return res.json!.paymentId as string;
  }

  async objectExists(path: string): Promise<boolean> {
    const { data } = await this.service.storage.from('receipts').download(path);
    return !!data;
  }
}

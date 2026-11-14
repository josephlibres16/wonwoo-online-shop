import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { RECEIPT_MAX_BYTES } from '@wonwoo/shared';
import { createApp } from '../src/app.js';
import { listBarangays, listCities, listRegions } from '../src/lib/psgc/index.js';
import { dHash, decodeImage, toPgBigint } from '../src/lib/receiptFile.js';
import { pdfBytes, pngBytes } from './images.js';

// Receipt upload against the local Supabase stack (`npx supabase start`) and `apps/api/.env`.
// Skipped, with a note, when the stack is not reachable. Creates its own throwaway users.

const { SUPABASE_URL = '', SUPABASE_ANON_KEY = '', SUPABASE_SERVICE_ROLE_KEY = '' } = process.env;

async function stackIsUp(): Promise<boolean> {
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

const up = await stackIsUp();
if (!up)
  console.warn('receipts integration tests skipped: local Supabase or apps/api/.env missing');

interface Customer {
  id: string;
  token: string;
}

describe('receipt upload (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  let service: SupabaseClient;
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let base = '';
  let owner: Customer;
  let other: Customer;
  let orderId = '';
  let orderTotal = 0;
  let bankAccountId = '';

  async function api(
    who: Customer | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(who ? { Authorization: `Bearer ${who.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
    return { status: res.status, json };
  }

  async function newCustomer(tag: string): Promise<Customer> {
    const email = `receipt-${tag}-${run}@wonwoo.test`;
    const password = 'password123';
    const { data, error } = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `Receipt ${tag}`, mobile: '09171234567', consent: true },
    });
    if (error) throw error;
    const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const { data: login, error: loginError } = await anon.auth.signInWithPassword({
      email,
      password,
    });
    if (loginError) throw loginError;
    return { id: data.user.id, token: login.session.access_token };
  }

  /** Step 1 and 2: a signed link from the API, then the bytes straight to Storage. */
  async function upload(who: Customer, bytes: Buffer, contentType: string) {
    const step1 = await api(who, 'POST', `/orders/${orderId}/receipt-uploads`, {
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

  const paymentBody = (uploadId: string, amount: number, ref: string) => ({
    upload_id: uploadId,
    amount_centavos: amount,
    reference_number: ref,
    transferred_on: new Date().toISOString().slice(0, 10),
    bank_account_id: bankAccountId,
  });

  const objectExists = async (path: string) => {
    const { data } = await service.storage.from('receipts').download(path);
    return !!data;
  };

  before(async () => {
    service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    server = createApp().listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    owner = await newCustomer('owner');
    other = await newCustomer('other');

    // An order for `owner`, placed through the API like the browser does.
    const { data: variant, error } = await service
      .from('product_variants')
      .select('id, products!inner(type, status)')
      .eq('is_active', true)
      .neq('availability', 'sold_out')
      .eq('products.type', 'onhand')
      .eq('products.status', 'published')
      .limit(1)
      .single();
    if (error) throw error;
    assert.equal(
      (await api(owner, 'POST', '/cart/items', { variantId: variant.id, qty: 1 })).status,
      200,
    );

    const ncr = listRegions().find((r) => /NCR|Capital/i.test(r.name))!;
    const city = listCities(ncr.code, 'none')![0]!;
    const barangay = listBarangays(city.code)![0]!;
    const courier = (await api(null, 'GET', '/couriers')).json!.couriers[0];
    const placed = await api(
      owner,
      'POST',
      '/checkout',
      {
        courier_id: courier.id,
        address: {
          recipient_name: 'Receipt Owner',
          mobile: '09171234567',
          region_code: ncr.code,
          province_code: null,
          city_code: city.code,
          barangay_code: barangay.code,
          street_line: '1 Test Street',
          postal_code: null,
        },
      },
      { 'Idempotency-Key': `receipt-test-${run}` },
    );
    assert.equal(placed.status, 201, JSON.stringify(placed.json));
    orderId = placed.json!.orders[0].id;
    orderTotal = placed.json!.orders[0].totalCentavos;
    bankAccountId = (await api(owner, 'GET', '/bank-accounts')).json!.bankAccounts[0].id;
  });

  after(async () => {
    await new Promise((resolve) => server?.close(resolve));
  });

  it("refuses an upload link for someone else's order", async () => {
    const res = await api(other, 'POST', `/orders/${orderId}/receipt-uploads`, {
      content_type: 'image/png',
      size_bytes: 1000,
    });
    assert.equal(res.status, 404);
  });

  it('refuses a declared type or size the shop does not take', async () => {
    const gif = await api(owner, 'POST', `/orders/${orderId}/receipt-uploads`, {
      content_type: 'image/gif',
      size_bytes: 1000,
    });
    assert.equal(gif.status, 400);
    const big = await api(owner, 'POST', `/orders/${orderId}/receipt-uploads`, {
      content_type: 'image/png',
      size_bytes: RECEIPT_MAX_BYTES + 1,
    });
    assert.equal(big.status, 400);
  });

  it("a signed upload link cannot write to another path (another user's folder)", async () => {
    const step1 = await api(owner, 'POST', `/orders/${orderId}/receipt-uploads`, {
      content_type: 'image/png',
      size_bytes: 1000,
    });
    const otherPath = `${orderId}/${other.id}/${randomUUID()}`;
    const forged = (step1.json!.signedPath as string).replace(
      /\/receipts\/[^?]+/,
      `/receipts/${otherPath}`,
    );
    const put = await fetch(`${SUPABASE_URL}${forged}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes(100, 100),
    });
    assert.ok(!put.ok, `forged upload status ${put.status}`);
    assert.equal(await objectExists(otherPath), false);
  });

  it('the bucket refuses a file over 5 MB', async () => {
    const { put } = await upload(owner, Buffer.alloc(RECEIPT_MAX_BYTES + 1024, 1), 'image/png');
    assert.ok(!put.ok, `oversize upload status ${put.status}`);
  });

  it('refuses a renamed non-image and deletes the stored object', async () => {
    const { uploadId, put } = await upload(
      owner,
      Buffer.from('not really a receipt '.repeat(50)),
      'image/jpeg',
    );
    assert.ok(put.ok, `upload status ${put.status}`);
    const path = `${orderId}/${owner.id}/${uploadId}`;
    assert.equal(await objectExists(path), true);
    const res = await api(
      owner,
      'POST',
      `/orders/${orderId}/payments`,
      paymentBody(uploadId, orderTotal, `BAD-${run}`),
    );
    assert.equal(res.status, 400);
    assert.equal(res.json!.error.code, 'invalid_file_type');
    assert.equal(await objectExists(path), false);
  });

  let paymentId = '';
  let firstUpload = '';
  const receipt = pngBytes(400, 700);

  it("another customer cannot submit the owner's upload", async () => {
    const { uploadId, put } = await upload(owner, receipt, 'image/png');
    assert.ok(put.ok);
    firstUpload = uploadId;
    const res = await api(
      other,
      'POST',
      `/orders/${orderId}/payments`,
      paymentBody(uploadId, orderTotal, `X-${run}`),
    );
    assert.equal(res.status, 404);
    assert.equal(
      await objectExists(`${orderId}/${owner.id}/${uploadId}`),
      true,
      "the owner's upload is untouched",
    );
  });

  it('accepts a real receipt: payment recorded, order under review, balance still shown', async () => {
    const short = orderTotal - 10000;
    const res = await api(
      owner,
      'POST',
      `/orders/${orderId}/payments`,
      paymentBody(firstUpload, short, `REF-${run}`),
    );
    assert.equal(res.status, 201, JSON.stringify(res.json));
    paymentId = res.json!.paymentId;
    const order = res.json!.order;
    assert.equal(order.status, 'under_review');
    assert.equal(order.paymentDueAt, null);
    assert.equal(order.payments.length, 1);
    assert.equal(order.pendingCentavos, short);
    assert.equal(order.balanceCentavos, orderTotal, 'nothing approved yet');
    assert.equal(order.canPay, true, 'a short payment leaves room for another');

    const { data } = await service
      .from('receipts')
      .select('mime_type, size_bytes, phash_text:phash::text')
      .eq('payment_id', paymentId)
      .single();
    assert.equal(data!.mime_type, 'image/png');
    assert.equal(data!.size_bytes, receipt.length);
    assert.equal(
      data!.phash_text,
      toPgBigint(dHash(decodeImage(receipt, 'image/png'))),
      'phash stored exactly',
    );
  });

  it('the same upload cannot be submitted twice, and is kept', async () => {
    const res = await api(
      owner,
      'POST',
      `/orders/${orderId}/payments`,
      paymentBody(firstUpload, 100, `REF2-${run}`),
    );
    assert.equal(res.status, 409);
    assert.equal(res.json!.error.code, 'receipt_already_used');
    assert.equal(await objectExists(`${orderId}/${owner.id}/${firstUpload}`), true);
  });

  it('takes a second payment (PDF) for the balance', async () => {
    const { uploadId, put } = await upload(owner, pdfBytes(), 'application/pdf');
    assert.ok(put.ok);
    const res = await api(
      owner,
      'POST',
      `/orders/${orderId}/payments`,
      paymentBody(uploadId, 10000, `BAL-${run}`),
    );
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json!.order.payments.length, 2);
    assert.equal(res.json!.order.pendingCentavos, orderTotal);
    assert.equal(res.json!.order.canPay, false, 'pending payments now cover the total');
  });

  it('gives the owner, and only the owner, a short-lived receipt link', async () => {
    assert.equal((await api(other, 'GET', `/payments/${paymentId}/receipt-link`)).status, 404);
    assert.equal((await api(null, 'GET', `/payments/${paymentId}/receipt-link`)).status, 401);
    const res = await api(owner, 'GET', `/payments/${paymentId}/receipt-link`);
    assert.equal(res.status, 200);
    assert.equal(res.json!.expiresInSeconds, 120);
    const file = await fetch(`${SUPABASE_URL}${res.json!.signedPath}`);
    assert.equal(file.status, 200);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), receipt);
  });

  it("the order page is the owner's only", async () => {
    const { data } = await service.from('orders').select('order_number').eq('id', orderId).single();
    assert.equal((await api(other, 'GET', `/orders/${data!.order_number}`)).status, 404);
    const mine = await api(owner, 'GET', `/orders/${data!.order_number}`);
    assert.equal(mine.status, 200);
    assert.equal(mine.json!.order.payments.length, 2);
  });
});

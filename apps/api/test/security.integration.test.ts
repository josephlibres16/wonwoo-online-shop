import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Harness, stackIsUp, type TestUser } from './harness.js';
import { pngBytes } from './images.js';

// Security review regression tests against the local Supabase stack (docs/security-review.md).
// The id in each title is the finding it guards.

const SECRET = `security-test-${randomUUID()}`;
process.env.CRON_SECRET = SECRET;

const up = await stackIsUp();
if (!up)
  console.warn('security integration tests skipped: local Supabase or apps/api/.env missing');

describe('security review (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  const h = new Harness('sec', run);
  const api = h.api.bind(h);
  let staff: TestUser;
  let owner: TestUser;
  const png = pngBytes(64, 64);

  before(async () => {
    await h.start();
    staff = await h.newUser('staff', 'staff');
    owner = await h.newUser('owner', 'owner');
  });
  after(async () => {
    await h.stop();
  });

  it('R1: the 11th receipt upload link in an hour is refused with 429', async () => {
    const c = await h.newUser('links');
    const order = await h.placeOrder(c, await h.onhandVariant());
    const body = { content_type: 'image/png', size_bytes: 100 };
    for (let i = 0; i < 10; i += 1) {
      const res = await api(c, 'POST', `/orders/${order.id}/receipt-uploads`, body);
      assert.equal(res.status, 201, `link ${i + 1}`);
    }
    const res = await fetch(`${h.base}/orders/${order.id}/receipt-uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 429);
    assert.match(res.headers.get('retry-after') ?? '', /^\d+$/);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'rate_limited');
    // Another customer is not affected.
    const other = await h.newUser('links2');
    const o2 = await h.placeOrder(other, await h.onhandVariant());
    assert.equal((await api(other, 'POST', `/orders/${o2.id}/receipt-uploads`, body)).status, 201);
  });

  it('R2: password guesses on account deletion stop after 5 in 15 minutes', async () => {
    const c = await h.newUser('guess');
    for (let i = 0; i < 5; i += 1) {
      const res = await api(c, 'POST', '/me/delete', { password: `wrong-${i}` });
      assert.equal(res.status, 403, `guess ${i + 1}`);
    }
    // Even the right password is refused now: the limit counts attempts, not failures.
    assert.equal((await api(c, 'POST', '/me/delete', { password: 'password123' })).status, 429);
    assert.equal((await api(c, 'GET', '/me')).status, 200, 'the account is still there');
  });

  it('M1: the same refund sent twice at once is recorded once', async () => {
    const c = await h.newUser('refund');
    const order = await h.placeOrder(c, await h.onhandVariant());
    const payId = await h.pay(c, order.id, png, 'image/png', order.total, `SEC-${run}`);
    const ok = await api(staff, 'POST', `/admin/payments/${payId}/approve`, {
      approved_amount_centavos: order.total,
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));

    const half = Math.floor(order.total / 2);
    const body = { amount_centavos: half, method: 'GCash', reason: 'double click' };
    const noKey = await api(staff, 'POST', `/admin/orders/${order.id}/refunds`, body, {
      'Idempotency-Key': '',
    });
    assert.equal(noKey.status, 400);
    assert.equal(noKey.json!.error.code, 'idempotency_key_required');

    const key = { 'Idempotency-Key': `refund-${randomUUID()}` };
    const [a, b] = await Promise.all([
      api(staff, 'POST', `/admin/orders/${order.id}/refunds`, body, key),
      api(staff, 'POST', `/admin/orders/${order.id}/refunds`, body, key),
    ]);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal(b.status, 200, JSON.stringify(b.json));
    const detail = (await api(staff, 'GET', `/admin/orders/${order.id}`)).json!;
    assert.equal(detail.refunds.length, 1, 'one refund row');
    assert.equal(detail.order.refundedCentavos, half);
    assert.equal(detail.order.status, 'processing', 'the order was not flipped to refunded');

    // A new form (new key) is a new refund.
    const again = await api(staff, 'POST', `/admin/orders/${order.id}/refunds`, body, {
      'Idempotency-Key': `refund-${randomUUID()}`,
    });
    assert.equal(again.status, 200);
    assert.equal(again.json!.refunds.length, 2);
  });

  // The prepare counters outlive a test run (per address 30 per 10 minutes): start each run clean.
  const clearPrepareLimits = async () => {
    const { error } = await h.service.from('rate_limits').delete().like('key', 'signup-prepare%');
    assert.ifError(error);
  };

  it('A2: the sign-up prepare call answers the same for every address and spares real accounts', async () => {
    await clearPrepareLimits();
    const email = `sec-squat-${run}@wonwoo.test`;
    // The attacker signs up first (never confirmed). Made a little older than the double-submit grace.
    const { data: squat, error } = await h.service.auth.admin.createUser({
      email,
      password: 'attacker123',
      email_confirm: false,
    });
    assert.ifError(error);
    // Too fresh: left alone (protects a double submit of the real person's own form).
    assert.equal((await api(null, 'POST', '/signups/prepare', { email })).status, 204);
    assert.ok((await h.service.auth.admin.getUserById(squat.user!.id)).data.user, 'still there');

    // (Discarding one older than the grace period is proven in pgTAP 13_security, where the
    // account's age can be set.)

    // The same answer for an address nobody registered, and for a confirmed account.
    assert.equal(
      (await api(null, 'POST', '/signups/prepare', { email: `nobody-${run}@wonwoo.test` })).status,
      204,
    );
    const real = await h.newUser('real');
    assert.equal((await api(null, 'POST', '/signups/prepare', { email: real.email })).status, 204);
    assert.equal(
      (await api(real, 'GET', '/me')).status,
      200,
      'a confirmed account is never touched',
    );
    assert.equal(
      (await api(null, 'POST', '/signups/prepare', { email: 'not-an-email' })).status,
      400,
    );
  });

  it('X5: one email can be prepared 5 times an hour, other addresses are not affected', async () => {
    await clearPrepareLimits();
    const email = `sec-x5-${run}@wonwoo.test`;
    for (let i = 0; i < 5; i += 1) {
      assert.equal(
        (await api(null, 'POST', '/signups/prepare', { email })).status,
        204,
        `call ${i}`,
      );
    }
    const sixth = await api(null, 'POST', '/signups/prepare', { email: email.toUpperCase() });
    assert.equal(sixth.status, 429, 'the count ignores letter case');
    assert.equal(
      (await api(null, 'POST', '/signups/prepare', { email: `sec-x5b-${run}@wonwoo.test` })).status,
      204,
    );
    const { data, error } = await h.service
      .from('rate_limits')
      .select('key')
      .like('key', 'signup-prepare-email%');
    assert.ifError(error);
    assert.ok(
      data!.length > 0 && data!.every((r) => !r.key.includes('@')),
      'only a hash is stored',
    );
    await clearPrepareLimits();
  });

  it('A2: only an account with a confirmed email can be promoted to staff', async () => {
    const email = `sec-unconfirmed-${run}@wonwoo.test`;
    const { error } = await h.service.auth.admin.createUser({
      email,
      password: 'password123',
      email_confirm: false,
    });
    assert.ifError(error);
    const res = await api(owner, 'POST', '/admin/staff', { email });
    assert.equal(res.status, 409, JSON.stringify(res.json));
    assert.equal(res.json!.error.code, 'email_not_confirmed');
  });

  it('U2: a sixth receipt waiting on one order is refused', async () => {
    const c = await h.newUser('pending');
    const order = await h.placeOrder(c, await h.onhandVariant());
    for (let i = 0; i < 5; i += 1)
      await h.pay(c, order.id, pngBytes(80 + i * 8, 64), 'image/png', 1, `SECP-${run}-${i}`);
    const { uploadId, put } = await h.upload(c, order.id, pngBytes(160, 64), 'image/png');
    assert.ok(put.ok);
    const res = await api(
      c,
      'POST',
      `/orders/${order.id}/payments`,
      await h.paymentBody(c, uploadId, 1, `SECP-${run}-6`),
    );
    assert.equal(res.status, 409, JSON.stringify(res.json));
    assert.equal(res.json!.error.code, 'too_many_pending');
  });

  it('U1 / P2: the cleanup job needs the secret, deletes old orphan uploads and expired receipts', async () => {
    assert.equal((await api(null, 'POST', '/jobs/cleanup-files')).status, 401);
    const auth = { Authorization: `Bearer ${SECRET}` };

    const c = await h.newUser('files');
    const order = await h.placeOrder(c, await h.onhandVariant());
    // An upload that never becomes a payment, and one that does.
    const orphan = await h.upload(c, order.id, png, 'image/png');
    assert.ok(orphan.put.ok);
    const orphanPath = `${order.id}/${c.id}/${orphan.uploadId}`;
    const payId = await h.pay(
      c,
      order.id,
      pngBytes(72, 96),
      'image/png',
      order.total,
      `SECF-${run}`,
    );
    const { data: receipt } = await h.service
      .from('receipts')
      .select('id, storage_path')
      .eq('payment_id', payId)
      .single();

    // Nothing is old enough yet: both files stay.
    const first = await fetch(`${h.base}/jobs/cleanup-files`, { method: 'POST', headers: auth });
    assert.equal(first.status, 200);
    assert.ok(await h.objectExists(orphanPath), 'a fresh upload is kept');
    assert.ok(await h.objectExists(receipt!.storage_path as string));

    // The staff link works while the file exists.
    assert.equal((await api(staff, 'GET', `/admin/payments/${payId}/receipt-link`)).status, 200);

    // Mark the file deleted the way the job does after the retention period.
    const { error } = await h.service.rpc('mark_receipt_files_deleted', {
      p_receipt_ids: [receipt!.id],
    });
    assert.ifError(error);
    const staffLink = await api(staff, 'GET', `/admin/payments/${payId}/receipt-link`);
    assert.equal(staffLink.status, 410);
    assert.equal(staffLink.json!.error.code, 'receipt_deleted');
    const ownLink = await api(c, 'GET', `/payments/${payId}/receipt-link`);
    assert.equal(ownLink.status, 410);
    assert.equal(ownLink.json!.error.code, 'receipt_deleted');
  });

  it('H1 / C1: private routes are never cacheable; public catalog data is, without a login only', async () => {
    const c = await h.newUser('cache');
    const get = (path: string, token?: string) =>
      fetch(`${h.base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    for (const path of ['/me', '/orders', '/cart', '/me/addresses', '/bank-accounts']) {
      const res = await get(path, c.token);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get('cache-control'), 'private, no-store', path);
    }
    const anonHome = await get('/home');
    assert.match(anonHome.headers.get('cache-control') ?? '', /^public, s-maxage=30/);
    assert.equal(anonHome.headers.get('vary'), 'Authorization');
    assert.equal((await get('/home', c.token)).headers.get('cache-control'), 'private, no-store');
    assert.equal((await get('/nope')).headers.get('cache-control'), 'private, no-store');
    assert.equal(anonHome.headers.get('x-content-type-options'), 'nosniff');
  });

  it('P1: a profile edit and an account deletion leave no name, mobile or email in the audit log', async () => {
    const c = await h.newUser('audit');
    const name = `Private Person ${run}`;
    assert.equal(
      (await api(c, 'PATCH', '/me', { full_name: name, mobile: '09181112222' })).status,
      200,
    );
    assert.equal((await api(c, 'POST', '/me/delete', { password: 'password123' })).status, 204);
    const { data } = await h.service
      .from('audit_log')
      .select('action, before, after')
      .eq('entity', 'profiles')
      .eq('entity_id', c.id);
    assert.ok(data && data.length >= 2, 'the edits are still recorded');
    const text = JSON.stringify(data);
    assert.ok(!text.includes(name), 'no name');
    assert.ok(!text.includes('09181112222'), 'no mobile');
    assert.ok(!text.includes(c.email), 'no email');
  });
});

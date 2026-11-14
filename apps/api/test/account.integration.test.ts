import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import {
  Harness,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  stackIsUp,
  type Json,
  type TestUser,
} from './harness.js';
import { pdfBytes } from './images.js';
import { listBarangays, listCities, listRegions } from '../src/lib/psgc/index.js';

// Customer account (phase 10) against the local Supabase stack. Skipped when it is not running.

const up = await stackIsUp();
if (!up) console.warn('account integration tests skipped: local Supabase or apps/api/.env missing');

const PDF = 'application/pdf';
const uniquePdf = () => pdfBytes(`/Note (${randomUUID()}) `);

describe('customer account (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  const h = new Harness('acct', run);
  let staff: TestUser;

  before(async () => {
    await h.start();
    staff = await h.newUser('staff', 'staff');
  });
  after(async () => {
    await h.stop();
  });

  const orderNumber = async (orderId: string) => {
    const { data, error } = await h.service
      .from('orders')
      .select('order_number')
      .eq('id', orderId)
      .single();
    if (error) throw error;
    return data.order_number as string;
  };

  /** Pays an order in full and has staff approve it: processing. */
  async function payAndApprove(customer: TestUser, order: { id: string; total: number }) {
    const paymentId = await h.pay(
      customer,
      order.id,
      uniquePdf(),
      PDF,
      order.total,
      `ACCT-${randomUUID().slice(0, 8)}`,
    );
    const approved = await h.api(staff, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: order.total,
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    return paymentId;
  }

  async function deliver(customer: TestUser, order: { id: string }) {
    const couriers = (await h.api(null, 'GET', '/couriers')).json!.couriers as Json[];
    for (const body of [
      { to_status: 'packed' },
      { to_status: 'shipped', tracking_number: 'TRK-ACCT', courier_id: couriers[0]!.id },
    ]) {
      const res = await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, body);
      assert.equal(res.status, 200, JSON.stringify(res.json));
    }
    const received = await h.api(customer, 'POST', `/orders/${order.id}/received`);
    assert.equal(received.status, 200, JSON.stringify(received.json));
    assert.equal(received.json!.order.status, 'delivered');
  }

  it('lists only the caller’s own orders, with tab counts and filters', async () => {
    const mine = await h.newUser('lister');
    const theirs = await h.newUser('neighbour');
    const variant = await h.onhandVariant();
    const a = await h.placeOrder(mine, variant);
    const b = await h.placeOrder(mine, variant);
    const c = await h.placeOrder(theirs, variant);

    const all = await h.api(mine, 'GET', '/orders');
    assert.equal(all.status, 200, JSON.stringify(all.json));
    const ids = (all.json!.orders as Json[]).map((o) => o.id);
    assert.deepEqual(new Set(ids), new Set([a.id, b.id]));
    assert.ok(!ids.includes(c.id));
    assert.equal(all.json!.counts.all, 2);
    assert.equal(all.json!.counts.to_pay, 2);
    assert.equal(all.json!.counts.cancelled, 0);

    const cancelled = await h.api(mine, 'POST', `/orders/${b.id}/cancel`);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
    const tab = await h.api(mine, 'GET', '/orders?status=cancelled');
    assert.deepEqual(
      (tab.json!.orders as Json[]).map((o) => o.id),
      [b.id],
    );
    assert.equal(tab.json!.counts.to_pay, 1);

    const bad = await h.api(mine, 'GET', '/orders?status=nonsense');
    assert.equal(bad.status, 400);
    assert.equal((await h.api(null, 'GET', '/orders')).status, 401);

    // Another customer's order is a 404 by number, too.
    const detail = await h.api(theirs, 'GET', `/orders/${await orderNumber(a.id)}`);
    assert.equal(detail.status, 404);
  });

  it('keeps each customer’s saved addresses private', async () => {
    const mine = await h.newUser('addr-a');
    const theirs = await h.newUser('addr-b');
    const ncr = listRegions().find((r) => /NCR|Capital/i.test(r.name))!;
    const city = listCities(ncr.code, 'none')![0]!;
    const barangay = listBarangays(city.code)![0]!;
    const address = {
      recipient_name: 'Addr A',
      mobile: '09171234567',
      region_code: ncr.code,
      province_code: null,
      city_code: city.code,
      barangay_code: barangay.code,
      street_line: '1 Private St',
      postal_code: null,
    };

    const saved = await h.api(mine, 'POST', '/me/addresses', { ...address, make_default: true });
    assert.equal(saved.status, 201, JSON.stringify(saved.json));
    const addressId = saved.json!.address.id as string;

    assert.equal((await h.api(mine, 'GET', '/me/addresses')).json!.addresses.length, 1);
    assert.equal((await h.api(theirs, 'GET', '/me/addresses')).json!.addresses.length, 0);
    assert.equal((await h.api(theirs, 'DELETE', `/me/addresses/${addressId}`)).status, 404);
    assert.equal((await h.api(theirs, 'POST', `/me/addresses/${addressId}/default`)).status, 404);
    assert.equal((await h.api(mine, 'GET', '/me/addresses')).json!.addresses.length, 1);
  });

  it('cancels an unpaid order, shows the timeline, and refuses someone else’s order', async () => {
    const owner = await h.newUser('canceller');
    const intruder = await h.newUser('intruder');
    const order = await h.placeOrder(owner, await h.onhandVariant());

    const detail = await h.api(owner, 'GET', `/orders/${await orderNumber(order.id)}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json!.order.canCancel, true);
    assert.equal(detail.json!.order.events[0].toStatus, 'awaiting_payment');

    const refused = await h.api(intruder, 'POST', `/orders/${order.id}/cancel`);
    assert.equal(refused.status, 404);
    const stillOpen = await h.api(staff, 'GET', `/admin/orders/${order.id}`);
    assert.equal(stillOpen.json!.order.status, 'awaiting_payment');

    const done = await h.api(owner, 'POST', `/orders/${order.id}/cancel`);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json!.order.status, 'cancelled');
    assert.equal(done.json!.order.canCancel, false);
    assert.deepEqual(
      (done.json!.order.events as Json[]).map((e) => e.toStatus),
      ['awaiting_payment', 'cancelled'],
    );

    // Cancelling twice is a state conflict, not a second cancellation.
    assert.equal((await h.api(owner, 'POST', `/orders/${order.id}/cancel`)).status, 409);
    assert.equal((await h.api(owner, 'POST', `/orders/${randomUUID()}/cancel`)).status, 404);
  });

  it('refuses to cancel once a payment was approved (A5), and while a receipt is under review', async () => {
    const customer = await h.newUser('paid');
    const order = await h.placeOrder(customer, await h.onhandVariant());

    const paymentId = await h.pay(customer, order.id, uniquePdf(), PDF, order.total, `P-${run}-1`);
    const underReview = await h.api(customer, 'POST', `/orders/${order.id}/cancel`);
    assert.equal(underReview.status, 409, JSON.stringify(underReview.json));

    const approved = await h.api(staff, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: order.total,
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    const afterApproval = await h.api(customer, 'POST', `/orders/${order.id}/cancel`);
    assert.equal(afterApproval.status, 409, JSON.stringify(afterApproval.json));
    const view = await h.api(customer, 'GET', `/orders/${await orderNumber(order.id)}`);
    assert.equal(view.json!.order.status, 'processing');
    assert.equal(view.json!.order.canCancel, false);

    // A short payment that was approved leaves the order awaiting payment with money on it.
    const part = await h.placeOrder(customer, await h.onhandVariant());
    const partPayment = await h.pay(customer, part.id, uniquePdf(), PDF, 5000, `P-${run}-2`);
    const half = await h.api(staff, 'POST', `/admin/payments/${partPayment}/approve`, {
      approved_amount_centavos: 5000,
    });
    assert.equal(half.status, 200, JSON.stringify(half.json));
    const partCancel = await h.api(customer, 'POST', `/orders/${part.id}/cancel`);
    assert.equal(partCancel.status, 409);
    assert.equal(partCancel.json!.error.code, 'order_part_paid');
  });

  it('lets only the owner confirm receipt, and only once shipped', async () => {
    const customer = await h.newUser('receiver');
    const other = await h.newUser('receiver-2');
    const order = await h.placeOrder(customer, await h.onhandVariant());
    await payAndApprove(customer, order);

    assert.equal((await h.api(customer, 'POST', `/orders/${order.id}/received`)).status, 403);
    const couriers = (await h.api(null, 'GET', '/couriers')).json!.couriers as Json[];
    for (const body of [
      { to_status: 'packed' },
      { to_status: 'shipped', tracking_number: 'TRK-RCV', courier_id: couriers[0]!.id },
    ]) {
      assert.equal(
        (await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, body)).status,
        200,
      );
    }
    assert.equal((await h.api(other, 'POST', `/orders/${order.id}/received`)).status, 404);

    const shipped = await h.api(customer, 'GET', `/orders/${await orderNumber(order.id)}`);
    assert.equal(shipped.json!.order.trackingNumber, 'TRK-RCV');
    assert.equal(shipped.json!.order.canMarkReceived, true);
    const done = await h.api(customer, 'POST', `/orders/${order.id}/received`);
    assert.equal(done.json!.order.status, 'delivered');
    assert.equal(done.json!.order.deliveredAt === null, false);
  });

  it('deletes an account only when no order is open, and keeps no personal details', async () => {
    const leaver = await h.newUser('leaver');
    const variant = await h.onhandVariant();
    const unpaid = await h.placeOrder(leaver, variant);
    const paid = await h.placeOrder(leaver, variant);
    await payAndApprove(leaver, paid);

    const blockedEmail = leaver.email;
    // Wrong password first: nothing is touched.
    const wrong = await h.api(leaver, 'POST', '/me/delete', { password: 'not-the-password1' });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.json!.error.code, 'wrong_password');
    assert.equal((await h.api(leaver, 'POST', '/me/delete', {})).status, 400);

    // An unpaid order blocks it.
    const withUnpaid = await h.api(leaver, 'POST', '/me/delete', { password: 'password123' });
    assert.equal(withUnpaid.status, 409, JSON.stringify(withUnpaid.json));
    assert.equal(withUnpaid.json!.error.code, 'account_has_open_orders');
    assert.equal((await h.api(leaver, 'GET', '/me')).status, 200, 'the account is untouched');

    // Cancel the unpaid one: the processing order still blocks it.
    assert.equal((await h.api(leaver, 'POST', `/orders/${unpaid.id}/cancel`)).status, 200);
    const withProcessing = await h.api(leaver, 'POST', '/me/delete', { password: 'password123' });
    assert.equal(withProcessing.status, 409);

    // Deliver it: now the account can go.
    await deliver(leaver, paid);
    const gone = await h.api(leaver, 'POST', '/me/delete', { password: 'password123' });
    assert.equal(gone.status, 204, JSON.stringify(gone.json));

    // The login is gone and the old token is refused.
    assert.equal((await h.api(leaver, 'GET', '/me')).status, 401);
    const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const login = await anon.auth.signInWithPassword({
      email: blockedEmail,
      password: 'password123',
    });
    assert.ok(login.error, 'the login no longer works');
    const lookup = await h.service.auth.admin.getUserById(leaver.id);
    assert.ok(lookup.error || !lookup.data.user, 'the auth user is removed');

    // The profile is anonymised, the orders and payments remain without personal details.
    const { data: profile } = await h.service
      .from('profiles')
      .select('*')
      .eq('id', leaver.id)
      .single();
    assert.equal(profile!.email, null);
    assert.equal(profile!.full_name, null);
    assert.equal(profile!.mobile, null);
    assert.ok(profile!.deleted_at);
    const { data: orders } = await h.service
      .from('orders')
      .select('id, status, shipping_address, customer_note, total_centavos')
      .eq('user_id', leaver.id);
    assert.equal(orders!.length, 2);
    for (const o of orders!) {
      assert.deepEqual(o.shipping_address, { deleted: true });
      assert.equal(o.customer_note, null);
    }
    const { data: payments } = await h.service
      .from('payments')
      .select('status, approved_amount_centavos')
      .eq('user_id', leaver.id);
    assert.equal(payments!.length, 1);
    assert.equal(payments![0]!.status, 'approved');
    const { count: addresses } = await h.service
      .from('addresses')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', leaver.id);
    assert.equal(addresses, 0);
    // The order pages staff see carry nothing personal either.
    const staffView = await h.api(staff, 'GET', `/admin/orders/${paid.id}`);
    assert.equal(staffView.status, 200, JSON.stringify(staffView.json));
    assert.ok(!JSON.stringify(staffView.json).includes(blockedEmail));
    assert.ok(!JSON.stringify(staffView.json).includes('Test Buyer'));
  });

  it('does not let staff delete their own account', async () => {
    const someone = await h.newUser('staffer', 'staff');
    const res = await h.api(someone, 'POST', '/me/delete', { password: 'password123' });
    assert.equal(res.status, 403, JSON.stringify(res.json));
    assert.equal((await h.api(someone, 'GET', '/me')).status, 200);
  });
});

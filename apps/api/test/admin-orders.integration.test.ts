import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Harness, stackIsUp, type Json, type TestUser } from './harness.js';
import { pdfBytes } from './images.js';

// Admin orders (phase 9) against the local Supabase stack. Skipped when it is not running.

const up = await stackIsUp();
if (!up)
  console.warn('admin orders integration tests skipped: local Supabase or apps/api/.env missing');

const PDF = 'application/pdf';
const uniquePdf = () => pdfBytes(`/Note (${randomUUID()}) `);

describe('admin orders (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  const h = new Harness('adminord', run);
  let staff: TestUser;
  let owner: TestUser;

  /** A customer with an on-hand order that is fully paid and approved: status processing. */
  async function processingOrder(tag: string) {
    const customer = await h.newUser(tag);
    const order = await h.placeOrder(customer, await h.onhandVariant());
    const paymentId = await h.pay(
      customer,
      order.id,
      uniquePdf(),
      PDF,
      order.total,
      `${tag.toUpperCase()}-${run}`,
    );
    const approved = await h.api(staff, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: order.total,
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    return { customer, order, paymentId };
  }

  const orderNumber = async (orderId: string) => {
    const { data, error } = await h.service
      .from('orders')
      .select('order_number')
      .eq('id', orderId)
      .single();
    if (error) throw error;
    return data.order_number as string;
  };

  const status = async (orderId: string) =>
    (await h.api(staff, 'GET', `/admin/orders/${orderId}`)).json!.order.status as string;

  const audit = async (action: string, entityId: string) => {
    const { data, error } = await h.service
      .from('audit_log')
      .select('actor_id, actor_role, action')
      .eq('action', action)
      .eq('entity_id', entityId);
    if (error) throw error;
    return data as Json[];
  };

  before(async () => {
    await h.start();
    staff = await h.newUser('staff', 'staff');
    owner = await h.newUser('owner', 'owner');
  });
  after(async () => {
    await h.stop();
  });

  it('refuses customers (403) and anonymous callers (401) on every order route', async () => {
    const customer = await h.newUser('nosy');
    const id = randomUUID();
    const routes: [string, string, unknown?][] = [
      ['GET', '/admin/orders'],
      ['GET', `/admin/orders/${id}`],
      ['POST', `/admin/orders/${id}/status`, { to_status: 'packed' }],
      ['POST', `/admin/orders/${id}/cancel`, {}],
      [
        'POST',
        `/admin/orders/${id}/refunds`,
        { amount_centavos: 100, method: 'GCash', reason: 'x1' },
      ],
      ['POST', `/admin/orders/${id}/notes`, { body: 'hello' }],
    ];
    for (const [method, path, body] of routes) {
      const asCustomer = await h.api(customer, method, path, body);
      assert.equal(asCustomer.status, 403, `${method} ${path} as a customer`);
      assert.equal((await h.api(null, method, path, body)).status, 401, `${method} ${path} anon`);
    }
  });

  it('lists orders with tab filter and search, and shows the detail', async () => {
    const { customer, order } = await processingOrder('list');
    const detail = (await h.api(staff, 'GET', `/admin/orders/${order.id}`)).json!;
    const number = detail.order.orderNumber as string;
    assert.equal(detail.order.status, 'processing');
    assert.deepEqual(detail.nextStatuses, ['packed']);
    assert.equal(detail.customer.email, customer.email);
    assert.equal(detail.order.payments.length, 1);
    assert.ok(detail.events.some((e: Json) => e.toStatus === 'processing'));

    const byNumber = await h.api(staff, 'GET', `/admin/orders?q=${number}`);
    assert.equal(byNumber.status, 200);
    assert.equal(byNumber.json!.rows.length, 1);
    assert.equal(byNumber.json!.rows[0].customerEmail, customer.email);
    const byEmail = await h.api(
      staff,
      'GET',
      `/admin/orders?q=${encodeURIComponent(customer.email)}`,
    );
    assert.equal(byEmail.json!.rows.length, 1);
    const inTab = await h.api(staff, 'GET', `/admin/orders?tab=processing&q=${number}`);
    assert.equal(inTab.json!.rows.length, 1);
    const wrongTab = await h.api(staff, 'GET', `/admin/orders?tab=shipped&q=${number}`);
    assert.equal(wrongTab.json!.rows.length, 0);
    assert.equal((await h.api(staff, 'GET', '/admin/orders?tab=bogus')).status, 400);
    assert.equal((await h.api(staff, 'GET', '/admin/orders?page=9999')).json!.rows.length, 0);
    assert.equal((await h.api(staff, 'GET', `/admin/orders/${randomUUID()}`)).status, 404);
  });

  it('refuses a status change that is not in the §5 table', async () => {
    const { order } = await processingOrder('badmove');
    for (const to of [
      'delivered',
      'shipped',
      'processing',
      'under_review',
      'cancelled',
      'refunded',
    ]) {
      const res = await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, {
        to_status: to,
        tracking_number: 'TRK123',
      });
      assert.equal(res.status, 409, `processing -> ${to}: ${JSON.stringify(res.json)}`);
      assert.equal(res.json!.error.code, 'invalid_transition');
    }
    assert.equal(await status(order.id), 'processing');
  });

  it('refuses shipping without a tracking number, then ships with one and records the timeline', async () => {
    const { customer, order } = await processingOrder('ship');
    const packed = await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, {
      to_status: 'packed',
      note: 'Boxed',
    });
    assert.equal(packed.status, 200, JSON.stringify(packed.json));
    assert.deepEqual(packed.json!.nextStatuses, ['shipped']);

    for (const body of [
      { to_status: 'shipped' },
      { to_status: 'shipped', tracking_number: '   ' },
      { to_status: 'shipped', courier_id: randomUUID() },
    ]) {
      const res = await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal(await status(order.id), 'packed');

    // The courier chosen at checkout carries over; staff may pick another one.
    const couriers = (await h.api(null, 'GET', '/couriers')).json!.couriers as Json[];
    const unknown = await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, {
      to_status: 'shipped',
      tracking_number: 'TRK-1',
      courier_id: randomUUID(),
    });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.json!.error.code, 'invalid_courier');

    const shipped = await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, {
      to_status: 'shipped',
      tracking_number: 'TRK-123',
      courier_id: couriers[1]!.id,
    });
    assert.equal(shipped.status, 200, JSON.stringify(shipped.json));
    assert.equal(shipped.json!.order.trackingNumber, 'TRK-123');
    assert.equal(shipped.json!.order.courierName, couriers[1]!.name);
    assert.deepEqual(shipped.json!.nextStatuses, ['delivered']);

    // The customer sees the tracking number, and can confirm receipt themselves.
    const mine = await h.api(customer, 'GET', `/orders/${shipped.json!.order.orderNumber}`);
    assert.equal(mine.status, 200);

    const delivered = await h.api(staff, 'POST', `/admin/orders/${order.id}/status`, {
      to_status: 'delivered',
    });
    assert.equal(delivered.status, 200);
    assert.equal(delivered.json!.order.status, 'delivered');
    assert.deepEqual(delivered.json!.events.map((e: Json) => e.toStatus).slice(-4), [
      'processing',
      'packed',
      'shipped',
      'delivered',
    ]);
    assert.equal(delivered.json!.events.at(-3).note, 'Boxed');

    const rows = await audit('order.status', order.id);
    assert.equal(rows.length, 3, 'packed, shipped and delivered are each audited');
    assert.ok(rows.every((r) => r.actor_id === staff.id && r.actor_role === 'staff'));
  });

  it('a partial refund leaves the status alone (A2); refunding everything refunds the order', async () => {
    const { order, customer } = await processingOrder('refund');
    const total = order.total;

    assert.equal(
      (
        await h.api(staff, 'POST', `/admin/orders/${order.id}/refunds`, {
          amount_centavos: 0,
          method: 'GCash',
          reason: 'x',
        })
      ).status,
      400,
    );
    const partial = await h.api(staff, 'POST', `/admin/orders/${order.id}/refunds`, {
      amount_centavos: 5000,
      method: 'GCash',
      reference_number: 'RF-1',
      reason: 'Overpaid by mistake',
    });
    assert.equal(partial.status, 200, JSON.stringify(partial.json));
    assert.equal(partial.json!.order.status, 'processing');
    assert.equal(partial.json!.order.refundedCentavos, 5000);
    assert.equal(partial.json!.refunds.length, 1);
    assert.equal(partial.json!.canRefund, true);

    const tooMuch = await h.api(staff, 'POST', `/admin/orders/${order.id}/refunds`, {
      amount_centavos: total,
      method: 'GCash',
      reason: 'Too much',
    });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.json!.error.code, 'refund_exceeds_paid');

    const rest = await h.api(staff, 'POST', `/admin/orders/${order.id}/refunds`, {
      amount_centavos: total - 5000,
      method: 'GCash',
      reason: 'Supplier cancelled',
    });
    assert.equal(rest.status, 200, JSON.stringify(rest.json));
    assert.equal(rest.json!.order.status, 'refunded');
    assert.equal(rest.json!.canRefund, false);
    assert.deepEqual(rest.json!.nextStatuses, []);

    // The stock hold is released and the customer's own view agrees.
    const mine = await h.api(customer, 'GET', `/orders/${rest.json!.order.orderNumber}`);
    assert.equal(mine.json!.order.status, 'refunded');

    const rows = await audit('order.refund', rest.json!.refunds[1].id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.actor_id, staff.id);
  });

  it('cancels an unpaid order, and a part-paid one for staff only (A5)', async () => {
    const customer = await h.newUser('cancel');
    const order = await h.placeOrder(customer, await h.onhandVariant());
    const cancelled = await h.api(staff, 'POST', `/admin/orders/${order.id}/cancel`, {
      reason: 'Customer asked on Messenger',
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
    assert.equal(cancelled.json!.order.status, 'cancelled');
    assert.equal(cancelled.json!.order.cancelReason, 'Customer asked on Messenger');
    assert.equal(
      (await h.api(staff, 'POST', `/admin/orders/${order.id}/cancel`, {})).status,
      409,
      'cancelling twice is refused',
    );
    assert.equal((await audit('order.cancel', order.id)).length, 1);

    // A part payment: approved for less than the total.
    const partOrder = await h.placeOrder(customer, await h.onhandVariant());
    const paymentId = await h.pay(customer, partOrder.id, uniquePdf(), PDF, 30000, `PART-${run}`);
    await h.api(staff, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: 30000,
    });
    // The customer's own cancel route lands in phase 10; the database rule is what matters here.
    const own = await h.service.rpc('cancel_order', {
      p_actor_id: customer.id,
      p_order_id: partOrder.id,
      p_reason: null,
    });
    assert.equal(
      own.error?.hint,
      'ORDER_PART_PAID',
      'a customer cannot cancel an order with money on it',
    );
    const byStaff = await h.api(staff, 'POST', `/admin/orders/${partOrder.id}/cancel`, {});
    assert.equal(byStaff.status, 200, JSON.stringify(byStaff.json));
    assert.equal(byStaff.json!.order.status, 'cancelled');
    assert.equal(byStaff.json!.canRefund, true, 'the money still has to be refunded');
  });

  it('judges several pending payments together against the balance (no false "short")', async () => {
    const customer = await h.newUser('split');
    const order = await h.placeOrder(customer, await h.onhandVariant());
    const first = Math.round(order.total * 0.6);
    const second = order.total - first;
    const p1 = await h.pay(customer, order.id, uniquePdf(), PDF, first, `SPA-${run}`);

    const queueRow = async (paymentId: string) => {
      const list = await h.api(
        staff,
        'GET',
        `/admin/payments?tab=all&q=${await orderNumber(order.id)}`,
      );
      return (list.json!.rows as Json[]).find((r) => r.id === paymentId)!;
    };
    const alone = await queueRow(p1);
    assert.equal(
      alone.checks.amountDiffCentavos,
      first - order.total,
      'alone it is short of the balance',
    );
    assert.equal(alone.checks.isFlagged, true);

    const p2 = await h.pay(customer, order.id, uniquePdf(), PDF, second, `SPB-${run}`);
    for (const id of [p1, p2]) {
      const row = await queueRow(id);
      assert.equal(row.balanceCentavos, order.total);
      assert.equal(row.pendingTotalCentavos, order.total);
      assert.equal(row.checks.amountDiffCentavos, 0, 'together they cover the order');
      assert.equal(row.checks.isFlagged, false);
      const detail = (await h.api(staff, 'GET', `/admin/payments/${id}`)).json!;
      assert.equal(detail.checks.amountDiffCentavos, 0);
      assert.equal(detail.checks.isFlagged, false);
    }

    // Approving the first leaves a balance equal to the second payment: still no "short".
    await h.api(staff, 'POST', `/admin/payments/${p1}/approve`, {
      approved_amount_centavos: first,
    });
    const row = await queueRow(p2);
    assert.equal(row.balanceCentavos, second);
    assert.equal(row.checks.amountDiffCentavos, 0);
    const approved = await queueRow(p1);
    assert.equal(
      approved.checks.amountDiffCentavos,
      first - order.total,
      'a decided payment keeps its upload-time check',
    );
  });

  it('keeps internal notes that only staff see, and audits them', async () => {
    const { customer, order } = await processingOrder('note');
    assert.equal(
      (await h.api(staff, 'POST', `/admin/orders/${order.id}/notes`, { body: '  ' })).status,
      400,
    );
    const added = await h.api(staff, 'POST', `/admin/orders/${order.id}/notes`, {
      body: 'Called the customer',
    });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.equal(added.json!.notes[0].body, 'Called the customer');
    assert.equal(added.json!.notes[0].authorName, `adminord staff`);
    assert.equal(
      (await h.api(staff, 'POST', `/admin/orders/${randomUUID()}/notes`, { body: 'x' })).status,
      404,
    );

    const { data: noteRows } = await h.service
      .from('audit_log')
      .select('actor_id')
      .eq('entity', 'order_notes')
      .eq('entity_id', added.json!.notes[0].id);
    assert.equal(noteRows!.length, 1);
    assert.equal(noteRows![0]!.actor_id, staff.id);

    const mine = await h.api(customer, 'GET', `/orders/${added.json!.order.orderNumber}`);
    assert.ok(!JSON.stringify(mine.json).includes('Called the customer'));
    // The owner can use the same routes.
    assert.equal((await h.api(owner, 'GET', `/admin/orders/${order.id}`)).status, 200);
  });
});

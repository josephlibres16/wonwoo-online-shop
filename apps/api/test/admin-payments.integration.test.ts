import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Harness, SUPABASE_URL, stackIsUp, type TestUser } from './harness.js';
import { pdfBytes } from './images.js';

// Admin payment verification (phase 8) against the local Supabase stack. Skipped when it is not
// running. Every receipt is a PDF with a unique comment, so no check fires by accident (images from
// earlier runs would otherwise match as look-alikes); the duplicate case re-uses the same bytes.

const up = await stackIsUp();
if (!up)
  console.warn('admin payments integration tests skipped: local Supabase or apps/api/.env missing');

const uniquePdf = () => pdfBytes(`/Note (${randomUUID()}) `);
const PDF = 'application/pdf';

describe('admin payments (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  const h = new Harness('adminpay', run);
  let staffA: TestUser;
  let staffB: TestUser;
  let owner: TestUser;

  const orderNumber = async (orderId: string) => {
    const { data, error } = await h.service
      .from('orders')
      .select('order_number')
      .eq('id', orderId)
      .single();
    if (error) throw error;
    return data.order_number as string;
  };

  const auditRows = async (action: string, entityId: string) => {
    const { data, error } = await h.service
      .from('audit_log')
      .select('actor_id, actor_role')
      .eq('action', action)
      .eq('entity_id', entityId);
    if (error) throw error;
    return data;
  };

  /** A new customer with one paid-for (receipt uploaded) on-hand order. */
  async function customerWithReceipt(tag: string, amount?: (total: number) => number) {
    const customer = await h.newUser(tag);
    const order = await h.placeOrder(customer, await h.onhandVariant());
    const bytes = uniquePdf();
    const ref = `${tag.toUpperCase()}-${run}`;
    const paymentId = await h.pay(
      customer,
      order.id,
      bytes,
      PDF,
      amount ? amount(order.total) : order.total,
      ref,
    );
    return { customer, order, paymentId, bytes, ref };
  }

  before(async () => {
    await h.start();
    staffA = await h.newUser('staffa', 'staff');
    staffB = await h.newUser('staffb', 'staff');
    owner = await h.newUser('owner', 'owner');
  });

  after(async () => {
    await h.stop();
  });

  it('refuses customers (403) and anonymous callers (401) on every admin route', async () => {
    const customer = await h.newUser('nosy');
    const id = randomUUID();
    const routes: [string, string, unknown?][] = [
      ['GET', '/admin/payments'],
      ['GET', '/admin/payments?tab=flagged&q=WW'],
      ['GET', '/admin/payments/stats'],
      ['GET', `/admin/payments/${id}`],
      ['GET', `/admin/payments/${id}/receipt-link`],
      ['POST', `/admin/payments/${id}/approve`, { approved_amount_centavos: 100 }],
      ['POST', `/admin/payments/${id}/reject`, { reason: 'Not a receipt' }],
      ['POST', `/admin/orders/${id}/reinstate`, {}],
      ['GET', '/admin/audit-log'],
    ];
    for (const [method, path, body] of routes) {
      const asCustomer = await h.api(customer, method, path, body);
      assert.equal(asCustomer.status, 403, `${method} ${path} as a customer`);
      assert.equal(asCustomer.json!.error.code, 'forbidden');
      assert.equal(
        (await h.api(null, method, path, body)).status,
        401,
        `${method} ${path} anonymous`,
      );
    }
  });

  it('the audit log is for owners only', async () => {
    assert.equal((await h.api(staffA, 'GET', '/admin/audit-log')).status, 403);
    const res = await h.api(owner, 'GET', '/admin/audit-log?action=payment.');
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.ok(res.json!.rows.every((r: { action: string }) => r.action.startsWith('payment.')));
    assert.equal((await h.api(owner, 'GET', '/admin/audit-log?action=x%25')).status, 400);
  });

  let first: Awaited<ReturnType<typeof customerWithReceipt>>;
  let dupPaymentId = '';

  it('lists a new receipt under pending and finds it by order number, reference or email', async () => {
    first = await customerWithReceipt('first');
    const number = await orderNumber(first.order.id);

    const pending = await h.api(staffA, 'GET', `/admin/payments?tab=pending&q=${number}`);
    assert.equal(pending.status, 200, JSON.stringify(pending.json));
    assert.equal(pending.json!.total, 1);
    const row = pending.json!.rows[0];
    assert.equal(row.id, first.paymentId);
    assert.equal(row.orderNumber, number);
    assert.equal(row.declaredAmountCentavos, first.order.total);
    assert.equal(row.checks.isFlagged, false, 'exact amount, new reference, new file');

    // The reference matches however it is typed (normalised like reference_norm).
    const byRef = await h.api(staffA, 'GET', `/admin/payments?tab=all&q=first ${run}`);
    assert.deepEqual(
      byRef.json!.rows.map((r: { id: string }) => r.id),
      [first.paymentId],
    );
    const byEmail = await h.api(
      staffA,
      'GET',
      `/admin/payments?tab=all&q=${encodeURIComponent(first.customer.email)}`,
    );
    assert.deepEqual(
      byEmail.json!.rows.map((r: { id: string }) => r.id),
      [first.paymentId],
    );
    // Filter syntax in the search box is neutralised, not interpreted.
    const odd = await h.api(
      staffA,
      'GET',
      `/admin/payments?q=${encodeURIComponent('a),status.eq.approved,(')}`,
    );
    assert.equal(odd.status, 200);
    assert.equal((await h.api(staffA, 'GET', '/admin/payments?tab=nope')).status, 400);
  });

  it('flags the same receipt file and reference on another order, with the matches in the detail', async () => {
    const copycat = await h.newUser('copycat');
    const order = await h.placeOrder(copycat, await h.onhandVariant());
    dupPaymentId = await h.pay(copycat, order.id, first.bytes, PDF, order.total, first.ref);

    const flagged = await h.api(
      staffA,
      'GET',
      `/admin/payments?tab=flagged&q=${await orderNumber(order.id)}`,
    );
    assert.equal(flagged.json!.total, 1);
    assert.equal(flagged.json!.rows[0].checks.duplicateReceipt, true);
    assert.equal(flagged.json!.rows[0].checks.referenceReused, true);

    const detail = await h.api(staffA, 'GET', `/admin/payments/${dupPaymentId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.json));
    const firstNumber = await orderNumber(first.order.id);
    assert.deepEqual(detail.json!.checks.duplicateReceipt, {
      paymentId: first.paymentId,
      orderNumber: firstNumber,
      kind: 'exact',
    });
    assert.deepEqual(detail.json!.checks.referenceReused, {
      paymentId: first.paymentId,
      orderNumber: firstNumber,
    });
    assert.equal(detail.json!.checks.isFlagged, true);
    assert.equal(detail.json!.customer.email, copycat.email);
    assert.equal(detail.json!.receipt.mimeType, PDF);
    assert.equal(detail.json!.isOwnOrder, false);
    assert.equal(detail.json!.order.balanceCentavos, order.total);

    const stats = await h.api(staffA, 'GET', '/admin/payments/stats');
    assert.equal(stats.status, 200);
    assert.ok(stats.json!.pendingCount >= 2);
    assert.ok(stats.json!.flaggedCount >= 1);
  });

  it('gives staff a short-lived receipt link and audits each view', async () => {
    const res = await h.api(staffA, 'GET', `/admin/payments/${first.paymentId}/receipt-link`);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json!.mimeType, PDF);
    assert.equal(res.json!.expiresInSeconds, 120);
    const file = await fetch(`${SUPABASE_URL}${res.json!.signedPath}`);
    assert.equal(file.status, 200);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), first.bytes);

    const rows = await auditRows('receipt.view', first.paymentId);
    assert.deepEqual(rows, [{ actor_id: staffA.id, actor_role: 'staff' }]);
    assert.equal(
      (await h.api(staffA, 'GET', `/admin/payments/${randomUUID()}/receipt-link`)).status,
      404,
    );
  });

  it('two staff approving the same payment at once: exactly one wins', async () => {
    const body = { approved_amount_centavos: first.order.total };
    const results = await Promise.all([
      h.api(staffA, 'POST', `/admin/payments/${first.paymentId}/approve`, body),
      h.api(staffB, 'POST', `/admin/payments/${first.paymentId}/approve`, body),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409], JSON.stringify(results.map((r) => r.json)));
    const loser = results.find((r) => r.status === 409)!;
    assert.equal(loser.json!.error.code, 'already_reviewed');
    const winner = results.find((r) => r.status === 200)!;
    assert.equal(winner.json!.payment.status, 'approved');
    assert.equal(winner.json!.order.status, 'processing');
    assert.equal(winner.json!.order.balanceCentavos, 0);

    const { data: order } = await h.service
      .from('orders')
      .select('paid_centavos')
      .eq('id', first.order.id)
      .single();
    assert.equal(order!.paid_centavos, first.order.total, 'counted once');

    const rows = await auditRows('payment.approve', first.paymentId);
    assert.equal(rows.length, 1);
    const winnerId = results[0]!.status === 200 ? staffA.id : staffB.id;
    assert.equal(rows[0]!.actor_id, winnerId);
    assert.equal(
      winner.json!.payment.reviewedByName,
      `adminpay staff${winnerId === staffA.id ? 'a' : 'b'}`,
    );
  });

  it('staff cannot review a payment on their own order', async () => {
    const order = await h.placeOrder(staffA, await h.onhandVariant());
    const paymentId = await h.pay(staffA, order.id, uniquePdf(), PDF, order.total, `SELF-${run}`);
    const detail = await h.api(staffA, 'GET', `/admin/payments/${paymentId}`);
    assert.equal(detail.json!.isOwnOrder, true);

    const approve = await h.api(staffA, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: order.total,
    });
    assert.equal(approve.status, 403);
    assert.equal(approve.json!.error.code, 'self_review');
    const reject = await h.api(staffA, 'POST', `/admin/payments/${paymentId}/reject`, {
      reason: 'Looks wrong',
    });
    assert.equal(reject.status, 403);
    assert.equal(reject.json!.error.code, 'self_review');
    assert.equal((await auditRows('payment.approve', paymentId)).length, 0);
  });

  it('a partial approval records what was received and leaves a balance with a fresh deadline', async () => {
    const short = 20000;
    const { order, paymentId } = await customerWithReceipt('partial', (t) => t - short);
    const bad = await h.api(staffA, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: 0,
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.json!.error.code, 'validation_error');
    for (const amount of [-500, 12.5, '100'])
      assert.equal(
        (
          await h.api(staffA, 'POST', `/admin/payments/${paymentId}/approve`, {
            approved_amount_centavos: amount,
          })
        ).status,
        400,
        `amount ${String(amount)}`,
      );

    const res = await h.api(staffA, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: order.total - short,
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json!.payment.approvedAmountCentavos, order.total - short);
    assert.equal(res.json!.order.status, 'awaiting_payment');
    assert.equal(res.json!.order.paidCentavos, order.total - short);
    assert.equal(res.json!.order.balanceCentavos, short);
    assert.ok(res.json!.order.paymentDueAt, 'a fresh deadline for the balance');
    assert.equal(res.json!.order.canPay, true);
  });

  it('a reject needs a reason, shows it to the customer, and keeps the POB slot (A3)', async () => {
    const customer = await h.newUser('pob');
    const { variantId, offerId } = await h.pobVariant();
    const order = await h.placeOrder(customer, variantId);
    const paymentId = await h.pay(customer, order.id, uniquePdf(), PDF, order.total, `POB-${run}`);

    const claim = async () => {
      const { data, error } = await h.service
        .from('pob_claims')
        .select('status, qty, order_items!inner(order_id)')
        .eq('order_items.order_id', order.id)
        .single();
      if (error) throw error;
      return data.status as string;
    };
    const slots = async () => {
      const { data } = await h.service
        .from('pob_offers')
        .select('claimed_slots')
        .eq('id', offerId)
        .single();
      return data!.claimed_slots as number;
    };
    assert.equal(await claim(), 'held');
    const before = await slots();

    for (const reason of ['', '  ', 'no'])
      assert.equal(
        (await h.api(staffA, 'POST', `/admin/payments/${paymentId}/reject`, { reason })).status,
        400,
      );
    const reason = 'The screenshot is cut off. Please upload the full receipt.';
    const res = await h.api(staffA, 'POST', `/admin/payments/${paymentId}/reject`, { reason });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json!.payment.status, 'rejected');
    assert.equal(res.json!.payment.rejectReason, reason);
    assert.equal(res.json!.order.status, 'receipt_rejected');

    assert.equal(await claim(), 'held', 'the POB claim survives a rejection');
    assert.equal(await slots(), before, 'no slot was given back');

    const mine = await h.api(customer, 'GET', `/orders/${await orderNumber(order.id)}`);
    assert.equal(mine.json!.order.payments[0].rejectReason, reason);
    assert.equal(mine.json!.order.canPay, true, 'the customer can upload again');
    assert.deepEqual(await auditRows('payment.reject', paymentId), [
      { actor_id: staffA.id, actor_role: 'staff' },
    ]);

    // Reviewing it again is refused.
    const again = await h.api(staffB, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: order.total,
    });
    assert.equal(again.status, 409);
    assert.equal(again.json!.error.code, 'already_reviewed');
  });

  it('a late receipt on an auto-cancelled order can be reinstated once', async () => {
    const customer = await h.newUser('late');
    const order = await h.placeOrder(customer, await h.onhandVariant());
    const { error: dueError } = await h.service
      .from('orders')
      .update({ payment_due_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('id', order.id);
    if (dueError) throw dueError;
    const { error: expireError } = await h.service.rpc('expire_unpaid_orders');
    if (expireError) throw expireError;

    const paymentId = await h.pay(customer, order.id, uniquePdf(), PDF, order.total, `LATE-${run}`);
    const detail = await h.api(staffA, 'GET', `/admin/payments/${paymentId}`);
    assert.equal(detail.json!.order.status, 'cancelled');
    assert.equal(detail.json!.checks.isLate, true);
    assert.equal(detail.json!.checks.isFlagged, true);
    assert.equal(detail.json!.canReinstate, true);

    const res = await h.api(staffA, 'POST', `/admin/orders/${order.id}/reinstate`, {
      note: 'Late receipt arrived',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json!.status, 'under_review');
    assert.equal((await auditRows('order.reinstate', order.id)).length, 1);

    const again = await h.api(staffA, 'POST', `/admin/orders/${order.id}/reinstate`, {});
    assert.equal(again.status, 409);
    assert.equal(again.json!.error.code, 'invalid_transition');
    assert.equal(
      (await h.api(staffA, 'POST', '/admin/orders/not-a-uuid/reinstate', {})).status,
      404,
    );
  });

  it('the owner sees the review actions in the audit log', async () => {
    const res = await h.api(owner, 'GET', '/admin/audit-log?action=payment.reject');
    assert.equal(res.status, 200);
    const row = res.json!.rows.find((r: { actorId: string }) => r.actorId === staffA.id);
    assert.ok(row, 'the reject by staff A is listed');
    assert.equal(row.actorEmail, staffA.email);
    assert.equal(row.entity, 'payments');
  });
});

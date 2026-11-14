import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { Harness, stackIsUp, type Json, type TestUser } from './harness.js';
import { pdfBytes } from './images.js';
import { createApp } from '../src/app.js';
import type { EmailSender, OutgoingEmail } from '../src/lib/email/sender.js';
import { sendQueuedEmails } from '../src/lib/email/worker.js';

// Email outbox worker, job route, reminders and auto-cancel (phase 11) against the local Supabase
// stack. Skipped when it is not running. The shared database may hold other queued mail, so every
// assertion looks only at rows addressed to this run's throwaway users.

const SECRET = 'test-cron-secret-' + randomUUID();
process.env.CRON_SECRET = SECRET;

const up = await stackIsUp();
if (!up) console.warn('email integration tests skipped: local Supabase or apps/api/.env missing');

class Recorder implements EmailSender {
  readonly name = 'recorder';
  sent: OutgoingEmail[] = [];
  failFor = new Set<string>();
  async send(email: OutgoingEmail) {
    if (this.failFor.has(email.to)) throw new Error('provider down');
    this.sent.push(email);
  }
  to(address: string) {
    return this.sent.filter((e) => e.to === address);
  }
}

describe('emails and jobs (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  const h = new Harness('mail', run);
  const site = { siteUrl: 'http://localhost:5173' };
  let staff: TestUser;
  let variantId: string;
  let routeServer: ReturnType<ReturnType<typeof createApp>['listen']>;
  let routeBase = '';
  const routeSender = new Recorder();

  before(async () => {
    await h.start();
    staff = await h.newUser('staff', 'staff');
    variantId = await h.onhandVariant();
    routeServer = createApp({ emailSender: routeSender }).listen(0);
    await new Promise((r) => routeServer.once('listening', r));
    routeBase = `http://127.0.0.1:${(routeServer.address() as AddressInfo).port}/api/v1`;
  });
  after(async () => {
    await h.stop();
    await new Promise((r) => routeServer.close(r));
  });

  const emailsFor = async (to: string) => {
    const { data, error } = await h.service.from('email_outbox').select('*').eq('to_email', to);
    if (error) throw error;
    return data as Json[];
  };

  const queue = async (to: string, extra: Json = {}) => {
    const { error } = await h.service.from('email_outbox').insert({
      to_email: to,
      template: 'payment_received',
      payload: {},
      dedupe_key: `t:${run}:${randomUUID()}`,
      ...extra,
    });
    assert.ifError(error);
  };

  const stockReserved = async () => {
    const { data, error } = await h.service
      .from('variant_stock')
      .select('stock_reserved')
      .eq('variant_id', variantId)
      .single();
    if (error) throw error;
    return data.stock_reserved as number;
  };

  const getSetting = async (key: string) =>
    (await h.service.from('settings').select('value').eq('key', key).single()).data?.value;
  const setSetting = async (key: string, value: unknown) => {
    const { error } = await h.service.from('settings').update({ value }).eq('key', key);
    assert.ifError(error);
  };

  it('sends an order email once, with the order details', async () => {
    const buyer = await h.newUser('buyer');
    const order = await h.placeOrder(buyer, variantId);
    const rec = new Recorder();
    for (
      let i = 0;
      i < 10 && (await sendQueuedEmails(h.service, rec, { ...site, limit: 100 })).claimed > 0;
      i++
    );
    const mails = rec.to(buyer.email);
    assert.equal(mails.length, 1, 'one email for the placed order');
    assert.match(mails[0]!.subject, /WW-\d+/);
    assert.match(mails[0]!.html, /₱/);
    assert.match(mails[0]!.html, /Pay to one of these accounts/);

    const again = new Recorder();
    await sendQueuedEmails(h.service, again, site);
    assert.equal(again.to(buyer.email).length, 0, 'a sent row is never sent again');
    const [row] = await emailsFor(buyer.email);
    assert.equal(row!.status, 'sent');
    assert.ok(row!.sent_at);
    assert.equal(order.id.length > 0, true);
  });

  it('two workers at once send each row exactly once', async () => {
    const to = Array.from({ length: 12 }, (_, i) => `race-${i}-${run}@wonwoo.test`);
    for (const a of to) await queue(a);
    const a = new Recorder();
    const b = new Recorder();
    await Promise.all([
      sendQueuedEmails(h.service, a, { ...site, limit: 100 }),
      sendQueuedEmails(h.service, b, { ...site, limit: 100 }),
    ]);
    // Drain anything neither worker claimed (limit), still counting across all recorders.
    const c = new Recorder();
    await sendQueuedEmails(h.service, c, { ...site, limit: 100 });
    for (const addr of to) {
      const total = a.to(addr).length + b.to(addr).length + c.to(addr).length;
      assert.equal(total, 1, `${addr} was sent ${total} times`);
    }
  });

  it('retries a failed send later and gives up after the maximum attempts', async () => {
    const to = `fail-${run}@wonwoo.test`;
    await queue(to);
    const rec = new Recorder();
    rec.failFor.add(to);
    await sendQueuedEmails(h.service, rec, site);
    let [row] = await emailsFor(to);
    assert.equal(row!.status, 'queued');
    assert.equal(row!.attempts, 1);
    assert.match(row!.last_error, /provider down/);
    assert.ok(Date.parse(row!.send_after) > Date.now() + 4 * 60_000, 'retry is delayed');

    // Not due yet: another run leaves it alone.
    await sendQueuedEmails(h.service, rec, site);
    [row] = await emailsFor(to);
    assert.equal(row!.attempts, 1);

    for (let attempt = 2; attempt <= 5; attempt++) {
      await h.service
        .from('email_outbox')
        .update({ send_after: new Date().toISOString() })
        .eq('id', row!.id);
      await sendQueuedEmails(h.service, rec, site);
      [row] = await emailsFor(to);
      assert.equal(row!.attempts, attempt);
    }
    assert.equal(row!.status, 'failed', 'gives up at 5 attempts');

    await h.service
      .from('email_outbox')
      .update({ send_after: new Date().toISOString() })
      .eq('id', row!.id);
    rec.failFor.clear();
    await sendQueuedEmails(h.service, rec, site);
    assert.equal(rec.to(to).length, 0, 'a failed row is not sent again');
  });

  it('retry succeeds once the provider recovers', async () => {
    const to = `recover-${run}@wonwoo.test`;
    await queue(to);
    const rec = new Recorder();
    rec.failFor.add(to);
    await sendQueuedEmails(h.service, rec, site);
    rec.failFor.clear();
    const [row] = await emailsFor(to);
    await h.service
      .from('email_outbox')
      .update({ send_after: new Date().toISOString() })
      .eq('id', row!.id);
    await sendQueuedEmails(h.service, rec, site);
    assert.equal(rec.to(to).length, 1);
    assert.equal((await emailsFor(to))[0]!.status, 'sent');
  });

  it('an unknown template fails for good without being sent', async () => {
    const to = `unknown-${run}@wonwoo.test`;
    await queue(to, { template: 'no_such_template' });
    const rec = new Recorder();
    await sendQueuedEmails(h.service, rec, site);
    const [row] = await emailsFor(to);
    assert.equal(row!.status, 'failed');
    assert.equal(rec.to(to).length, 0);
  });

  it('the job route refuses a missing or wrong secret and accepts the right one', async () => {
    for (const headers of [
      {},
      { Authorization: 'Bearer nope' },
      { Authorization: SECRET },
    ] as Record<string, string>[]) {
      const res = await fetch(`${routeBase}/jobs/send-emails`, { method: 'POST', headers });
      assert.equal(res.status, 401, JSON.stringify(headers));
    }
    const to = `route-${run}@wonwoo.test`;
    await queue(to);
    const ok = await fetch(`${routeBase}/jobs/send-emails`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${SECRET}` },
    });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as Json;
    assert.equal(body.provider, 'recorder');
    assert.ok(body.sent >= 1);
    assert.equal(routeSender.to(to).length, 1);
  });

  it('the job route answers 429 once its rate limit (30 calls a minute) is used up', async () => {
    const key = 'jobs:send-emails';
    const clear = async () => {
      const { error } = await h.service.from('rate_limits').delete().eq('key', key);
      assert.ifError(error);
    };
    await clear();
    try {
      // Burn the whole window through the same limiter the route uses.
      for (let i = 0; i < 30; i++) {
        const { data, error } = await h.service.rpc('check_rate_limit', {
          p_key: key,
          p_window_seconds: 60,
          p_max: 30,
        });
        assert.ifError(error);
        assert.equal(data, true, `call ${i + 1} is within the limit`);
      }
      const res = await fetch(`${routeBase}/jobs/send-emails`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${SECRET}` },
      });
      assert.equal(res.status, 429);
      assert.equal(((await res.json()) as Json).error.code, 'rate_limited');
      // A caller without the secret is still refused first, never rate limited.
      const bad = await fetch(`${routeBase}/jobs/send-emails`, { method: 'POST' });
      assert.equal(bad.status, 401);
    } finally {
      await clear();
    }
  });

  it('a payment approval and its customer email, plus the staff alert, go out', async () => {
    const buyer = await h.newUser('payer');
    const order = await h.placeOrder(buyer, variantId);
    const alertTo = `alerts-${run}@wonwoo.test`;
    const prev = await getSetting('staff_alert_email');
    await setSetting('staff_alert_email', alertTo);
    try {
      const paymentId = await h.pay(
        buyer,
        order.id,
        pdfBytes(`/Note (${randomUUID()}) `),
        'application/pdf',
        order.total,
        `EM-${randomUUID().slice(0, 8)}`,
      );
      const approved = await h.api(staff, 'POST', `/admin/payments/${paymentId}/approve`, {
        approved_amount_centavos: order.total,
      });
      assert.equal(approved.status, 200, JSON.stringify(approved.json));
      const rec = new Recorder();
      await sendQueuedEmails(h.service, rec, { ...site, limit: 100 });
      const subjects = rec
        .to(buyer.email)
        .map((m) => m.subject)
        .join('|');
      assert.match(subjects, /Receipt received/);
      assert.match(subjects, /Payment approved/);
      const alert = rec.to(alertTo);
      assert.equal(alert.length, 1, 'staff alert goes to staff_alert_email');
      assert.match(alert[0]!.subject, /New receipt/);
    } finally {
      await setSetting('staff_alert_email', prev);
    }
  });

  it('queues one reminder per order, however often the job runs', async () => {
    const buyer = await h.newUser('remind');
    const order = await h.placeOrder(buyer, variantId);
    const hours = (await getSetting('reminder_hours_before')) as number;
    await h.service
      .from('orders')
      .update({ payment_due_at: new Date(Date.now() + (hours - 1) * 3600_000).toISOString() })
      .eq('id', order.id);
    for (let i = 0; i < 3; i++)
      assert.ifError((await h.service.rpc('queue_payment_reminders')).error);
    const mine = (await emailsFor(buyer.email)).filter((r) => r.template === 'payment_reminder');
    assert.equal(mine.length, 1);
  });

  it('honours reminder_hours_before', async () => {
    const buyer = await h.newUser('window');
    const order = await h.placeOrder(buyer, variantId);
    const prev = await getSetting('reminder_hours_before');
    try {
      await h.service
        .from('orders')
        .update({ payment_due_at: new Date(Date.now() + 5 * 3600_000).toISOString() })
        .eq('id', order.id);
      await setSetting('reminder_hours_before', 2);
      await h.service.rpc('queue_payment_reminders');
      const count = async () =>
        (await emailsFor(buyer.email)).filter((r) => r.template === 'payment_reminder').length;
      assert.equal(await count(), 0, 'due in 5h with a 2h window: too early');
      await setSetting('reminder_hours_before', 6);
      await h.service.rpc('queue_payment_reminders');
      assert.equal(await count(), 1, 'inside a 6h window');
    } finally {
      await setSetting('reminder_hours_before', prev);
    }
  });

  it('honours payment_deadline_hours when an order is placed', async () => {
    const prev = await getSetting('payment_deadline_hours');
    try {
      await setSetting('payment_deadline_hours', 3);
      const buyer = await h.newUser('deadline');
      const order = await h.placeOrder(buyer, variantId);
      const { data } = await h.service
        .from('orders')
        .select('payment_due_at')
        .eq('id', order.id)
        .single();
      const hoursLeft = (Date.parse(data!.payment_due_at) - Date.now()) / 3600_000;
      assert.ok(hoursLeft > 2.9 && hoursLeft <= 3, `due in ${hoursLeft}h`);
    } finally {
      await setSetting('payment_deadline_hours', prev);
    }
  });

  it('auto-cancels an overdue unpaid order, releases its stock and emails the customer', async () => {
    const buyer = await h.newUser('overdue');
    const before = await stockReserved();
    const order = await h.placeOrder(buyer, variantId);
    assert.equal(await stockReserved(), before + 1, 'the order holds one unit');
    await h.service
      .from('orders')
      .update({ payment_due_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('id', order.id);
    assert.ifError((await h.service.rpc('expire_unpaid_orders')).error);

    const { data } = await h.service
      .from('orders')
      .select('status, cancelled_unpaid')
      .eq('id', order.id)
      .single();
    assert.equal(data!.status, 'cancelled');
    assert.equal(data!.cancelled_unpaid, true);
    assert.equal(await stockReserved(), before, 'stock is released');

    const rec = new Recorder();
    await sendQueuedEmails(h.service, rec, { ...site, limit: 100 });
    assert.ok(rec.to(buyer.email).some((m) => /cancelled/i.test(m.subject)));
  });

  it('does not auto-cancel an overdue order that has a receipt waiting', async () => {
    const buyer = await h.newUser('waiting');
    const order = await h.placeOrder(buyer, variantId);
    await h.pay(
      buyer,
      order.id,
      pdfBytes(`/Note (${randomUUID()}) `),
      'application/pdf',
      order.total,
      `WT-${randomUUID().slice(0, 8)}`,
    );
    await h.service
      .from('orders')
      .update({ payment_due_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('id', order.id);
    await h.service.rpc('expire_unpaid_orders');
    const { data } = await h.service.from('orders').select('status').eq('id', order.id).single();
    assert.equal(data!.status, 'under_review');
  });
});

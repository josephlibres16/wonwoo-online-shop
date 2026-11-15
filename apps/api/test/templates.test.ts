import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TEMPLATE_NAMES,
  esc,
  renderEmail,
  type EmailData,
  type TemplateName,
} from '../src/lib/email/templates.js';

const EVIL = '<script>alert("x")</script>';

const data: EmailData = {
  customerName: EVIL,
  order: {
    order_number: 'WW-000123',
    total_centavos: 129950,
    paid_centavos: 50000,
    payment_due_at: '2026-11-20T10:00:00Z',
    courier_name: `J&T ${EVIL}`,
    tracking_number: 'TRK-1',
    cancel_reason: null,
  },
  items: [
    { product_name: `Album ${EVIL}`, variant_name: 'Ver. A', qty: 2, unit_price_centavos: 50000 },
  ],
  banks: [
    {
      bank_name: 'BDO',
      account_name: 'Wonwoo Shop',
      account_number: '0011 2233',
      instructions: EVIL,
    },
  ],
  payment: { declared_amount_centavos: 129950, reference_number: EVIL, bank_name: 'BDO' },
  siteUrl: 'https://shop.example.com/',
};

const payload = {
  order_id: 'x',
  reason: EVIL,
  approved_centavos: 50000,
  balance_centavos: 79950,
  amount_centavos: 25000,
  method: 'GCash',
  reference_number: 'RF-1',
  is_late: true,
};

describe('email templates', () => {
  for (const name of TEMPLATE_NAMES) {
    it(`${name} renders html and text and escapes user values`, () => {
      const mail = renderEmail(name, payload, data);
      assert.ok(mail.subject.length > 0);
      assert.ok(mail.html.startsWith('<!doctype html>'));
      assert.ok(mail.text.length > 0);
      assert.ok(!mail.html.includes('<script>'), 'raw script tag in html');
      assert.ok(!mail.subject.includes('undefined') && !mail.html.includes('undefined'));
    });
  }

  it('order_placed lists bank accounts, the total and the deadline', () => {
    const mail = renderEmail('order_placed', { order_id: 'x' }, data);
    assert.match(mail.html, /BDO/);
    assert.match(mail.html, /0011 2233/);
    assert.match(mail.html, /₱1,299\.50/);
    assert.match(mail.text, /Pay before: .*Nov 20, 2026/);
    assert.match(mail.html, /shop\.example\.com\/account\/orders\/WW-000123/);
    assert.ok(!mail.html.includes('com//account'));
  });

  it('payment_rejected shows the reason, escaped', () => {
    const mail = renderEmail('payment_rejected', payload, data);
    assert.ok(mail.html.includes(esc(EVIL)));
    assert.ok(mail.text.includes(EVIL));
  });

  it('order_shipped shows courier and tracking number', () => {
    const mail = renderEmail('order_shipped', payload, data);
    assert.match(mail.html, /TRK-1/);
    assert.ok(mail.html.includes('J&amp;T'));
  });

  it('amounts come from centavos', () => {
    assert.match(renderEmail('payment_approved', payload, data).text, /₱500/);
    assert.match(renderEmail('payment_balance_due', payload, data).text, /Balance: ₱799\.50/);
    assert.match(renderEmail('refund_recorded', payload, data).text, /Amount: ₱250/);
    assert.match(renderEmail('payment_reminder', {}, data).text, /Balance: ₱799\.50/);
  });

  it('staff_new_receipt goes to the admin queue and flags late uploads', () => {
    const mail = renderEmail('staff_new_receipt', payload, data);
    assert.match(mail.html, /shop\.example\.com\/admin\/payments/);
    assert.match(mail.text, /Late upload/);
  });

  it('bank_account_changed shows the old and new last digits and escapes names', () => {
    const mail = renderEmail(
      'bank_account_changed',
      {
        action: 'changed',
        bank_name: 'GCash <b>',
        account_name: 'Shop',
        account_ending: '4321',
        previous_ending: '9012',
        changed_fields: ['account number'],
        is_active: true,
        changed_by: 'Owner',
        changed_at: '2026-11-15T03:00:00Z',
      },
      data,
    );
    assert.match(mail.subject, /payment account was changed/);
    assert.match(mail.text, /Account number: ending in 4321/);
    assert.match(mail.text, /Was: ending in 9012/);
    assert.match(mail.html, /GCash &lt;b&gt;/);
    assert.match(mail.html, /shop\.example\.com\/admin\/settings/);
  });

  it('every queued template name has a template', () => {
    const queued: TemplateName[] = [
      'order_placed',
      'payment_received',
      'staff_new_receipt',
      'payment_approved',
      'payment_balance_due',
      'payment_rejected',
      'payment_reminder',
      'order_cancelled',
      'order_arrived',
      'order_packed',
      'order_shipped',
      'order_delivered',
      'refund_recorded',
      'bank_account_changed',
    ];
    assert.deepEqual([...TEMPLATE_NAMES].sort(), queued.sort());
  });
});

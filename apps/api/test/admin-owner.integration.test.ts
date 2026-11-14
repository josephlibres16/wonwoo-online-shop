import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Harness, SUPABASE_URL, stackIsUp, type Json, type TestUser } from './harness.js';
import { pngBytes } from './images.js';

// Owner-only settings, content and staff accounts (phase 9) against the local Supabase stack.
// Skipped when it is not running. Settings and pages are put back as they were when the tests end.

const up = await stackIsUp();
if (!up)
  console.warn('admin owner integration tests skipped: local Supabase or apps/api/.env missing');

describe('admin owner settings (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  const h = new Harness('adminown', run);
  let staff: TestUser;
  let owner: TestUser;
  let otherOwner: TestUser;
  let originalSettings: Json;
  let originalPages: Json[];

  const audit = async (entity: string, entityId: string) => {
    const { data, error } = await h.service
      .from('audit_log')
      .select('actor_id, actor_role, action, before, after')
      .eq('entity', entity)
      .eq('entity_id', entityId);
    if (error) throw error;
    return data as Json[];
  };

  before(async () => {
    await h.start();
    staff = await h.newUser('staff', 'staff');
    owner = await h.newUser('owner', 'owner');
    otherOwner = await h.newUser('owner2', 'owner');
    originalSettings = (await h.api(owner, 'GET', '/admin/settings')).json!;
    originalPages = (await h.api(owner, 'GET', '/admin/pages')).json!.pages;
  });
  after(async () => {
    await h.api(owner, 'PUT', '/admin/settings', originalSettings);
    for (const p of originalPages)
      await h.api(owner, 'PUT', `/admin/pages/${p.slug}`, { title: p.title, body_md: p.bodyMd });
    await h.stop();
  });

  it('refuses customers and anonymous callers, and staff too, on every owner route', async () => {
    const customer = await h.newUser('nosy');
    const id = randomUUID();
    const routes: [string, string, unknown?][] = [
      ['GET', '/admin/settings'],
      ['PUT', '/admin/settings', { announcement: 'x' }],
      ['GET', '/admin/bank-accounts'],
      [
        'POST',
        '/admin/bank-accounts',
        { kind: 'bank', bank_name: 'x', account_name: 'x', account_number: '1' },
      ],
      ['PATCH', `/admin/bank-accounts/${id}`, { bank_name: 'x' }],
      ['GET', '/admin/couriers'],
      ['POST', '/admin/couriers', { name: 'x', fee_centavos: 100 }],
      ['PATCH', `/admin/couriers/${id}`, { fee_centavos: 100 }],
      ['GET', '/admin/banners'],
      ['POST', '/admin/banners/image-uploads', { content_type: 'image/png', size_bytes: 10 }],
      ['POST', '/admin/banners', { image_upload_id: id }],
      ['PATCH', `/admin/banners/${id}`, { alt: 'x' }],
      ['GET', '/admin/pages'],
      ['PUT', '/admin/pages/faqs', { title: 'x', body_md: 'x' }],
      ['GET', '/admin/staff'],
      ['POST', '/admin/staff', { email: 'a@b.co' }],
      ['PATCH', `/admin/staff/${id}`, { role: 'staff' }],
      ['POST', `/admin/staff/${id}/block`, { blocked: true }],
    ];
    for (const [method, path, body] of routes) {
      const asCustomer = await h.api(customer, method, path, body);
      assert.equal(asCustomer.status, 403, `${method} ${path} as a customer`);
      assert.equal((await h.api(null, method, path, body)).status, 401, `${method} ${path} anon`);
      const asStaff = await h.api(staff, method, path, body);
      assert.equal(asStaff.status, 403, `${method} ${path} as staff`);
      assert.equal(asStaff.json!.error.code, 'forbidden');
    }
  });

  it('settings: typed values, public ones reach the site, private ones never do', async () => {
    const got = (await h.api(owner, 'GET', '/admin/settings')).json!;
    assert.equal(typeof got.payment_deadline_hours, 'number');
    assert.equal(typeof got.store_closed, 'boolean');

    for (const body of [
      {},
      { payment_deadline_hours: 0 },
      { payment_deadline_hours: 2.5 },
      { packaging_fee_centavos: -1 },
      { store_closed: 'yes' },
      { messenger_url: 'http://insecure.example' },
      { messenger_url: 'javascript:alert(1)' },
      { staff_alert_email: 'not-an-email' },
      { unknown_key: 1 },
    ]) {
      const res = await h.api(owner, 'PUT', '/admin/settings', body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }

    const announcement = `Batch ${run} closes Friday!`;
    const saved = await h.api(owner, 'PUT', '/admin/settings', {
      announcement,
      contact_email: 'Hello@Wonwoo.Test',
      messenger_url: 'https://m.me/wonwoo.shop',
      facebook_url: 'https://facebook.com/wonwoo',
      packaging_fee_centavos: 3500,
      payment_deadline_hours: 48,
      staff_alert_email: 'alerts@wonwoo.test',
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json!.contact_email, 'hello@wonwoo.test');
    assert.equal(saved.json!.packaging_fee_centavos, 3500);
    assert.equal(saved.json!.late_upload_days, got.late_upload_days, 'unsent keys are untouched');

    const site = await h.api(null, 'GET', '/site');
    assert.equal(site.status, 200, JSON.stringify(site.json));
    assert.equal(site.json!.announcement, announcement);
    assert.equal(site.json!.contactEmail, 'hello@wonwoo.test');
    assert.equal(site.json!.messengerUrl, 'https://m.me/wonwoo.shop');
    assert.equal(site.json!.storeClosed, false);
    assert.ok(
      !JSON.stringify(site.json).includes('alerts@wonwoo.test'),
      'the staff alert email is private',
    );
    assert.deepEqual(Object.keys(site.json!).sort(), [
      'announcement',
      'contactEmail',
      'facebookUrl',
      'instagramUrl',
      'messengerUrl',
      'storeClosed',
      'xUrl',
    ]);

    // The private keys stay private in the table, and a public one stays public.
    const { data: flags } = await h.service
      .from('settings')
      .select('key, is_public')
      .in('key', ['staff_alert_email', 'announcement', 'reminder_hours_before']);
    const byKey = Object.fromEntries((flags ?? []).map((f) => [f.key, f.is_public]));
    assert.equal(byKey.staff_alert_email, false);
    assert.equal(byKey.announcement, true);

    // A new packaging fee reaches the next checkout preview.
    const rows = await audit('settings', 'announcement');
    assert.ok(rows.some((r) => r.actor_id === owner.id && r.after?.value === announcement));
    assert.ok(
      (await audit('settings', 'packaging_fee_centavos')).some(
        (r) => r.actor_id === owner.id && r.after?.value === 3500,
      ),
    );

    // Store closed shows on the site.
    await h.api(owner, 'PUT', '/admin/settings', { store_closed: true });
    assert.equal((await h.api(null, 'GET', '/site')).json!.storeClosed, true);
    await h.api(owner, 'PUT', '/admin/settings', { store_closed: false });
  });

  it('bank accounts and couriers: owner edits show to customers; centavos stay integers', async () => {
    const customer = await h.newUser('payer');
    const bank = await h.api(owner, 'POST', '/admin/bank-accounts', {
      kind: 'ewallet',
      bank_name: `Maya ${run}`,
      account_name: 'Wonwoo Shop',
      account_number: '0917 111 2222',
      instructions: 'Send the exact amount',
      sort: 99,
    });
    assert.equal(bank.status, 201, JSON.stringify(bank.json));
    assert.equal(bank.json!.isActive, true);
    const listed = (await h.api(customer, 'GET', '/bank-accounts')).json!.bankAccounts as Json[];
    assert.ok(
      listed.some((b) => b.id === bank.json!.id),
      'customers see an active account',
    );

    const edited = await h.api(owner, 'PATCH', `/admin/bank-accounts/${bank.json!.id}`, {
      account_number: '0917 999 8888',
      is_active: false,
    });
    assert.equal(edited.json!.accountNumber, '0917 999 8888');
    assert.equal(edited.json!.bankName, `Maya ${run}`, 'unsent fields are kept');
    const after = (await h.api(customer, 'GET', '/bank-accounts')).json!.bankAccounts as Json[];
    assert.ok(!after.some((b) => b.id === bank.json!.id), 'an inactive account is hidden');
    assert.ok(
      ((await h.api(owner, 'GET', '/admin/bank-accounts')).json!.bankAccounts as Json[]).some(
        (b) => b.id === bank.json!.id,
      ),
    );
    assert.equal(
      (
        await h.api(owner, 'POST', '/admin/bank-accounts', {
          kind: 'cash',
          bank_name: 'x',
          account_name: 'x',
          account_number: '1',
        })
      ).status,
      400,
    );
    assert.equal(
      (await h.api(owner, 'PATCH', `/admin/bank-accounts/${randomUUID()}`, { bank_name: 'x' }))
        .status,
      404,
    );
    const bankAudit = await audit('bank_accounts', bank.json!.id);
    assert.ok(
      bankAudit.length >= 2 &&
        bankAudit.every((r) => r.actor_id === owner.id && r.actor_role === 'owner'),
    );

    const courier = await h.api(owner, 'POST', '/admin/couriers', {
      name: `Courier ${run}`,
      fee_centavos: 15050,
    });
    assert.equal(courier.status, 201, JSON.stringify(courier.json));
    assert.equal(courier.json!.feeCentavos, 15050);
    assert.ok(
      ((await h.api(null, 'GET', '/couriers')).json!.couriers as Json[]).some(
        (c) => c.id === courier.json!.id,
      ),
    );
    assert.equal(
      (await h.api(owner, 'POST', '/admin/couriers', { name: 'Bad', fee_centavos: 100.5 })).status,
      400,
    );
    const cheaper = await h.api(owner, 'PATCH', `/admin/couriers/${courier.json!.id}`, {
      fee_centavos: 9900,
      is_active: false,
    });
    assert.equal(cheaper.json!.feeCentavos, 9900);
    assert.ok(
      !((await h.api(null, 'GET', '/couriers')).json!.couriers as Json[]).some(
        (c) => c.id === courier.json!.id,
      ),
    );
    assert.ok((await audit('couriers', courier.json!.id)).every((r) => r.actor_id === owner.id));
  });

  it('banners: a picture is uploaded, resized and shown; it can be replaced and switched off', async () => {
    const step1 = await h.api(owner, 'POST', '/admin/banners/image-uploads', {
      content_type: 'image/png',
      size_bytes: 5000,
    });
    assert.equal(step1.status, 201);
    const put = await fetch(`${SUPABASE_URL}${step1.json!.signedPath}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes(1200, 400, 'other'),
    });
    assert.ok(put.ok);
    const banner = await h.api(owner, 'POST', '/admin/banners', {
      image_upload_id: step1.json!.uploadId,
      link_url: '/catalog?type=preorder',
      alt: `Banner ${run}`,
      sort: 50,
    });
    assert.equal(banner.status, 201, JSON.stringify(banner.json));
    assert.match(banner.json!.imageUrl, /banners\/.+-800\.jpg$/);
    assert.equal((await fetch(banner.json!.imageUrl)).status, 200);

    const bad = await h.api(owner, 'PATCH', `/admin/banners/${banner.json!.id}`, {
      link_url: 'javascript:alert(1)',
    });
    assert.equal(bad.status, 400);
    const off = await h.api(owner, 'PATCH', `/admin/banners/${banner.json!.id}`, {
      is_active: false,
      alt: 'Off',
    });
    assert.equal(off.json!.isActive, false);
    assert.equal(off.json!.alt, 'Off');
    assert.equal(
      (await h.api(owner, 'POST', '/admin/banners', { image_upload_id: randomUUID() })).json!.error
        .code,
      'upload_not_found',
    );
    assert.ok((await audit('banners', banner.json!.id)).every((r) => r.actor_id === owner.id));
  });

  it('info pages: the owner edits the six pages and the site shows them', async () => {
    const body = `# How to pay ${run}\n\nSend the **exact** amount.`;
    const saved = await h.api(owner, 'PUT', '/admin/pages/how-to-pay', {
      title: 'How to pay',
      body_md: body,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const pub = await h.api(null, 'GET', '/pages/how-to-pay');
    assert.equal(pub.status, 200);
    assert.equal(pub.json!.bodyMd, body);
    assert.equal(pub.json!.title, 'How to pay');
    assert.equal((await h.api(null, 'GET', '/pages/not-a-page')).status, 404);
    assert.equal(
      (await h.api(owner, 'PUT', '/admin/pages/not-a-page', { title: 'x', body_md: 'x' })).status,
      404,
    );
    assert.equal(
      (await h.api(owner, 'PUT', '/admin/pages/faqs', { title: '', body_md: 'x' })).status,
      400,
    );
    const all = (await h.api(owner, 'GET', '/admin/pages')).json!.pages as Json[];
    assert.deepEqual(
      all.map((p) => p.slug),
      ['how-to-pay', 'shipping', 'faqs', 'terms', 'privacy', 'contact'],
    );
    const rows = await audit('pages', 'how-to-pay');
    assert.ok(rows.some((r) => r.actor_id === owner.id));
  });

  it('staff accounts: promote by email, demote, block; never yourself or another owner', async () => {
    const hire = await h.newUser('hire');
    const unknown = await h.api(owner, 'POST', '/admin/staff', {
      email: `nobody-${run}@wonwoo.test`,
    });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json!.error.code, 'account_not_found');
    assert.equal(
      (await h.api(owner, 'POST', '/admin/staff', { email: 'not an email' })).status,
      400,
    );

    const added = await h.api(owner, 'POST', '/admin/staff', { email: hire.email.toUpperCase() });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.equal(added.json!.role, 'staff');
    assert.ok(
      ((await h.api(owner, 'GET', '/admin/staff')).json!.staff as Json[]).some(
        (s) => s.id === hire.id,
      ),
    );
    // The new staff member gets in at once, with the same token.
    assert.equal((await h.api(hire, 'GET', '/admin/orders')).status, 200);

    const rows = await audit('profiles', hire.id);
    assert.ok(rows.some((r) => r.action === 'staff.role' && r.actor_id === owner.id));

    const blocked = await h.api(owner, 'POST', `/admin/staff/${hire.id}/block`, { blocked: true });
    assert.equal(blocked.json!.isBlocked, true);
    assert.equal(
      (await h.api(hire, 'GET', '/admin/orders')).status,
      403,
      'a blocked staff member is out',
    );
    assert.ok((await audit('profiles', hire.id)).some((r) => r.action === 'staff.block'));
    await h.api(owner, 'POST', `/admin/staff/${hire.id}/block`, { blocked: false });

    const demoted = await h.api(owner, 'PATCH', `/admin/staff/${hire.id}`, { role: 'customer' });
    assert.equal(demoted.json!.role, 'customer');
    assert.equal((await h.api(hire, 'GET', '/admin/orders')).status, 403);

    // Guards: not yourself, not another owner, never make an owner here.
    for (const [target, body] of [
      [owner.id, { role: 'customer' }],
      [otherOwner.id, { role: 'customer' }],
    ] as const) {
      const res = await h.api(owner, 'PATCH', `/admin/staff/${target}`, body);
      assert.equal(res.status, 403, JSON.stringify(res.json));
    }
    assert.equal(
      (await h.api(owner, 'POST', `/admin/staff/${owner.id}/block`, { blocked: true })).status,
      403,
    );
    assert.equal(
      (await h.api(owner, 'POST', `/admin/staff/${otherOwner.id}/block`, { blocked: true })).status,
      403,
    );
    assert.equal(
      (await h.api(owner, 'PATCH', `/admin/staff/${hire.id}`, { role: 'owner' })).status,
      400,
    );
    assert.equal(
      (await h.api(owner, 'POST', '/admin/staff', { email: otherOwner.email })).status,
      403,
    );
    assert.equal(
      (await h.api(owner, 'PATCH', `/admin/staff/${randomUUID()}`, { role: 'staff' })).status,
      404,
    );
  });
});

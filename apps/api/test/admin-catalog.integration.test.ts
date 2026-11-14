import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Harness, SUPABASE_URL, stackIsUp, type Json, type TestUser } from './harness.js';
import { jpegBytes, pdfBytes, pngBytes } from './images.js';

// Admin products, batches, artists and categories (phase 9) against the local Supabase stack.
// Skipped when it is not running.

const up = await stackIsUp();
if (!up)
  console.warn('admin catalog integration tests skipped: local Supabase or apps/api/.env missing');

describe('admin catalog (integration)', { skip: !up }, () => {
  const run = randomUUID().slice(0, 8);
  const h = new Harness('admincat', run);
  let staff: TestUser;
  let owner: TestUser;

  const audit = async (entity: string, entityId: string) => {
    const { data, error } = await h.service
      .from('audit_log')
      .select('actor_id, actor_role, action')
      .eq('entity', entity)
      .eq('entity_id', entityId);
    if (error) throw error;
    return data as Json[];
  };

  async function newProduct(name: string, extra: Json = {}) {
    const res = await h.api(staff, 'POST', '/admin/products', {
      name: `${name} ${run}`,
      type: 'onhand',
      status: 'published',
      tags: ['test'],
      ...extra,
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    return res.json!;
  }

  async function newVariant(productId: string, sku: string, stock: number | null, price = 129900) {
    const res = await h.api(staff, 'POST', `/admin/products/${productId}/variants`, {
      name: `Ver ${sku}`,
      sku: `${sku}-${run}`,
      price_centavos: price,
      stock_total: stock,
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    return res.json!.variants.find((v: Json) => v.sku === `${sku}-${run}`.toUpperCase()) as Json;
  }

  before(async () => {
    await h.start();
    staff = await h.newUser('staff', 'staff');
    owner = await h.newUser('owner', 'owner');
  });
  after(async () => {
    await h.stop();
  });

  it('refuses customers (403) and anonymous callers (401) on every catalog route', async () => {
    const customer = await h.newUser('nosy');
    const id = randomUUID();
    const routes: [string, string, unknown?][] = [
      ['GET', '/admin/product-options'],
      ['GET', '/admin/products'],
      ['POST', '/admin/products', { name: 'x' }],
      ['GET', `/admin/products/${id}`],
      ['PATCH', `/admin/products/${id}`, { name: 'xx' }],
      ['POST', `/admin/products/${id}/variants`, { name: 'x', sku: 'ABC', price_centavos: 1 }],
      ['PATCH', `/admin/variants/${id}`, { name: 'x' }],
      ['PUT', `/admin/variants/${id}/stock`, { stock_total: 1 }],
      ['PUT', `/admin/products/${id}/pob`, { description: 'POB', total_slots: 1 }],
      [
        'POST',
        `/admin/products/${id}/image-uploads`,
        { content_type: 'image/png', size_bytes: 10 },
      ],
      ['POST', `/admin/products/${id}/images`, { upload_id: id }],
      ['DELETE', `/admin/images/${id}`],
      ['GET', '/admin/batches'],
      ['POST', '/admin/batches', { name: 'Batch', cutoff_at: new Date().toISOString() }],
      ['PATCH', `/admin/batches/${id}`, { name: 'Batch' }],
      ['POST', `/admin/batches/${id}/arrived`, {}],
      ['GET', '/admin/artists'],
      ['POST', '/admin/artists', { name: 'A' }],
      ['PATCH', `/admin/artists/${id}`, { name: 'A' }],
      ['POST', `/admin/artists/${id}/image-uploads`, { content_type: 'image/png', size_bytes: 10 }],
      ['GET', '/admin/categories'],
      ['POST', '/admin/categories', { name: 'C' }],
      ['PATCH', `/admin/categories/${id}`, { name: 'C' }],
    ];
    for (const [method, path, body] of routes) {
      const asCustomer = await h.api(customer, method, path, body);
      assert.equal(asCustomer.status, 403, `${method} ${path} as a customer`);
      assert.equal((await h.api(null, method, path, body)).status, 401, `${method} ${path} anon`);
    }
  });

  it('creates a product with versions in centavos, publishes it, and audits each edit', async () => {
    const product = await newProduct('Lightstick');
    assert.equal(product.status, 'published');
    assert.deepEqual(product.tags, ['test']);
    assert.match(product.slug, /^lightstick-/);

    const v1 = await newVariant(product.id, 'LS-A', 10, 129900);
    const v2 = await newVariant(product.id, 'LS-B', 3, 99950);
    assert.equal(v1.priceCentavos, 129900);
    assert.equal(v2.priceCentavos, 99950);
    assert.equal(v1.stockTotal, 10);
    assert.equal(v1.availability, 'in_stock');

    // The public catalog shows it right away, with the same prices.
    const pub = await h.api(null, 'GET', `/products/${product.slug}`);
    assert.equal(pub.status, 200, JSON.stringify(pub.json));
    assert.deepEqual(
      pub
        .json!.variants.map((v: Json) => v.priceCentavos as number)
        .sort((a: number, b: number) => a - b),
      [99950, 129900],
    );

    // PATCH changes only what is sent.
    const patched = await h.api(staff, 'PATCH', `/admin/products/${product.id}`, {
      name: `Lightstick v2 ${run}`,
      per_customer_limit: 2,
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.json));
    assert.equal(patched.json!.perCustomerLimit, 2);
    assert.deepEqual(patched.json!.tags, ['test'], 'tags were not sent, so not reset');
    assert.equal(patched.json!.status, 'published');

    const renamed = await h.api(staff, 'PATCH', `/admin/variants/${v1.id}`, {
      price_centavos: 119900,
    });
    assert.equal(renamed.json!.variants.find((v: Json) => v.id === v1.id).priceCentavos, 119900);

    // A second version with the same SKU is refused.
    const dup = await h.api(staff, 'POST', `/admin/products/${product.id}/variants`, {
      name: 'Clash',
      sku: `LS-A-${run}`,
      price_centavos: 100,
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.json!.error.code, 'sku_taken');

    // Archive = hidden: gone from the shop, still in the admin, never deleted.
    const hidden = await h.api(staff, 'PATCH', `/admin/products/${product.id}`, {
      status: 'hidden',
    });
    assert.equal(hidden.json!.status, 'hidden');
    assert.equal((await h.api(null, 'GET', `/products/${product.slug}`)).status, 404);
    assert.equal((await h.api(staff, 'GET', `/admin/products/${product.id}`)).status, 200);
    const listed = await h.api(staff, 'GET', `/admin/products?status=hidden&q=lightstick`);
    assert.ok(listed.json!.rows.some((r: Json) => r.id === product.id));
    assert.equal(listed.json!.rows.find((r: Json) => r.id === product.id).fromPriceCentavos, 99950);

    const productRows = await audit('products', product.id);
    assert.ok(productRows.length >= 3, 'insert, patch and archive');
    assert.ok(productRows.every((r) => r.actor_id === staff.id && r.actor_role === 'staff'));
    assert.ok((await audit('product_variants', v1.id)).every((r) => r.actor_id === staff.id));
    assert.ok((await audit('product_variants', v1.id)).length >= 2);
  });

  it('validates product input, and a pre-order needs a batch', async () => {
    for (const body of [
      { name: 'x', type: 'onhand', status: 'draft' },
      { name: 'Valid name', type: 'preorder', status: 'draft' },
      { name: 'Valid name', type: 'sometimes', status: 'draft' },
      { name: 'Valid name', type: 'onhand', status: 'draft', artist_id: 'nope' },
    ]) {
      const res = await h.api(staff, 'POST', '/admin/products', body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    const missing = await h.api(staff, 'POST', '/admin/products', {
      name: 'Valid name',
      type: 'onhand',
      status: 'draft',
      artist_id: randomUUID(),
    });
    assert.equal(missing.status, 400);
    assert.equal(missing.json!.error.code, 'invalid_reference');

    const bad = await h.api(staff, 'POST', '/admin/products/' + randomUUID() + '/variants', {
      name: 'v',
      sku: 'a',
      price_centavos: 12.5,
    });
    assert.equal(bad.status, 400, 'a price must be whole centavos');

    // Two products with one name get different links.
    const a = await newProduct('Same name', { status: 'draft' });
    const b = await newProduct('Same name', { status: 'draft' });
    assert.notEqual(a.slug, b.slug);
  });

  it('refuses a stock total below what orders hold, and keeps stock through set_stock only', async () => {
    const product = await newProduct('Photocard set');
    const variant = await newVariant(product.id, 'PC-1', 5);
    const customer = await h.newUser('stock');
    await h.placeOrder(customer, variant.id);

    const detail = (await h.api(staff, 'GET', `/admin/products/${product.id}`)).json!;
    assert.equal(detail.variants[0].stockReserved, 1);
    assert.equal(detail.hasOrders, true);

    const below = await h.api(staff, 'PUT', `/admin/variants/${variant.id}/stock`, {
      stock_total: 0,
    });
    assert.equal(below.status, 409, JSON.stringify(below.json));
    assert.equal(below.json!.error.code, 'stock_below_reserved');
    assert.equal(below.json!.error.details.stock_reserved, 1);

    const negative = await h.api(staff, 'PUT', `/admin/variants/${variant.id}/stock`, {
      stock_total: -1,
    });
    assert.equal(negative.status, 400);

    const same = await h.api(staff, 'PUT', `/admin/variants/${variant.id}/stock`, {
      stock_total: 1,
      low_stock_threshold: 0,
    });
    assert.equal(same.status, 200, JSON.stringify(same.json));
    assert.equal(same.json!.variants[0].availability, 'sold_out');
    const uncapped = await h.api(staff, 'PUT', `/admin/variants/${variant.id}/stock`, {
      stock_total: null,
    });
    assert.equal(uncapped.json!.variants[0].stockTotal, null);
    assert.equal(uncapped.json!.variants[0].availability, 'in_stock');

    // A direct write of the stock columns is impossible from the browser roles (no policy).
    const rows = await audit('variant_stock', variant.id);
    assert.ok(rows.length >= 2);
    assert.ok(rows.every((r) => r.actor_id === staff.id));

    // The product type is locked once orders exist.
    const locked = await h.api(staff, 'PATCH', `/admin/products/${product.id}`, {
      type: 'preorder',
      batch_id: randomUUID(),
    });
    assert.equal(locked.status, 409);
    assert.equal(locked.json!.error.code, 'type_locked');
  });

  it('batches: create, edit, close, and mark a whole batch arrived (with POB slot checks)', async () => {
    const cutoff = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const created = await h.api(staff, 'POST', '/admin/batches', {
      name: `Batch ${run}`,
      cutoff_at: cutoff,
      eta_text: 'Mid December',
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const batch = created.json!;
    assert.equal(batch.status, 'open');
    assert.equal(batch.etaText, 'Mid December');
    assert.equal(
      (await h.api(staff, 'POST', '/admin/batches', { name: 'x', cutoff_at: 'tomorrow' })).status,
      400,
    );
    assert.equal(
      (await h.api(staff, 'PATCH', `/admin/batches/${batch.id}`, { status: 'arrived' })).status,
      400,
      '"arrived" is set only by mark-arrived',
    );

    const product = await newProduct('Pre-order album', { type: 'preorder', batch_id: batch.id });
    const variant = await newVariant(product.id, 'PRE-1', null);
    assert.equal(variant.stockTotal, null);

    // POB: two slots; one gets claimed by an order; the total cannot drop below that.
    const pob = await h.api(staff, 'PUT', `/admin/products/${product.id}/pob`, {
      description: 'Signed photocard',
      total_slots: 2,
    });
    assert.equal(pob.status, 200, JSON.stringify(pob.json));
    assert.equal(pob.json!.pob.totalSlots, 2);
    const customer = await h.newUser('batch');
    const order = await h.placeOrder(customer, variant.id);
    assert.equal(
      (await h.api(staff, 'GET', `/admin/products/${product.id}`)).json!.pob.claimedSlots,
      1,
    );
    const lower = await h.api(staff, 'PUT', `/admin/products/${product.id}/pob`, {
      description: 'Signed photocard',
      total_slots: 0,
    });
    assert.equal(lower.status, 409);
    assert.equal(lower.json!.error.code, 'slots_below_claimed');
    const keep = await h.api(staff, 'PUT', `/admin/products/${product.id}/pob`, {
      description: 'Signed photocard',
      total_slots: 1,
    });
    assert.equal(keep.status, 200);
    assert.ok(
      (
        await audit(
          'pob_offers',
          keep.json!.pob
            ? (
                await h.service
                  .from('pob_offers')
                  .select('id')
                  .eq('product_id', product.id)
                  .single()
              ).data!.id
            : '',
        )
      ).length >= 2,
    );

    // Pay and approve so the order is processing.
    const paymentId = await h.pay(
      customer,
      order.id,
      pdfBytes(`/Note (${randomUUID()}) `),
      'application/pdf',
      order.total,
      `BATCH-${run}`,
    );
    await h.api(staff, 'POST', `/admin/payments/${paymentId}/approve`, {
      approved_amount_centavos: order.total,
    });

    const listed = (await h.api(staff, 'GET', '/admin/batches')).json!.batches.find(
      (b: Json) => b.id === batch.id,
    );
    assert.equal(listed.productCount, 1);
    assert.equal(listed.processingOrders, 1);

    // Still open before its cut-off: cannot be marked arrived.
    const early = await h.api(staff, 'POST', `/admin/batches/${batch.id}/arrived`, {});
    assert.equal(early.status, 409);
    assert.equal(early.json!.error.code, 'batch_still_open');

    const closed = await h.api(staff, 'PATCH', `/admin/batches/${batch.id}`, {
      status: 'closed',
      eta_text: null,
    });
    assert.equal(closed.json!.status, 'closed');
    assert.equal(closed.json!.etaText, null);
    assert.equal((await h.api(customer, 'GET', `/products/${product.slug}`)).json!.state, 'closed');

    const arrived = await h.api(staff, 'POST', `/admin/batches/${batch.id}/arrived`, {});
    assert.equal(arrived.status, 200, JSON.stringify(arrived.json));
    assert.equal(arrived.json!.ordersMoved, 1);
    const detail = (await h.api(staff, 'GET', `/admin/orders/${order.id}`)).json!;
    assert.equal(detail.order.status, 'arrived_ph');
    assert.deepEqual(detail.nextStatuses, ['packed']);
    const noBack = await h.api(staff, 'PATCH', `/admin/batches/${batch.id}`, { status: 'open' });
    assert.equal(noBack.status, 409);
    assert.equal(noBack.json!.error.code, 'batch_arrived');

    assert.ok((await audit('preorder_batches', batch.id)).length >= 3);
    assert.equal(
      (await audit('preorder_batches', batch.id)).filter((r) => r.action === 'batch.arrived')
        .length,
      1,
    );
  });

  it('stores a product picture at three widths and refuses anything that is not a picture', async () => {
    const product = await newProduct('Picture test');
    const upload = async (bytes: Buffer, contentType: string) => {
      const step1 = await h.api(staff, 'POST', `/admin/products/${product.id}/image-uploads`, {
        content_type: contentType,
        size_bytes: bytes.length,
      });
      assert.equal(step1.status, 201, JSON.stringify(step1.json));
      const put = await fetch(`${SUPABASE_URL}${step1.json!.signedPath}`, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: bytes,
      });
      assert.ok(put.ok, `upload ${put.status}`);
      return step1.json!.uploadId as string;
    };
    const exists = async (url: string) => (await fetch(url)).status === 200;

    const missing = await h.api(staff, 'POST', `/admin/products/${product.id}/images`, {
      upload_id: randomUUID(),
    });
    assert.equal(missing.status, 400);
    assert.equal(missing.json!.error.code, 'upload_not_found');
    assert.equal(
      (
        await h.api(staff, 'POST', `/admin/products/${product.id}/image-uploads`, {
          content_type: 'application/pdf',
          size_bytes: 10,
        })
      ).status,
      400,
    );

    // A text file renamed to .jpg is refused by its real bytes, and its upload is deleted.
    const fake = await upload(Buffer.from('definitely not a picture'), 'image/jpeg');
    const refused = await h.api(staff, 'POST', `/admin/products/${product.id}/images`, {
      upload_id: fake,
    });
    assert.equal(refused.status, 400);
    assert.equal(refused.json!.error.code, 'invalid_file_type');
    const again = await h.api(staff, 'POST', `/admin/products/${product.id}/images`, {
      upload_id: fake,
    });
    assert.equal(again.json!.error.code, 'upload_not_found', 'a refused upload is gone');

    // A real photo, 2000 px wide, becomes 400 / 800 / 1600 px JPEGs; the original is deleted.
    const good = await upload(jpegBytes(2000, 1000, 'other'), 'image/jpeg');
    const attached = await h.api(staff, 'POST', `/admin/products/${product.id}/images`, {
      upload_id: good,
      alt: 'Front',
    });
    assert.equal(attached.status, 201, JSON.stringify(attached.json));
    const image = attached.json!.images[0];
    assert.equal(image.alt, 'Front');
    assert.match(image.url, /\/storage\/v1\/object\/public\/media\/products\/.+-800\.jpg$/);
    for (const w of [400, 800, 1600])
      assert.ok(await exists(image.url.replace('-800.', `-${w}.`)), `${w}`);
    assert.equal(
      (await h.api(staff, 'POST', `/admin/products/${product.id}/images`, { upload_id: good }))
        .json!.error.code,
      'upload_not_found',
    );

    // A small PNG is accepted too and never enlarged.
    const small = await upload(pngBytes(300, 200, 'other'), 'image/png');
    const second = await h.api(staff, 'POST', `/admin/products/${product.id}/images`, {
      upload_id: small,
    });
    assert.equal(second.json!.images.length, 2);

    // Deleting removes the row and the files, and is audited.
    const removed = await h.api(staff, 'DELETE', `/admin/images/${image.id}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.json!.images.length, 1);
    assert.equal(await exists(image.url), false);
    assert.ok(
      (await audit('product_images', image.id)).some(
        (r) => r.action === 'delete' && r.actor_id === staff.id,
      ),
    );
    assert.equal((await h.api(staff, 'DELETE', `/admin/images/${image.id}`)).status, 404);
  });

  it('artists and categories: create, edit, reorder, deactivate (never delete)', async () => {
    const artist = await h.api(staff, 'POST', '/admin/artists', { name: `Artist ${run}`, sort: 5 });
    assert.equal(artist.status, 201, JSON.stringify(artist.json));
    assert.equal(artist.json!.slug, `artist-${run}`);
    const clash = await h.api(staff, 'POST', '/admin/artists', {
      name: 'Other',
      slug: `artist-${run}`,
    });
    assert.equal(clash.status, 409);
    assert.equal(clash.json!.error.code, 'slug_taken');
    const twin = await h.api(staff, 'POST', '/admin/artists', { name: `Artist ${run}` });
    assert.notEqual(twin.json!.slug, artist.json!.slug);

    const moved = await h.api(staff, 'PATCH', `/admin/artists/${artist.json!.id}`, {
      sort: 1,
      is_active: false,
    });
    assert.equal(moved.json!.sort, 1);
    assert.equal(moved.json!.isActive, false);
    const publicArtists = (await h.api(null, 'GET', '/artists')).json!.artists as Json[];
    assert.ok(
      !publicArtists.some((a) => a.id === artist.json!.id),
      'an inactive artist leaves the shop',
    );
    assert.ok(
      ((await h.api(staff, 'GET', '/admin/artists')).json!.artists as Json[]).some(
        (a) => a.id === artist.json!.id,
      ),
    );

    // Pictures work the same way as product pictures.
    const step1 = await h.api(staff, 'POST', `/admin/artists/${artist.json!.id}/image-uploads`, {
      content_type: 'image/png',
      size_bytes: 1000,
    });
    const bytes = pngBytes(300, 300, 'other');
    await fetch(`${SUPABASE_URL}${step1.json!.signedPath}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: bytes,
    });
    const withImage = await h.api(staff, 'PATCH', `/admin/artists/${artist.json!.id}`, {
      image_upload_id: step1.json!.uploadId,
    });
    assert.equal(withImage.status, 200, JSON.stringify(withImage.json));
    assert.match(withImage.json!.imageUrl, /artists\/.+-800\.jpg$/);
    const noImage = await h.api(staff, 'PATCH', `/admin/artists/${artist.json!.id}`, {
      image_upload_id: null,
    });
    assert.equal(noImage.json!.imageUrl, null);

    assert.equal(
      (await h.api(staff, 'PATCH', `/admin/artists/${artist.json!.id}`, {})).status,
      400,
    );
    assert.equal(
      (await h.api(staff, 'PATCH', `/admin/artists/${randomUUID()}`, { name: 'x' })).status,
      404,
    );

    const category = await h.api(staff, 'POST', '/admin/categories', { name: `Cat ${run}` });
    assert.equal(category.status, 201, JSON.stringify(category.json));
    const off = await h.api(staff, 'PATCH', `/admin/categories/${category.json!.id}`, {
      is_active: false,
    });
    assert.equal(off.json!.isActive, false);
    const cats = (await h.api(null, 'GET', '/categories')).json!.categories as Json[];
    assert.ok(!cats.some((c) => c.id === category.json!.id));

    for (const [entity, id] of [
      ['artists', artist.json!.id],
      ['categories', category.json!.id],
    ] as const) {
      const rows = await audit(entity, id);
      assert.ok(rows.length >= 1);
      assert.ok(rows.every((r) => r.actor_id === staff.id));
    }
    assert.equal(
      ((await h.api(owner, 'GET', '/admin/categories')).json!.categories as Json[]).length > 0,
      true,
    );
  });
});

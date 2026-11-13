-- Local development seed. Runs after the migrations on `supabase db reset`. NEVER run in production.
-- Bank account names and numbers are placeholders; real ones are entered in admin settings.

-- Dev logins (password: password123) ---------------------------------------------------------
-- The profile row is created by the auth trigger (always customer); roles are set afterwards,
-- which is also how the first real owner is bootstrapped (by hand, in SQL).
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
       extensions.crypt('password123', extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', u.full_name),
       now(), now(), '', '', '', ''
  from (values
    ('00000000-0000-4000-8000-000000000001'::uuid, 'owner@wonwoo.test', 'Shop Owner'),
    ('00000000-0000-4000-8000-000000000002'::uuid, 'staff@wonwoo.test', 'Staff Member'),
    ('00000000-0000-4000-8000-000000000003'::uuid, 'customer@wonwoo.test', 'Juan Dela Cruz'),
    -- Holds the demo sales below, so customer@ starts with no orders (per-customer limits count them).
    ('00000000-0000-4000-8000-000000000004'::uuid, 'buyer@wonwoo.test', 'Demo Buyer')
  ) as u (id, email, full_name);

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now(), now()
  from auth.users u
 where u.email like '%@wonwoo.test';

update public.profiles set role = 'owner' where email = 'owner@wonwoo.test';
update public.profiles set role = 'staff' where email = 'staff@wonwoo.test';
update public.profiles set mobile = '09171234567', consent_at = now()
 where email in ('customer@wonwoo.test', 'buyer@wonwoo.test');

insert into public.addresses (
  user_id, recipient_name, mobile, region_code, region_name, province_code, province_name,
  city_code, city_name, barangay_code, barangay_name, street_line, postal_code, is_default
)
-- PSGC 10-digit codes, as in apps/api/src/lib/psgc/psgc.json.
select id, 'Juan Dela Cruz', '09171234567', '1300000000', 'NCR (National Capital Region)', null, null,
       '1380300000', 'City of Makati', '1380300002', 'Bel-Air', '123 Sample St.', '1209', true
  from public.profiles where email = 'customer@wonwoo.test';

-- Catalog --------------------------------------------------------------------------------------
insert into public.artists (name, slug, sort) values
  ('SEVENTEEN', 'seventeen', 1),
  ('ENHYPEN', 'enhypen', 2),
  ('LE SSERAFIM', 'le-sserafim', 3);

-- The category bar's "Pre-orders" and "On-hand" links filter by product type, not by category.
insert into public.categories (name, slug, sort) values
  ('Albums', 'albums', 1),
  ('Lightsticks', 'lightsticks', 2),
  ('Photocards & POB', 'photocards-pob', 3),
  ('Season''s Greetings', 'seasons-greetings', 4);

insert into public.preorder_batches (name, cutoff_at, eta_text, status) values
  ('November 2026 — Batch 1', now() + interval '14 days', 'Late January 2027', 'open');

insert into public.products (
  artist_id, category_id, name, slug, description, inclusions, type, batch_id,
  per_customer_limit, status, opens_at, tags, is_limited, counts_toward_charts, release_date
)
select a.id, c.id, x.name, x.slug, x.description, x.inclusions, x.type::public.product_type,
       case when x.type = 'preorder' then (select id from public.preorder_batches limit 1) end,
       x.lim, x.status::public.product_status, x.opens_at, x.tags, x.is_limited, x.charts, x.release_date
  from (values
    ('seventeen', 'albums', 'SEVENTEEN — Mini Album (Sample)', 'seventeen-mini-album-sample',
     'Sample pre-order album for local development.', 'Photobook, CD, 1 random photocard, folded poster',
     'preorder', 10, 'published', null::timestamptz, array['album', 'seventeen'], false, true, date '2027-01-10'),
    ('enhypen', 'albums', 'ENHYPEN — Studio Album (Sample)', 'enhypen-studio-album-sample',
     'Sample pre-order album.', 'Photobook, CD, photocard',
     'preorder', null, 'published', null, array['album'], false, true, date '2027-01-20'),
    ('seventeen', 'lightsticks', 'SEVENTEEN Official Lightstick (Sample)', 'seventeen-lightstick-sample',
     'On-hand lightstick.', 'Lightstick, strap, manual',
     'onhand', 2, 'published', null, array['lightstick'], false, false, null::date),
    ('le-sserafim', 'photocards-pob', 'LE SSERAFIM Photocard Set (Sample)', 'le-sserafim-photocard-set-sample',
     'Limited on-hand photocard set — one left.', '5 photocards',
     'onhand', 1, 'published', null, array['photocard'], true, false, null),
    ('seventeen', 'seasons-greetings', 'SEVENTEEN 2027 Season''s Greetings (Sample)', 'seventeen-sg-2027-sample',
     'Scheduled drop: opens in 3 days.', 'Desk calendar, diary, photo set',
     'preorder', 3, 'published', now() + interval '3 days', array['seasons greetings'], false, false, null),
    ('enhypen', 'lightsticks', 'ENHYPEN Official Lightstick (Sample)', 'enhypen-lightstick-sample',
     'Sold out on-hand item.', 'Lightstick',
     'onhand', null, 'published', null, array['lightstick'], false, false, null),
    ('le-sserafim', 'albums', 'LE SSERAFIM — Draft Album (Sample)', 'le-sserafim-draft-album-sample',
     'Draft product, visible to staff only.', null,
     'preorder', null, 'draft', null, array['album'], false, false, null)
  ) as x (artist_slug, category_slug, name, slug, description, inclusions, type, lim, status, opens_at,
          tags, is_limited, charts, release_date)
  join public.artists a on a.slug = x.artist_slug
  join public.categories c on c.slug = x.category_slug;

insert into public.product_variants (product_id, name, sku, price_centavos, sort)
select p.id, v.name, v.sku, v.price, v.sort
  from (values
    ('seventeen-mini-album-sample', 'Ver. A', 'SVT-MINI-A', 98000, 1),
    ('seventeen-mini-album-sample', 'Ver. B', 'SVT-MINI-B', 98000, 2),
    ('seventeen-mini-album-sample', 'Ver. C', 'SVT-MINI-C', 98000, 3),
    ('seventeen-mini-album-sample', 'Set of 3', 'SVT-MINI-SET', 294000, 4),
    ('enhypen-studio-album-sample', 'Standard', 'ENH-ALB-STD', 85000, 1),
    ('seventeen-lightstick-sample', 'Ver. 3', 'SVT-LS-V3', 345000, 1),
    ('le-sserafim-photocard-set-sample', 'Set', 'LSF-PC-SET', 45000, 1),
    ('seventeen-sg-2027-sample', 'Standard', 'SVT-SG-2027', 260000, 1),
    ('enhypen-lightstick-sample', 'Ver. 2', 'ENH-LS-V2', 320000, 1),
    ('le-sserafim-draft-album-sample', 'Standard', 'LSF-DRAFT', 90000, 1)
  ) as v (product_slug, name, sku, price, sort)
  join public.products p on p.slug = v.product_slug;

-- Stock: pre-orders uncapped (null) until cut-off; on-hand counts; one last unit; one sold out.
update public.variant_stock vs
   set stock_total = s.total
  from (values
    ('SVT-MINI-A', null::integer), ('SVT-MINI-B', null), ('SVT-MINI-C', null), ('SVT-MINI-SET', null),
    ('ENH-ALB-STD', null), ('SVT-LS-V3', 12), ('LSF-PC-SET', 1), ('SVT-SG-2027', null),
    ('ENH-LS-V2', 0), ('LSF-DRAFT', null)
  ) as s (sku, total)
  join public.product_variants v on v.sku = s.sku
 where vs.variant_id = v.id;

insert into public.pob_offers (product_id, description, total_slots)
select id, 'Exclusive shop photocard (1 per album)', 100
  from public.products where slug = 'seventeen-mini-album-sample';

-- More catalog states so every case can be seen (phase 5): two more artists, a batch closing in
-- 2 days, a batch already closed, hidden / not-yet-published products, and enough on-hand items to
-- need a second page in the catalog (12 per page).
insert into public.artists (name, slug, sort) values
  ('TXT', 'txt', 4),
  ('Stray Kids', 'stray-kids', 5);

insert into public.preorder_batches (name, cutoff_at, eta_text, status) values
  ('November 2026 — Batch 2 (closing soon)', now() + interval '2 days 3 hours', 'Mid February 2027', 'open'),
  ('October 2026 — Batch 0 (closed)', now() - interval '3 days', 'December 2026', 'closed');

insert into public.products (
  artist_id, category_id, name, slug, description, inclusions, shipping_notes, type, batch_id,
  per_customer_limit, status, publish_at, tags, is_limited, counts_toward_charts
)
select a.id, c.id, x.name, x.slug, x.description, x.inclusions,
       'Ships from Korea to our PH warehouse, then to you once the whole batch has arrived.',
       x.type::public.product_type,
       (select id from public.preorder_batches where name like x.batch || '%'),
       x.lim, x.status::public.product_status, x.publish_at, x.tags, x.is_limited, x.charts
  from (values
    ('txt', 'albums', 'TXT — Studio Album Set (Sample)', 'txt-studio-album-set-sample',
     'Pre-order closing in 2 days, with a POB that is nearly gone.', 'CD, photobook, lyric sheet, photocard',
     'preorder', 'November 2026 — Batch 2', 5, 'published', null::timestamptz, array['album', 'txt'], false, true),
    ('stray-kids', 'lightsticks', 'Stray Kids Lightstick v2 (Sample)', 'stray-kids-lightstick-v2-sample',
     'Pre-order closing in 2 days.', 'Lightstick, strap',
     'preorder', 'November 2026 — Batch 2', 2, 'published', null, array['lightstick'], false, false),
    ('seventeen', 'albums', 'SEVENTEEN — Closed Pre-order Album (Sample)', 'seventeen-closed-album-sample',
     'Its batch cut-off has passed, so it cannot be ordered.', 'CD, photobook',
     'preorder', 'October 2026', null, 'published', null, array['album'], false, false),
    ('enhypen', 'albums', 'ENHYPEN — Hidden Album (Sample)', 'enhypen-hidden-album-sample',
     'Status hidden: staff only.', null,
     'onhand', null, null, 'hidden', null, array['album'], false, false),
    ('txt', 'albums', 'TXT — Future Release (Sample)', 'txt-future-release-sample',
     'Published, but its publish time has not come yet: staff only.', null,
     'onhand', null, null, 'published', now() + interval '5 days', array['album'], false, false)
  ) as x (artist_slug, category_slug, name, slug, description, inclusions, type, batch, lim, status,
          publish_at, tags, is_limited, charts)
  join public.artists a on a.slug = x.artist_slug
  join public.categories c on c.slug = x.category_slug;

-- Eight more on-hand products so the catalog has two pages.
insert into public.products (artist_id, category_id, name, slug, description, inclusions, type,
                             per_customer_limit, status, tags)
select a.id, c.id, 'Sample ' || a.name || ' Photocard Binder ' || n, 'sample-binder-' || n,
       'On-hand sample item ' || n || '.', 'Binder, 20 sleeves', 'onhand', 5, 'published',
       array['photocard', 'binder']
  from generate_series(1, 8) n
  join public.artists a on a.slug = (array['seventeen', 'enhypen', 'le-sserafim', 'txt', 'stray-kids'])[1 + n % 5]
  join public.categories c on c.slug = 'photocards-pob';

insert into public.product_variants (product_id, name, sku, price_centavos, sort)
select p.id, v.name, v.sku, v.price, v.sort
  from (values
    ('txt-studio-album-set-sample', 'Set', 'TXT-ALB-SET', 330000, 1),
    ('stray-kids-lightstick-v2-sample', 'Standard', 'SKZ-LS-V2', 280000, 1),
    ('seventeen-closed-album-sample', 'Standard', 'SVT-CLOSED', 95000, 1),
    ('enhypen-hidden-album-sample', 'Standard', 'ENH-HIDDEN', 80000, 1),
    ('txt-future-release-sample', 'Standard', 'TXT-FUTURE', 80000, 1)
  ) as v (product_slug, name, sku, price, sort)
  join public.products p on p.slug = v.product_slug;

insert into public.product_variants (product_id, name, sku, price_centavos, sort)
select p.id, 'Standard', 'BINDER-' || substr(p.slug, 15), 55000 + 5000 * (substr(p.slug, 15))::int, 1
  from public.products p where p.slug like 'sample-binder-%';

-- Pre-order variants uncapped; binders have 40 in stock (binder 3 has only 3 = low stock).
update public.variant_stock vs
   set stock_total = case when v.sku in ('TXT-ALB-SET', 'SKZ-LS-V2', 'SVT-CLOSED') then null
                          when v.sku = 'BINDER-3' then 3
                          else 40 end
  from public.product_variants v
 where v.id = vs.variant_id
   and (v.sku in ('TXT-ALB-SET', 'SKZ-LS-V2', 'SVT-CLOSED', 'ENH-HIDDEN', 'TXT-FUTURE')
        or v.sku like 'BINDER-%');

insert into public.pob_offers (product_id, description, total_slots)
select p.id, 'Exclusive shop photocard', 100
  from (values ('txt-studio-album-set-sample'), ('stray-kids-lightstick-v2-sample')) as x (slug)
  join public.products p on p.slug = x.slug;

-- Demo sales: real held orders (not just numbers) so the POB 'claimed' bars, best sellers and the stock
-- and POB invariants all agree. Placed by buyer@ (not customer@, whose per-customer limits must start
-- clean), awaiting payment far into the future.
do $$
declare
  r record;
  v_user uuid := (select id from public.profiles where email = 'buyer@wonwoo.test');
  v_order uuid;
  v_item uuid;
begin
  for r in
    select p.id as product_id, p.name as product_name, p.type, p.batch_id, v.id as variant_id,
           v.name as variant_name, v.sku, v.price_centavos, d.qty, d.pob_qty,
           (select o.id from public.pob_offers o where o.product_id = p.id) as pob_offer_id
      from (values
        ('SVT-MINI-A', 62, 62), ('TXT-ALB-SET', 82, 82), ('SKZ-LS-V2', 64, 64),
        ('SVT-LS-V3', 4, 0), ('ENH-ALB-STD', 20, 0), ('BINDER-3', 2, 0)
      ) as d (sku, qty, pob_qty)
      join public.product_variants v on v.sku = d.sku
      join public.products p on p.id = v.product_id
  loop
    insert into public.orders (user_id, kind, batch_id, status, subtotal_centavos, total_centavos,
                               payment_due_at, shipping_address)
    values (v_user, r.type, r.batch_id, 'awaiting_payment', r.price_centavos * r.qty,
            r.price_centavos * r.qty, now() + interval '365 days', '{"demo": true}')
    returning id into v_order;
    insert into public.order_items (order_id, variant_id, product_id, product_name, variant_name, sku,
                                    unit_price_centavos, qty, pob_qty)
    values (v_order, r.variant_id, r.product_id, r.product_name, r.variant_name, r.sku,
            r.price_centavos, r.qty, r.pob_qty)
    returning id into v_item;
    insert into public.stock_holds (order_item_id, variant_id, qty) values (v_item, r.variant_id, r.qty);
    update public.variant_stock set stock_reserved = stock_reserved + r.qty where variant_id = r.variant_id;
    if r.pob_qty > 0 then
      insert into public.pob_claims (order_item_id, pob_offer_id, qty) values (v_item, r.pob_offer_id, r.pob_qty);
      update public.pob_offers set claimed_slots = claimed_slots + r.pob_qty where id = r.pob_offer_id;
    end if;
  end loop;
end
$$;

-- Images are local SVGs under apps/web/public/sample (a path starting with "/" is used as it is;
-- real images are WebP files in the public `media` bucket, stored by the admin upload in phase 8).
insert into public.product_images (product_id, path, alt, sort)
select p.id,
       case when c.slug = 'albums'
              then '/sample/album-' || (array['pink', 'blue', 'purple', 'orange'])[1 + (length(p.name) % 4)] || '.svg'
            when c.slug = 'lightsticks' then '/sample/lightstick.svg'
            else '/sample/photocards.svg' end,
       p.name, 1
  from public.products p
  left join public.categories c on c.id = p.category_id;

insert into public.product_images (product_id, path, alt, sort)
select p.id, x.path, p.name || ' (alternate view)', x.sort
  from public.products p,
       (values ('/sample/album-blue.svg', 2), ('/sample/album-purple.svg', 3), ('/sample/album-orange.svg', 4)) as x (path, sort)
 where p.slug = 'seventeen-mini-album-sample';

-- Payments, couriers, settings, content --------------------------------------------------------
insert into public.bank_accounts (kind, bank_name, account_name, account_number, instructions, sort) values
  ('bank', 'BDO', 'Sample Account Name', '0000 0000 0000', 'Use your order number as the reference note.', 1),
  ('bank', 'BPI', 'Sample Account Name', '0000 0000 00', 'Use your order number as the reference note.', 2),
  ('ewallet', 'GCash', 'Sample Account Name', '0917 000 0000', 'Send the exact amount shown on your order.', 3);

insert into public.couriers (name, fee_centavos, sort) values
  ('J&T Express', 12000, 1),
  ('LBC', 18000, 2),
  ('Lalamove (Metro Manila only)', 25000, 3);

insert into public.settings (key, value, is_public) values
  ('payment_deadline_hours', '24', true),
  ('reminder_hours_before', '12', false),
  ('packaging_fee_centavos', '2000', true),
  ('announcement', '"Pre-orders for Batch 1 close in 14 days!"', true),
  ('store_closed', 'false', true),
  ('late_upload_days', '7', true),
  ('staff_alert_email', '"staff@wonwoo.test"', false);

insert into public.pages (slug, title, body_md) values
  ('how-to-pay', 'How to pay', 'Place your order, transfer the exact amount, then upload your receipt.'),
  ('shipping', 'Shipping', 'We ship nationwide with J&T, LBC and Lalamove.'),
  ('faqs', 'FAQs', 'Sample FAQs.'),
  ('terms', 'Terms', 'Sample terms.'),
  ('privacy', 'Privacy policy', 'Sample privacy policy.'),
  ('contact', 'Contact', 'Sample contact details.');

insert into public.banners (image_path, link_url, alt, sort) values
  ('/sample/hero.svg', '/catalog?type=preorder', 'Batch 1 pre-orders now open', 1);

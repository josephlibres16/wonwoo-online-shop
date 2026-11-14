-- Phase 13 / migrations 23-25: regression tests for the security review (docs/security-review.md).
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('buyer') as buyer \gset
select pg_temp.new_user('staff', 'staff') as staff \gset
select pg_temp.new_user('owner', 'owner') as owner \gset

-- D1: browser roles hold only what they use -------------------------------------------------------
select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated')
      and privilege_type <> 'SELECT'),
  0::bigint,
  'browser roles hold SELECT and nothing else on public tables and views');

select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'anon'
      and table_name not in ('artists', 'categories', 'banners', 'couriers', 'pages', 'preorder_batches',
                             'products', 'product_images', 'product_variants', 'pob_offers', 'settings',
                             'catalog_products')),
  0::bigint,
  'anon can read the public catalog tables only');

-- D2: the Vault secrets behind the cron ping are out of reach of browser roles -------------------------
select ok(not has_schema_privilege('anon', 'vault', 'usage') and not has_schema_privilege('authenticated', 'vault', 'usage'),
  'browser roles cannot use the vault schema');
select ok(not has_function_privilege('authenticated', 'private.ping_job(text)', 'execute')
          and not has_function_privilege('authenticated', 'private.ping_send_emails()', 'execute'),
  'browser roles cannot run the cron pings');

-- D3: rate limiter ------------------------------------------------------------------------------------
select ok(public.check_rate_limit('t:' || :'run', 60, 2), 'first call is within the limit');
select ok(public.check_rate_limit('t:' || :'run', 60, 2), 'second call is within the limit');
select ok(not public.check_rate_limit('t:' || :'run', 60, 2), 'third call is over the limit');
insert into public.rate_limits (key, window_start, count) values ('old:' || :'run', now() - interval '2 days', 9);
select private.purge_rate_limits();
select is((select count(*) from public.rate_limits where key = 'old:' || :'run'), 0::bigint,
  'the hourly cleanup removes windows older than a day');
select is((select count(*) from public.rate_limits where key = 't:' || :'run'), 1::bigint,
  'and keeps the current ones');
select is((select count(*) from cron.job where jobname in ('purge-rate-limits', 'cleanup-files')), 2::bigint,
  'the cleanup jobs are scheduled');

-- W1: banner links -------------------------------------------------------------------------------------
select throws_ok(
  $$insert into public.banners (image_path, link_url) values ('x', 'javascript:alert(1)')$$,
  '23514', null, 'a javascript: banner link is refused by the database');
select throws_ok(
  $$insert into public.banners (image_path, link_url) values ('x', '//evil.example')$$,
  '23514', null, 'a protocol-relative banner link is refused');
select lives_ok(
  $$insert into public.banners (image_path, link_url) values ('x', '/catalog'), ('y', 'https://example.com/a'), ('z', null)$$,
  'site paths, https links and no link are accepted');

-- A2: unconfirmed sign-ups -----------------------------------------------------------------------------
select ok(not has_function_privilege('authenticated', 'public.discard_unconfirmed_signup(text)', 'execute'),
  'browser roles cannot discard sign-ups');

insert into auth.users (id, email, aud, role, created_at)
values (gen_random_uuid(), 'squat-' || :'run' || '@test.local', 'authenticated', 'authenticated', now() - interval '1 hour');
insert into auth.users (id, email, aud, role, created_at)
values (gen_random_uuid(), 'fresh-' || :'run' || '@test.local', 'authenticated', 'authenticated', now());
select id as squat from auth.users where email = 'squat-' || :'run' || '@test.local' \gset

select is(pg_temp.error_code(format('select public.set_staff_role(%L, %L, ''staff'')', :'owner', :'squat')),
  'EMAIL_NOT_CONFIRMED', 'an account that never confirmed its email cannot be promoted');

select ok(public.discard_unconfirmed_signup('SQUAT-' || :'run' || '@test.local'),
  'a pending sign-up is discarded (email compared without case)');
select is((select count(*) from auth.users where id = :'squat'), 0::bigint, 'its login is gone');
select ok((select deleted_at is not null and email is null from public.profiles where id = :'squat'),
  'and its profile is marked deleted with no email');
select ok(not public.discard_unconfirmed_signup('fresh-' || :'run' || '@test.local'),
  'a sign-up from the last minute is left alone (double submit)');
select ok(not public.discard_unconfirmed_signup((select email from public.profiles where id = :'buyer')),
  'a confirmed account is never discarded');
select is((select count(*) from auth.users where id = :'buyer'), 1::bigint, 'the confirmed login is still there');

-- U2: at most 5 receipts waiting per order ---------------------------------------------------------------
select pg_temp.add_to_cart(:'buyer', 'ONHAND-' || :'run', 1);
select (pg_temp.place(:'buyer', :'run') -> 'orders' -> 0 ->> 'id') as o1 \gset
select pg_temp.bank(:'run') as bank \gset

select lives_ok(format(
  $$select public.submit_payment(%L, %L, 1, 'R' || g, current_date, %L, %L || '/' || %L || '/u' || g, 'image/png', 10, md5(g::text) || md5(g::text))
      from generate_series(1, 5) g$$, :'buyer', :'o1', :'bank', :'o1', :'buyer'),
  'five receipts can wait on one order');
select is(pg_temp.error_code(format(
  $$select public.submit_payment(%L, %L, 1, 'R6', current_date, %L, %L || '/' || %L || '/u6', 'image/png', 10, repeat('a', 64))$$,
  :'buyer', :'o1', :'bank', :'o1', :'buyer')),
  'TOO_MANY_PENDING', 'a sixth is refused');

-- P1: no personal details in the audit log ----------------------------------------------------------------
update public.profiles set full_name = 'Secret Name ' || :'run', mobile = '09170000001', updated_by = :'buyer'
 where id = :'buyer';
select is(
  (select count(*) from public.audit_log
    where entity = 'profiles'
      and (before::text like '%Secret Name%' or after::text like '%Secret Name%'
           or after::text like '%09170000001%' or after::text like '%@test.local%'
           or before::text like '%@test.local%')
      and entity_id in (:'buyer', :'squat')),
  0::bigint,
  'profile audit rows carry no name, mobile or email');
select is(
  (select after ->> 'full_name' from public.audit_log
    where entity = 'profiles' and entity_id = :'buyer' and action = 'update' order by id desc limit 1),
  '[changed, not logged]', 'the row still says the name changed');
select ok(
  (select after ? 'role' and after ->> 'role' = 'customer' from public.audit_log
    where entity = 'profiles' and entity_id = :'buyer' order by id desc limit 1),
  'role is still logged with its value');

-- M1: refund idempotency ------------------------------------------------------------------------------------
select pg_temp.add_to_cart(:'buyer', 'ONHAND-' || :'run', 1);
select (pg_temp.place(:'buyer', :'run') -> 'orders' -> 0) as o2j \gset
select (:'o2j'::jsonb ->> 'id') as o2 \gset
select (:'o2j'::jsonb ->> 'total_centavos')::integer as total2 \gset
select (public.submit_payment(:'buyer', :'o2', :total2, 'REF2' || :'run', current_date, :'bank',
        :'o2' || '/' || :'buyer' || '/full', 'image/png', 10, repeat('b', 64)) ->> 'payment_id') as pay2 \gset
select public.review_payment(:'staff', :'pay2', 'approve', :total2);

select ok(not has_function_privilege('authenticated',
  'public.record_refund(uuid, uuid, integer, text, text, text, text)', 'execute'),
  'browser roles cannot record refunds');
select (public.record_refund(:'staff', :'o2', :total2 / 2, 'GCash', null, 'half back', 'key-' || :'run') ->> 'refund_id') as rf1 \gset
select is(
  public.record_refund(:'staff', :'o2', :total2 / 2, 'GCash', null, 'half back', 'key-' || :'run') ->> 'refund_id',
  :'rf1', 'the same key returns the refund that was already recorded');
select is((select count(*) from public.refunds where order_id = :'o2'), 1::bigint, 'one refund row');
select is((select status from public.orders where id = :'o2'), 'processing'::public.order_status,
  'the order was not flipped to refunded by the repeat');
select is((select refunded_centavos from public.orders where id = :'o2'), :total2 / 2, 'refunded once');
select isnt(
  public.record_refund(:'staff', :'o2', 1, 'GCash', null, 'another one', 'key2-' || :'run') ->> 'refund_id',
  :'rf1', 'a new key records a new refund');
select is(pg_temp.inv1_violations(), 0::bigint, 'stock still matches the holds');

-- U1 / P2: file cleanup and receipt retention -------------------------------------------------------------------
select ok(not has_function_privilege('authenticated', 'public.files_to_delete(integer)', 'execute'),
  'browser roles cannot list files to delete');

insert into storage.objects (bucket_id, name, created_at) values
  ('receipts', 'orphan-old-' || :'run', now() - interval '2 days'),
  ('receipts', 'orphan-new-' || :'run', now()),
  ('media', 'uploads/old-' || :'run', now() - interval '2 days'),
  ('media', 'products/keep-' || :'run' || '-800.jpg', now() - interval '2 days');

select ok(exists (select 1 from public.files_to_delete(1000) where bucket = 'receipts' and path = 'orphan-old-' || :'run'),
  'an upload older than a day that never became a payment is listed');
select ok(not exists (select 1 from public.files_to_delete(1000) where path = 'orphan-new-' || :'run'),
  'a fresh upload is not');
select ok(exists (select 1 from public.files_to_delete(1000) where bucket = 'media' and path = 'uploads/old-' || :'run'),
  'an old staff upload that was never attached is listed');
select ok(not exists (select 1 from public.files_to_delete(1000) where path like 'products/keep-%'),
  'stored product pictures are never listed');
select ok(not exists (select 1 from public.files_to_delete(1000) where path = :'o2' || '/' || :'buyer' || '/full'),
  'a receipt on an open order is kept');

-- The order is delivered and untouched for longer than the retention period.
update public.orders set status = 'delivered', delivered_at = now() - interval '200 days' where id = :'o2';
alter table public.orders disable trigger set_updated_at;
update public.orders set updated_at = now() - interval '200 days' where id = :'o2';
alter table public.orders enable trigger set_updated_at;

select ok(exists (select 1 from public.files_to_delete(1000) where receipt_id is not null
                    and path = :'o2' || '/' || :'buyer' || '/full'),
  'a receipt past the retention period is listed');
update public.settings set value = '365' where key = 'receipt_retention_days';
select ok(not exists (select 1 from public.files_to_delete(1000) where path = :'o2' || '/' || :'buyer' || '/full'),
  'the owner setting decides the period');
update public.settings set value = '180' where key = 'receipt_retention_days';

select is(public.mark_receipt_files_deleted(array(select id from public.receipts where payment_id = :'pay2')), 1,
  'the file is marked deleted');
select ok(not exists (select 1 from public.files_to_delete(1000) where path = :'o2' || '/' || :'buyer' || '/full'),
  'and is not listed again');
select is(pg_temp.error_code(format('select public.log_receipt_view(%L, %L)', :'staff', :'pay2')),
  'RECEIPT_DELETED', 'staff are told the file is gone, and no view is logged');
select ok((select sha256 is not null from public.receipts where payment_id = :'pay2'),
  'the fingerprint stays for duplicate checks');

select * from finish();
rollback;

-- Phase 7: receipt upload (migration 17). The stored path is `{order_id}/{user_id}/{file}`, chosen by the
-- API; submit_payment refuses any other path, so one customer can never attach another's upload.
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('payer') as payer \gset
select pg_temp.new_user('intruder') as intruder \gset

select pg_temp.add_to_cart(:'payer', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'payer', :'run') -> 'orders' -> 0 ->> 'id' as o1 \gset
select pg_temp.add_to_cart(:'intruder', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'intruder', :'run') -> 'orders' -> 0 ->> 'id' as o2 \gset

-- Runs submit_payment for the payer's order with the given user and path; returns the error code or OK.
create function pg_temp.try_path(p_user uuid, p_order uuid, p_path text)
returns text
language sql
as $$
  select pg_temp.error_code(format(
    'select public.submit_payment(%L, %L, 1000, %L, current_date, %L, %L, %L, 1000, %L)',
    p_user, p_order, 'PATH-' || gen_random_uuid(), pg_temp.bank(current_setting('test.run')), p_path,
    'image/png', encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex')))
$$;
select set_config('test.run', :'run', true);

-- Only the service role may call it ---------------------------------------------------------------
select ok(not has_function_privilege('authenticated',
  'public.submit_payment(uuid, uuid, integer, text, date, uuid, text, text, integer, text, bigint)', 'execute'),
  'authenticated cannot call submit_payment');
select ok(not has_function_privilege('anon',
  'public.submit_payment(uuid, uuid, integer, text, date, uuid, text, text, integer, text, bigint)', 'execute'),
  'anon cannot call submit_payment');
select ok(has_function_privilege('service_role',
  'public.submit_payment(uuid, uuid, integer, text, date, uuid, text, text, integer, text, bigint)', 'execute'),
  'service_role can call submit_payment');

-- Path rules ----------------------------------------------------------------------------------------
select is(pg_temp.try_path(:'payer', :'o1', :'o1' || '/' || :'intruder' || '/' || gen_random_uuid()),
  'INVALID_RECEIPT', 'an upload in another user''s folder is refused');
select is(pg_temp.try_path(:'payer', :'o1', :'o2' || '/' || :'payer' || '/' || gen_random_uuid()),
  'INVALID_RECEIPT', 'an upload under another order is refused');
select is(pg_temp.try_path(:'payer', :'o1', :'o1' || '/' || gen_random_uuid()),
  'INVALID_RECEIPT', 'the old path without a user folder is refused');
select is(pg_temp.try_path(:'payer', :'o1', :'o1' || '/' || :'payer' || '/a/b'),
  'INVALID_RECEIPT', 'a nested path is refused');
select is(pg_temp.try_path(:'payer', :'o1', :'o1' || '/' || :'payer' || '/..'),
  'INVALID_RECEIPT', 'a dot-dot path is refused');
select is(pg_temp.try_path(:'payer', :'o1', 'x' || :'o1' || '/' || :'payer' || '/f'),
  'INVALID_RECEIPT', 'the path must start with the order id');
select is(pg_temp.try_path(:'intruder', :'o1', :'o1' || '/' || :'intruder' || '/' || gen_random_uuid()),
  'NOT_FOUND', 'another customer cannot pay into the order, even with a path in their own folder');
select is(pg_temp.try_path(:'payer', :'o1', :'o1' || '/' || :'payer' || '/' || gen_random_uuid()),
  'OK', 'an upload in the payer''s own folder for the order is accepted');
select is((select status::text from public.orders where id = :'o1'), 'under_review', 'the order is under review');

-- The same stored object cannot become two payments.
select :'o1' || '/' || :'payer' || '/' || gen_random_uuid() as fixed \gset
select is(pg_temp.try_path(:'payer', :'o1', :'fixed'), 'OK', 'first submit of an upload');
select is(pg_temp.try_path(:'payer', :'o1', :'fixed'), 'RECEIPT_ALREADY_USED', 'second submit of the same upload');

-- A second payment while one is under review: recorded, status unchanged (balance top-up).
select is((select count(*) from public.payments where order_id = :'o1' and status = 'pending'), 2::bigint,
  'several payments can wait on one order');

-- Perceptual hash: look-alikes within 8 bits are flagged, also for negative (high-bit) hashes -----
select pg_temp.pay(:'intruder', :'o2', 1000, 'PH-1-' || :'run', :'run', null, -6148914691236517206) as ph1 \gset
-- 0xAAAA...AA as a signed bigint; flip 3 bits for a look-alike.
select pg_temp.pay(:'intruder', :'o2', 1000, 'PH-2-' || :'run', :'run', null,
  (-6148914691236517206 # 7)) as ph2 \gset
select is((select duplicate_receipt_id from public.payment_checks where payment_id = :'ph2'),
  (select id from public.receipts where payment_id = :'ph1'), 'a look-alike image (3 bits apart) is flagged');
select pg_temp.pay(:'intruder', :'o2', 1000, 'PH-3-' || :'run', :'run', null, 6148914691236517205) as ph3 \gset
select is((select duplicate_receipt_id from public.payment_checks where payment_id = :'ph3'), null,
  'a different image (64 bits apart) is not flagged');

select * from finish();
rollback;

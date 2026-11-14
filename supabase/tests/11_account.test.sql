-- Phase 10 / migration 21: delete_account (anonymise, keep orders and payments).
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('leaver') as leaver \gset
select pg_temp.new_user('other') as other \gset
select pg_temp.new_user('staff', 'staff') as staff \gset

select ok(not has_function_privilege('authenticated', 'public.delete_account(uuid)', 'execute'),
  'authenticated cannot call delete_account');
select ok(has_function_privilege('service_role', 'public.delete_account(uuid)', 'execute'),
  'service_role can call delete_account');

select is(pg_temp.error_code(format('select public.delete_account(%L)', :'staff')), 'FORBIDDEN',
  'a staff account cannot delete itself');
select is(pg_temp.error_code(format('select public.delete_account(%L)', gen_random_uuid())), 'NOT_FOUND',
  'an unknown account is not found');

-- An address, a cart line and an order on the account ------------------------------------------
select public.save_address(:'leaver', null,
  '{"recipient_name":"Leaver","mobile":"09170000000","region_code":"1300000000","region_name":"NCR",
    "city_code":"1380600000","city_name":"Makati","barangay_code":"1380600001","barangay_name":"Bel-Air",
    "street_line":"1 Test St"}'::jsonb, true);
select pg_temp.add_to_cart(:'leaver', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'leaver', :'run') -> 'orders' -> 0 ->> 'id' as o1 \gset
select pg_temp.add_to_cart(:'leaver', 'ONHAND-' || :'run', 1);

select is(pg_temp.error_code(format('select public.delete_account(%L)', :'leaver')),
  'ACCOUNT_HAS_OPEN_ORDERS', 'refused while an order is awaiting payment');
select is((select deleted_at is null from public.profiles where id = :'leaver'), true,
  'a refused deletion changes nothing');

select pg_temp.pay(:'leaver', :'o1', 112000, 'DEL-' || :'run', :'run') as p1 \gset
select is(pg_temp.error_code(format('select public.delete_account(%L)', :'leaver')),
  'ACCOUNT_HAS_OPEN_ORDERS', 'refused while a receipt is under review');

select public.review_payment(:'staff', :'p1', 'approve', 112000, null);
select is(pg_temp.error_code(format('select public.delete_account(%L)', :'leaver')),
  'ACCOUNT_HAS_OPEN_ORDERS', 'refused while the order is processing');

select public.set_order_status(:'staff', :'o1', 'packed');
select public.set_order_status(:'staff', :'o1', 'shipped', null,
  (select id from public.couriers where name = 'Courier ' || :'run'), 'TRACK-' || :'run');
select is(pg_temp.error_code(format('select public.delete_account(%L)', :'leaver')),
  'ACCOUNT_HAS_OPEN_ORDERS', 'refused while the order is shipped');

select public.set_order_status(:'leaver', :'o1', 'delivered');

-- Deleted -------------------------------------------------------------------------------------
select is(public.delete_account(:'leaver') ->> 'deleted', 'true', 'allowed once every order is delivered');
select is(
  (select row(email, full_name, mobile, deleted_at is not null)::text from public.profiles where id = :'leaver'),
  row(null, null, null, true)::text,
  'the profile is anonymised and marked deleted');
select is((select count(*) from public.addresses where user_id = :'leaver'), 0::bigint, 'addresses are deleted');
select is((select count(*) from public.cart_items where user_id = :'leaver'), 0::bigint, 'the cart is emptied');
select is(
  (select row(shipping_address, customer_note)::text from public.orders where id = :'o1'),
  row('{"deleted": true}'::jsonb, null)::text,
  'the order keeps no shipping details');
select is((select count(*) from public.orders where user_id = :'leaver'), 1::bigint, 'the order is kept');
select is((select count(*) from public.payments where user_id = :'leaver' and status = 'approved'), 1::bigint,
  'the payment is kept');
select is(
  (select count(*) from public.email_outbox where to_email like 'leaver-%'), 0::bigint,
  'no email is left addressed to the old address');
select is(
  (select count(*) from public.audit_log where action = 'account.delete' and entity_id = :'leaver'::text
      and before is null and after is null),
  1::bigint, 'the deletion is audited without personal data');
select is(pg_temp.error_code(format('select public.delete_account(%L)', :'leaver')), 'NOT_FOUND',
  'deleting twice is refused');

-- A cancelled order does not block ----------------------------------------------------------------
select pg_temp.add_to_cart(:'other', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'other', :'run') -> 'orders' -> 0 ->> 'id' as o2 \gset
select is(pg_temp.error_code(format('select public.delete_account(%L)', :'other')),
  'ACCOUNT_HAS_OPEN_ORDERS', 'a second customer with an unpaid order is refused too');
select public.cancel_order(:'other', :'o2');
select is(public.delete_account(:'other') ->> 'deleted', 'true', 'allowed once the unpaid order is cancelled');
select is((select status::text from public.orders where id = :'o2'), 'cancelled', 'the cancelled order is kept');
select is(pg_temp.inv1_violations(), 0::bigint, 'stock holds still add up');

select * from finish();
rollback;

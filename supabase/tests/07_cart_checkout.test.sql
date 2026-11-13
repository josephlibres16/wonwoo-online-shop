-- Phase 6: cart and saved-address functions (migration 16), and a mixed-cart checkout.
begin;
\ir fixtures/setup.psql

select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('shopper') as shopper \gset
select pg_temp.new_user('other') as other \gset

-- Only the API's service role may call the functions ---------------------------------------------
select ok(not has_function_privilege('anon', 'public.cart_set_item(uuid, uuid, integer, boolean)', 'execute'),
  'anon cannot call cart_set_item');
select ok(not has_function_privilege('authenticated', 'public.cart_set_item(uuid, uuid, integer, boolean)', 'execute'),
  'authenticated cannot call cart_set_item');
select ok(not has_function_privilege('authenticated', 'public.cart_merge(uuid, jsonb)', 'execute'),
  'authenticated cannot call cart_merge');
select ok(not has_function_privilege('authenticated', 'public.save_address(uuid, uuid, jsonb, boolean)', 'execute'),
  'authenticated cannot call save_address');
select ok(not has_function_privilege('authenticated', 'public.delete_address(uuid, uuid)', 'execute'),
  'authenticated cannot call delete_address');
select ok(has_function_privilege('service_role', 'public.cart_set_item(uuid, uuid, integer, boolean)', 'execute'),
  'service_role can call cart_set_item');

-- cart_set_item ------------------------------------------------------------------------------------
select is(public.cart_set_item(:'shopper', pg_temp.variant('ONHAND-' || :'run'), 2) ->> 'qty', '2',
  'set puts a line in the cart');
select is(public.cart_set_item(:'shopper', pg_temp.variant('ONHAND-' || :'run'), 3, true) ->> 'qty', '5',
  'add increments the line');
select is(public.cart_set_item(:'shopper', pg_temp.variant('ONHAND-' || :'run'), 1) ->> 'qty', '1',
  'set replaces the quantity');
select is(public.cart_set_item(:'shopper', pg_temp.variant('ONHAND-' || :'run'), 99, true) ->> 'qty', '99',
  'add is capped at 99');
select is(pg_temp.error_code(format('select public.cart_set_item(%L, %L, 0)', :'shopper', pg_temp.variant('ONHAND-' || :'run'))),
  'INVALID_QTY', 'quantity 0 is refused');
select is(pg_temp.error_code(format('select public.cart_set_item(%L, %L, 100)', :'shopper', pg_temp.variant('ONHAND-' || :'run'))),
  'INVALID_QTY', 'quantity 100 is refused');
select is(pg_temp.error_code(format('select public.cart_set_item(%L, %L, 1)', :'shopper', pg_temp.variant('DRAFT-' || :'run'))),
  'ITEM_UNAVAILABLE', 'a draft product cannot be added');
select is(pg_temp.error_code(format('select public.cart_set_item(%L, %L, 1)', :'shopper', gen_random_uuid())),
  'ITEM_UNAVAILABLE', 'an unknown variant cannot be added');
select is(pg_temp.error_code(format('select public.cart_set_item(null, %L, 1)', pg_temp.variant('ONHAND-' || :'run'))),
  'UNAUTHENTICATED', 'a missing user id is refused');

update public.product_variants set is_active = false where sku = 'LAST-' || :'run';
select is(pg_temp.error_code(format('select public.cart_set_item(%L, %L, 1)', :'shopper', pg_temp.variant('LAST-' || :'run'))),
  'ITEM_UNAVAILABLE', 'an inactive variant cannot be added');
update public.product_variants set is_active = true where sku = 'LAST-' || :'run';

update public.products set publish_at = now() + interval '1 day' where slug = 'last-' || :'run';
select is(pg_temp.error_code(format('select public.cart_set_item(%L, %L, 1)', :'shopper', pg_temp.variant('LAST-' || :'run'))),
  'ITEM_UNAVAILABLE', 'a product not yet published cannot be added');
update public.products set publish_at = null where slug = 'last-' || :'run';

-- cart_remove_item -----------------------------------------------------------------------------------
select public.cart_remove_item(:'shopper', pg_temp.variant('ONHAND-' || :'run'));
select is((select count(*) from public.cart_items where user_id = :'shopper'), 0::bigint, 'remove deletes the line');
select lives_ok(format('select public.cart_remove_item(%L, %L)', :'shopper', pg_temp.variant('ONHAND-' || :'run')),
  'removing a line that is not there is harmless');

-- cart_merge ------------------------------------------------------------------------------------------
select public.cart_set_item(:'shopper', pg_temp.variant('ONHAND-' || :'run'), 3);
select is(
  public.cart_merge(:'shopper', jsonb_build_array(
    jsonb_build_object('variant_id', pg_temp.variant('ONHAND-' || :'run'), 'qty', 2),
    jsonb_build_object('variant_id', pg_temp.variant('PRE-' || :'run'), 'qty', 150),
    jsonb_build_object('variant_id', pg_temp.variant('DRAFT-' || :'run'), 'qty', 1),
    jsonb_build_object('variant_id', 'not-a-uuid', 'qty', 1))),
  '{"merged": 2, "skipped": 2}'::jsonb,
  'merge takes the available lines and skips draft and malformed ones');
select is((select qty from public.cart_items where user_id = :'shopper' and variant_id = pg_temp.variant('ONHAND-' || :'run')),
  3, 'merge keeps the larger quantity (3 in the account vs 2 from the guest)');
select is((select qty from public.cart_items where user_id = :'shopper' and variant_id = pg_temp.variant('PRE-' || :'run')),
  99, 'merge caps a guest quantity at 99');
select public.cart_merge(:'shopper', jsonb_build_array(
  jsonb_build_object('variant_id', pg_temp.variant('ONHAND-' || :'run'), 'qty', 2)));
select is((select qty from public.cart_items where user_id = :'shopper' and variant_id = pg_temp.variant('ONHAND-' || :'run')),
  3, 'merging the same guest cart again does not double it');
select is(pg_temp.error_code(format('select public.cart_merge(%L, %L::jsonb)', :'shopper',
  (select jsonb_agg(jsonb_build_object('variant_id', gen_random_uuid(), 'qty', 1)) from generate_series(1, 51)))),
  'INVALID_CART', 'a guest cart over 50 lines is refused');

-- Saved addresses ----------------------------------------------------------------------------------
create temp table addr as select pg_temp.address() as a;

select public.save_address(:'shopper', null, (select a from addr), false) ->> 'id' as addr1 \gset
select is((select is_default from public.addresses where id = :'addr1'), true, 'the first address is the default');
select public.save_address(:'shopper', null, (select a || '{"street_line":"2 Other St"}' from addr), false) ->> 'id' as addr2 \gset
select is((select is_default from public.addresses where id = :'addr2'), false,
  'a second address is not the default unless asked');
select public.save_address(:'shopper', null, (select a || '{"street_line":"3 Third St"}' from addr), true) ->> 'id' as addr3 \gset
select is((select count(*) from public.addresses where user_id = :'shopper' and is_default), 1::bigint,
  'make_default leaves exactly one default');
select is((select is_default from public.addresses where id = :'addr3'), true, 'the new address became the default');

select public.set_default_address(:'shopper', :'addr2');
select is((select array_agg(id::text) from public.addresses where user_id = :'shopper' and is_default),
  array[:'addr2'], 'set_default_address moves the default');

select is(public.save_address(:'shopper', :'addr1', (select a || '{"street_line":"1 Edited St"}' from addr), false) ->> 'street_line',
  '1 Edited St', 'save_address with an id updates it');
select is(pg_temp.error_code(format('select public.save_address(%L, %L, %L::jsonb, false)', :'other', :'addr1', (select a from addr))),
  'NOT_FOUND', 'another customer cannot edit the address');
select is(pg_temp.error_code(format('select public.set_default_address(%L, %L)', :'other', :'addr1')),
  'NOT_FOUND', 'another customer cannot make it their default');
select is(pg_temp.error_code(format('select public.delete_address(%L, %L)', :'other', :'addr1')),
  'NOT_FOUND', 'another customer cannot delete it');
select is(pg_temp.error_code(format('select public.save_address(%L, null, %L::jsonb, false)', :'shopper', '{"recipient_name":"x"}')),
  'INVALID_ADDRESS', 'an incomplete address is refused');

select public.delete_address(:'shopper', :'addr2');
-- (Inside one test transaction every row has the same created_at, so which one is promoted is not checked.)
select is((select count(*) from public.addresses where user_id = :'shopper' and is_default), 1::bigint,
  'deleting the default promotes a remaining address');

insert into public.addresses (user_id, recipient_name, mobile, region_code, region_name, city_code, city_name,
                              barangay_code, barangay_name, street_line)
select :'shopper', 'Filler', '09170000000', 'r', 'r', 'c', 'c', 'b', 'b', 's' from generate_series(1, 18);
select is(pg_temp.error_code(format('select public.save_address(%L, null, %L::jsonb, false)', :'shopper', (select a from addr))),
  'ADDRESS_LIMIT', 'a 21st address is refused');

-- A mixed cart splits into one on-hand order and one order per pre-order batch -------------------
insert into public.preorder_batches (name, cutoff_at, status)
values ('Second batch ' || :'run', now() + interval '3 days', 'open');
insert into public.products (name, slug, type, batch_id, status)
select 'Pre2 ' || :'run', 'pre2-' || :'run', 'preorder', id, 'published'
  from public.preorder_batches where name = 'Second batch ' || :'run';
insert into public.product_variants (product_id, name, sku, price_centavos)
select id, 'Std', 'PRE2-' || :'run', 70000 from public.products where slug = 'pre2-' || :'run';
update public.variant_stock set stock_total = null where variant_id = pg_temp.variant('PRE2-' || :'run');

select pg_temp.new_user('mixed') as mixed \gset
select public.cart_set_item(:'mixed', pg_temp.variant('ONHAND-' || :'run'), 1);
select public.cart_set_item(:'mixed', pg_temp.variant('PRE-' || :'run'), 2);
select public.cart_set_item(:'mixed', pg_temp.variant('PRE2-' || :'run'), 1);
select pg_temp.place(:'mixed', :'run') as mixed_result \gset

select is(jsonb_array_length((:'mixed_result')::jsonb -> 'orders'), 3,
  'a cart with on-hand items and two pre-order batches becomes three orders');
select is(
  (select array_agg(total_centavos order by total_centavos) from public.orders where user_id = :'mixed'),
  array[70000 + 12000, 100000 + 12000, 160000 + 12000],
  'each order carries its own shipping (₱100) and packaging (₱20) fee');
select is((select count(*) from public.cart_items where user_id = :'mixed'), 0::bigint, 'the cart is emptied');

-- Over the limit across orders: PRE is limited to 3 per customer, 2 are already ordered.
select public.cart_set_item(:'mixed', pg_temp.variant('PRE-' || :'run'), 2);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'mixed', :'run')), 'LIMIT_EXCEEDED',
  'a second checkout over the per-customer limit is refused');
select is((select count(*) from public.cart_items where user_id = :'mixed'), 1::bigint, 'the refused cart is kept');

-- The last unit: one buyer gets it, the next one is told it is sold out.
select pg_temp.new_user('first') as first_buyer \gset
select pg_temp.new_user('second') as second_buyer \gset
select public.cart_set_item(:'first_buyer', pg_temp.variant('LAST-' || :'run'), 1);
select public.cart_set_item(:'second_buyer', pg_temp.variant('LAST-' || :'run'), 1);
select pg_temp.place(:'first_buyer', :'run');
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'second_buyer', :'run')), 'SOLD_OUT',
  'the second buyer of the last unit gets SOLD_OUT');

select is(pg_temp.inv1_violations(), 0::bigint, 'invariant 1 holds');
select is(pg_temp.inv2_violations(), 0::bigint, 'invariant 2 holds');

select * from finish();
rollback;

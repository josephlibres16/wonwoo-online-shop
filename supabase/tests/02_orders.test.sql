-- place_order, cancel_order, expiry, reminders, set_stock, status rules; invariants 1, 2 and 8.
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('c1') as c1 \gset
select pg_temp.new_user('c2') as c2 \gset
select pg_temp.new_user('c3') as c3 \gset
select pg_temp.new_user('staff', 'staff') as staff \gset

-- Triggers -------------------------------------------------------------------------------------
insert into auth.users (id, email, aud, role, raw_user_meta_data, raw_app_meta_data)
values (gen_random_uuid(), 'sneaky-' || :'run' || '@test.local', 'authenticated', 'authenticated',
        '{"role":"owner"}', '{"role":"owner"}')
returning id as sneaky \gset
select is((select role::text from public.profiles where id = :'sneaky'), 'customer',
  'new users always get the customer role');
update auth.users set email = 'changed-' || :'run' || '@test.local' where id = :'sneaky';
select is((select email from public.profiles where id = :'sneaky'), 'changed-' || :'run' || '@test.local',
  'profile email follows auth.users');
select is((select availability::text from public.product_variants where sku = 'ONHAND-' || :'run'), 'low_stock',
  'availability: 5 left with threshold 5 is low_stock');
select is((select availability::text from public.product_variants where sku = 'PRE-' || :'run'), 'in_stock',
  'availability: uncapped pre-order is in_stock');

-- Mixed cart -> split orders -------------------------------------------------------------------
select pg_temp.add_to_cart(:'c1', 'ONHAND-' || :'run', 2);
select pg_temp.add_to_cart(:'c1', 'PRE-' || :'run', 2);
select pg_temp.place(:'c1', :'run', 'key-c1-' || :'run') as r1 \gset

select is(jsonb_array_length((:'r1')::jsonb -> 'orders'), 2, 'mixed cart splits into on-hand + pre-order orders');
select is(
  (select array_agg(total_centavos order by kind) from public.orders where user_id = :'c1'),
  array[212000, 172000],
  'each order: subtotal + its own courier fee (₱100) + packaging (₱20)');
select ok(
  (select bool_and(status = 'awaiting_payment' and payment_due_at between now() + interval '23 hours' and now() + interval '25 hours')
     from public.orders where user_id = :'c1'),
  'orders start awaiting payment with a 24h deadline');
select is((select stock_reserved from public.variant_stock where variant_id = pg_temp.variant('ONHAND-' || :'run')), 2,
  'stock reserved for the on-hand line');
select is((select pob_qty from public.order_items where sku = 'PRE-' || :'run' and order_id in
            (select id from public.orders where user_id = :'c1')), 2,
  'both pre-order units got a POB slot');
select is((select count(*) from public.cart_items where user_id = :'c1'), 0::bigint, 'cart emptied');
select is((select count(*) from public.order_events e join public.orders o on o.id = e.order_id where o.user_id = :'c1'),
  2::bigint, 'one placed event per order');
select is((select count(*) from public.email_outbox where dedupe_key like 'order_placed:%'
            and payload ->> 'order_id' in (select id::text from public.orders where user_id = :'c1')),
  2::bigint, 'order placed email queued per order');

-- Invariant 8: idempotent retry ----------------------------------------------------------------
select pg_temp.add_to_cart(:'c1', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'c1', :'run', 'key-c1-' || :'run') as r1b \gset
select ok(((:'r1b')::jsonb ->> 'replayed')::boolean, 'retry with the same key is a replay');
select is((:'r1b')::jsonb ->> 'checkout_id', (:'r1')::jsonb ->> 'checkout_id', 'replay returns the same checkout');
select is((select count(*) from public.orders where user_id = :'c1'), 2::bigint, 'replay creates no new order');
select is((select stock_reserved from public.variant_stock where variant_id = pg_temp.variant('ONHAND-' || :'run')), 2,
  'replay holds no extra stock');
delete from public.cart_items where user_id = :'c1';

-- POB runs out, order still goes through --------------------------------------------------------
select pg_temp.add_to_cart(:'c2', 'PRE-' || :'run', 1);
select pg_temp.place(:'c2', :'run') as r2 \gset
select is(((:'r2')::jsonb -> 'orders' -> 0 -> 'items' -> 0 ->> 'pob_qty')::int, 0,
  'no POB slots left: pob_qty 0, order placed');

-- Per-customer limit (A9): counts every non-cancelled order ------------------------------------
select pg_temp.add_to_cart(:'c1', 'PRE-' || :'run', 2);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c1', :'run')), 'LIMIT_EXCEEDED',
  'limit 3: 2 already ordered + 2 in cart is refused');
select pg_temp.add_to_cart(:'c1', 'PRE-' || :'run', 1);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c1', :'run')), 'OK',
  'limit 3: 2 already ordered + 1 in cart is allowed');

-- Sold out, all-or-nothing ---------------------------------------------------------------------
select pg_temp.add_to_cart(:'c2', 'LAST-' || :'run', 1);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c2', :'run')), 'OK', 'c2 gets the last unit');
select is((select availability::text from public.product_variants where sku = 'LAST-' || :'run'), 'sold_out',
  'availability follows stock: sold_out');

select pg_temp.add_to_cart(:'c3', 'ONHAND-' || :'run', 1);
select pg_temp.add_to_cart(:'c3', 'LAST-' || :'run', 1);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c3', :'run')), 'SOLD_OUT',
  'c3 cannot get the last unit');
select is((select stock_reserved from public.variant_stock where variant_id = pg_temp.variant('ONHAND-' || :'run')), 2,
  'failed checkout rolled back the other line''s hold');
select is((select count(*) from public.cart_items where user_id = :'c3'), 2::bigint, 'failed checkout keeps the cart');
delete from public.cart_items where user_id = :'c3';

-- Orderability rules ---------------------------------------------------------------------------
select pg_temp.add_to_cart(:'c3', 'DRAFT-' || :'run', 1);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c3', :'run')), 'ITEM_UNAVAILABLE',
  'draft product cannot be ordered');
delete from public.cart_items where user_id = :'c3';

update public.products set opens_at = now() + interval '1 day' where slug = 'onhand-' || :'run';
select pg_temp.add_to_cart(:'c3', 'ONHAND-' || :'run', 1);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c3', :'run')), 'NOT_YET_OPEN',
  'scheduled drop not open yet');
update public.products set opens_at = null where slug = 'onhand-' || :'run';
delete from public.cart_items where user_id = :'c3';

update public.preorder_batches set cutoff_at = now() - interval '1 minute' where name = 'Batch ' || :'run';
select pg_temp.add_to_cart(:'c3', 'PRE-' || :'run', 1);
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c3', :'run')), 'PAST_CUTOFF',
  'pre-order past cut-off is refused');
update public.preorder_batches set cutoff_at = now() + interval '7 days' where name = 'Batch ' || :'run';

update public.settings set value = 'true' where key = 'store_closed';
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c3', :'run')), 'STORE_CLOSED',
  'store closed refuses checkout');
update public.settings set value = 'false' where key = 'store_closed';

update public.profiles set is_blocked = true where id = :'c3';
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c3', :'run')), 'ACCOUNT_BLOCKED',
  'blocked customer cannot check out');
update public.profiles set is_blocked = false where id = :'c3';
delete from public.cart_items where user_id = :'c3';

select is(pg_temp.error_code(format('select pg_temp.place(%L, %L)', :'c3', :'run')), 'CART_EMPTY',
  'empty cart is refused');
select is(pg_temp.error_code(format('select pg_temp.place(%L, %L, %L)', :'c3', :'run', 'short')),
  'INVALID_IDEMPOTENCY_KEY', 'a too-short idempotency key is refused with a clear code');
select is(pg_temp.error_code(format('update public.orders set status = %L where id = (select id from public.orders where user_id = %L limit 1)', 'processing', :'c2')),
  '23514', 'the database refuses a paid status on an unpaid order');

-- Cancel ---------------------------------------------------------------------------------------
select oi.order_id as c1_pre from public.order_items oi join public.orders o on o.id = oi.order_id
 where o.user_id = :'c1' and oi.pob_qty = 2 \gset
select id as c1_onhand from public.orders where user_id = :'c1' and kind = 'onhand' \gset

select is(pg_temp.error_code(format('select public.cancel_order(%L, %L, null)', :'c2', :'c1_pre')), 'NOT_FOUND',
  'a customer cannot cancel someone else''s order');
select is(pg_temp.error_code(format('select public.set_order_status(%L, %L, %L)', :'staff', :'c1_onhand', 'shipped')),
  'INVALID_TRANSITION', 'awaiting_payment -> shipped is rejected');

select public.cancel_order(:'c1', :'c1_pre', 'changed my mind');
select is((select status::text from public.orders where id = :'c1_pre'), 'cancelled', 'customer cancels unpaid order');
select is((select claimed_slots from public.pob_offers po join public.products p on p.id = po.product_id
            where p.slug = 'pre-' || :'run'), 0, 'cancel releases the POB slots');
select is((select count(*) from public.stock_holds h join public.order_items oi on oi.id = h.order_item_id
            where oi.order_id = :'c1_pre' and h.status <> 'released'), 0::bigint, 'cancel releases the stock holds');
select is(pg_temp.error_code(format('select public.cancel_order(%L, %L, null)', :'c1', :'c1_pre')), 'INVALID_TRANSITION',
  'cancelling twice is refused (no double release)');

-- Auto-cancel (expire_unpaid_orders) -----------------------------------------------------------
update public.orders set payment_due_at = now() - interval '1 minute' where id = :'c1_onhand';
select ok(public.expire_unpaid_orders() >= 1, 'expire_unpaid_orders cancels overdue orders');
select is((select status::text from public.orders where id = :'c1_onhand'), 'cancelled', 'overdue unpaid order is cancelled');
select is((select stock_reserved from public.variant_stock where variant_id = pg_temp.variant('ONHAND-' || :'run')), 0,
  'auto-cancel releases stock');
select ok((select actor_id is null from public.order_events where order_id = :'c1_onhand' and to_status = 'cancelled'),
  'auto-cancel is recorded as a system event');

-- Reminders ------------------------------------------------------------------------------------
select id as c2_order from public.orders where user_id = :'c2' and kind = 'onhand' \gset
update public.orders set payment_due_at = now() + interval '2 hours' where id = :'c2_order';
select ok(public.queue_payment_reminders() >= 1, 'reminder queued for an order due within 12h');
select is(public.queue_payment_reminders(), 0, 'a second run queues nothing (dedupe)');

-- set_stock ------------------------------------------------------------------------------------
select is(pg_temp.error_code(format('select public.set_stock(%L, %L, 0)', :'staff', pg_temp.variant('LAST-' || :'run'))),
  'STOCK_BELOW_RESERVED', 'stock cannot go below what is reserved');
select is(pg_temp.error_code(format('select public.set_stock(%L, %L, 10)', :'c1', pg_temp.variant('LAST-' || :'run'))),
  'FORBIDDEN', 'customers cannot set stock');
select public.set_stock(:'staff', pg_temp.variant('LAST-' || :'run'), 20);
select is((select availability::text from public.product_variants where sku = 'LAST-' || :'run'), 'in_stock',
  'restock updates availability');
select ok(exists (select 1 from public.audit_log where entity = 'variant_stock' and actor_id = :'staff'),
  'stock change is in the audit log with the staff member as actor');

-- Protections ----------------------------------------------------------------------------------
select is(pg_temp.error_code('delete from public.products where slug = ''onhand-' || :'run' || ''''), 'NO_HARD_DELETE',
  'products cannot be hard-deleted');
select is(pg_temp.error_code('update public.audit_log set action = ''x'''), 'APPEND_ONLY', 'audit_log is append-only');
select is(pg_temp.error_code('delete from public.order_events'), 'APPEND_ONLY', 'order_events is append-only');
select is(pg_temp.error_code(
  format('update public.variant_stock set stock_reserved = stock_total + 1 where variant_id = %L', pg_temp.variant('LAST-' || :'run'))),
  '23514', 'the database itself refuses an oversell');

-- Invariants 1 and 2 ---------------------------------------------------------------------------
select is(pg_temp.inv1_violations(), 0::bigint, 'invariant 1: stock_reserved = held + committed holds');
select is(pg_temp.inv2_violations(), 0::bigint, 'invariant 2: claimed_slots = held POB claims');

select * from finish();
rollback;

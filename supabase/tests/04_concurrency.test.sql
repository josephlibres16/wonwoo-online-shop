-- Invariants 3, 4 and 7 need real parallel sessions, so this file uses dblink async connections.
-- NOT wrapped in a transaction: the parallel sessions must see the fixtures, so they are committed
-- (unique names per run; `supabase db reset` clears them). Local databases only.
\ir fixtures/setup.psql
create extension if not exists dblink with schema extensions;

select no_plan();

select pg_temp.make_catalog(:'run');

-- Runs each statement on its own connection, all sent before any result is read, then drains.
-- Losers' errors (SOLD_OUT, CART_EMPTY, ...) are expected and only show up as notices.
create function pg_temp.race(p_sqls text[])
returns void
language plpgsql
as $$
declare
  v_n integer := array_length(p_sqls, 1);
  -- Not 127.0.0.1: loopback is "trust" in the local stack, and dblink refuses non-superuser
  -- connections that are not password-checked. The container's network address uses scram.
  v_conn text := format('dbname=%s user=postgres password=postgres host=%s port=%s',
                        current_database(), coalesce(host(inet_server_addr()), '127.0.0.1'),
                        current_setting('port'));
begin
  for i in 1..v_n loop
    perform extensions.dblink_connect('race' || i, v_conn);
  end loop;
  for i in 1..v_n loop
    perform extensions.dblink_send_query('race' || i, p_sqls[i]);
  end loop;
  for i in 1..v_n loop
    perform * from extensions.dblink_get_result('race' || i, false) as t (r text);
    perform * from extensions.dblink_get_result('race' || i, false) as t (r text);
    perform extensions.dblink_disconnect('race' || i);
  end loop;
end;
$$;

-- Invariant 3: 50 customers race for the last unit ----------------------------------------------
create temp table racers as
select pg_temp.new_user('racer' || g) as user_id from generate_series(1, 50) g;
select pg_temp.add_to_cart(user_id, 'LAST-' || :'run', 1) from racers;

select pg_temp.race(array_agg(format(
  'select public.place_order(%L, %L, %L::jsonb, %L, null)',
  user_id, gen_random_uuid(), pg_temp.address(), pg_temp.courier(:'run'))))
from racers;

select is((select count(*) from public.order_items where sku = 'LAST-' || :'run'), 1::bigint,
  'invariant 3: 50 parallel checkouts for the last unit -> exactly one order');
select is((select stock_reserved from public.variant_stock where variant_id = pg_temp.variant('LAST-' || :'run')), 1,
  'invariant 3: exactly one unit reserved');
select is((select count(*) from public.cart_items where variant_id = pg_temp.variant('LAST-' || :'run')), 49::bigint,
  'invariant 3: the 49 losers keep their carts');

-- Invariant 4 + 8: one customer, 10 parallel checkouts (5 share an idempotency key) --------------
select pg_temp.new_user('greedy') as greedy \gset
select pg_temp.add_to_cart(:'greedy', 'PRE-' || :'run', 2);
select pg_temp.race(array_agg(format(
  'select public.place_order(%L, %L, %L::jsonb, %L, null)',
  :'greedy', case when g <= 5 then 'same-key-' || :'run' else gen_random_uuid()::text end,
  pg_temp.address(), pg_temp.courier(:'run'))))
from generate_series(1, 10) g;

select ok(
  (select coalesce(sum(oi.qty), 0) from public.order_items oi join public.orders o on o.id = oi.order_id
    where o.user_id = :'greedy' and oi.sku = 'PRE-' || :'run') <= 3,
  'invariant 4: parallel checkouts never exceed the per-customer limit (3)');
select is((select count(*) from public.orders where user_id = :'greedy'), 1::bigint,
  'invariant 4 / 8: parallel checkouts by one customer create exactly one order');

-- Invariant 7: receipt upload / approval racing auto-cancel -------------------------------------
create temp table late_payers as
select pg_temp.new_user('late' || g) as user_id from generate_series(1, 12) g;
select pg_temp.add_to_cart(user_id, 'PRE-' || :'run', 1) from late_payers;
select pg_temp.place(user_id, :'run') from late_payers;

create temp table late_orders as
select o.id as order_id, o.user_id, o.total_centavos
  from public.orders o join late_payers lp on lp.user_id = o.user_id;
update public.orders set payment_due_at = now() - interval '1 second'
 where id in (select order_id from late_orders);

-- Round 1: every customer uploads while the auto-cancel job runs (twice, from two sessions).
select pg_temp.race(
  array['select public.expire_unpaid_orders()::text']
  || array_agg(format(
       'select public.submit_payment(%L, %L, %s, %L, current_date, %L, %L, %L, 1000, %L)',
       user_id, order_id, total_centavos, 'RACE-' || order_id, pg_temp.bank(:'run'),
       order_id || '/' || user_id || '/race.png', 'image/png', encode(extensions.digest(order_id::text, 'sha256'), 'hex')))
  || array['select public.expire_unpaid_orders()::text'])
from late_orders;

select is((select count(*) from public.payments where order_id in (select order_id from late_orders)), 12::bigint,
  'invariant 7: every upload was recorded (on time or late)');
select is(
  (select count(*) from public.orders o join late_orders lo on lo.order_id = o.id
    where not ((o.status = 'under_review')
               or (o.status = 'cancelled' and exists (
                     select 1 from public.payments p where p.order_id = o.id and p.is_late)))),
  0::bigint,
  'invariant 7: each order is either under review, or cancelled with the payment flagged late');
select is(
  (select count(*) from public.orders o join late_orders lo on lo.order_id = o.id
     join public.order_items oi on oi.order_id = o.id
     join public.stock_holds h on h.order_item_id = oi.id
    where (o.status = 'cancelled') <> (h.status = 'released')),
  0::bigint,
  'invariant 7: holds are released exactly for the cancelled orders');

-- Round 2: staff approve every pending payment while auto-cancel runs again.
select pg_temp.new_user('racestaff', 'staff') as racestaff \gset
select pg_temp.race(
  array['select public.expire_unpaid_orders()::text']
  || array_agg(format('select public.review_payment(%L, %L, %L, %s)', :'racestaff', p.id, 'approve', lo.total_centavos))
  || array['select public.expire_unpaid_orders()::text'])
from public.payments p join late_orders lo on lo.order_id = p.order_id
where p.status = 'pending';

select is(
  (select count(*) from public.orders o join late_orders lo on lo.order_id = o.id
    where o.status not in ('processing', 'cancelled')),
  0::bigint,
  'invariant 7: after approval racing auto-cancel, each order is processing or (late) cancelled — never both');

-- Cart edits racing a checkout (the cart lock) -------------------------------------------------
select public.set_stock(:'racestaff', pg_temp.variant('ONHAND-' || :'run'), 1000);
select public.set_stock(:'racestaff', pg_temp.variant('LAST-' || :'run'), 1000);
select pg_temp.new_user('editor') as editor \gset
select pg_temp.add_to_cart(:'editor', 'ONHAND-' || :'run', 1);
select pg_temp.race(array[
  format('select public.place_order(%L, %L, %L::jsonb, %L, null)', :'editor', gen_random_uuid(),
         pg_temp.address(), pg_temp.courier(:'run')),
  format('update public.cart_items set qty = 5 where user_id = %L', :'editor'),
  format('insert into public.cart_items (user_id, variant_id, qty) values (%L, %L, 2)
          on conflict (user_id, variant_id) do update set qty = 2', :'editor', pg_temp.variant('LAST-' || :'run'))
]);
select is(pg_temp.inv1_violations(), 0::bigint,
  'cart edits racing a checkout never create an order line larger than its hold');

-- Auto-cancel of multi-variant orders racing new checkouts of the same variants (no deadlock) ----
create temp table multi_old as
select pg_temp.new_user('multiold' || g) as user_id from generate_series(1, 10) g;
select pg_temp.add_to_cart(user_id, 'ONHAND-' || :'run', 1), pg_temp.add_to_cart(user_id, 'LAST-' || :'run', 1)
  from multi_old;
select pg_temp.place(user_id, :'run') from multi_old;
update public.orders set payment_due_at = now() - interval '1 second'
 where user_id in (select user_id from multi_old);

create temp table multi_new as
select pg_temp.new_user('multinew' || g) as user_id from generate_series(1, 10) g;
select pg_temp.add_to_cart(user_id, 'LAST-' || :'run', 1), pg_temp.add_to_cart(user_id, 'ONHAND-' || :'run', 1)
  from multi_new;

select pg_temp.race(
  array['select public.expire_unpaid_orders()::text']
  || array_agg(format('select public.place_order(%L, %L, %L::jsonb, %L, null)',
                      user_id, gen_random_uuid(), pg_temp.address(), pg_temp.courier(:'run')))
  || array['select public.expire_unpaid_orders()::text'])
from multi_new;

select is((select count(*) from public.orders where user_id in (select user_id from multi_new)), 10::bigint,
  'every checkout racing auto-cancel succeeded (no deadlock)');
select is((select count(*) from public.orders where user_id in (select user_id from multi_old) and status <> 'cancelled'),
  0::bigint, 'every overdue multi-variant order was cancelled');

-- Cart functions (migration 16) racing place_order: no deadlock -----------------------------------
-- Raw cart UPDATE / DELETE lock the cart row before the trigger's advisory lock (the old deadlock);
-- the cart functions take the customer lock first, like place_order. Each statement records any
-- deadlock or serialization failure in a committed log table (the parallel sessions cannot see temp
-- tables). Business errors (CART_EMPTY when the remove wins, ...) are expected and not logged.
drop table if exists private.test_race_log;
create table private.test_race_log (run text, sql_state text);
create temp table cart_racers as
select pg_temp.new_user('cartracer' || g) as user_id from generate_series(1, 10) g;
select pg_temp.add_to_cart(user_id, 'ONHAND-' || :'run', 1) from cart_racers;

create function pg_temp.logged(p_sql text, p_run text)
returns text
language sql
immutable
as $$
  select format($f$do $d$ begin perform %s; exception when deadlock_detected or serialization_failure then
    insert into private.test_race_log values (%L, sqlstate); when others then null; end $d$ $f$, p_sql, p_run)
$$;

select pg_temp.race(array_agg(s))
  from cart_racers r,
       lateral (values
         (pg_temp.logged(format('public.place_order(%L, %L, %L::jsonb, %L, null)', r.user_id, gen_random_uuid(),
                                pg_temp.address(), pg_temp.courier(:'run')), :'run')),
         (pg_temp.logged(format('public.cart_set_item(%L, %L, 3)', r.user_id, pg_temp.variant('ONHAND-' || :'run')), :'run')),
         (pg_temp.logged(format('public.cart_set_item(%L, %L, 1, true)', r.user_id, pg_temp.variant('LAST-' || :'run')), :'run')),
         (pg_temp.logged(format('public.cart_remove_item(%L, %L)', r.user_id, pg_temp.variant('ONHAND-' || :'run')), :'run'))
       ) as x (s);

select is((select count(*) from private.test_race_log where run = :'run'), 0::bigint,
  'cart functions racing checkouts never deadlock');
select is(
  (select count(*) from public.order_items oi join public.orders o on o.id = oi.order_id
     join public.stock_holds h on h.order_item_id = oi.id
    where o.user_id in (select user_id from cart_racers) and h.qty <> oi.qty),
  0::bigint,
  'every order line placed during the cart race is fully held');
drop table private.test_race_log;

-- All invariants after the races ---------------------------------------------------------------
select is(pg_temp.inv1_violations(), 0::bigint, 'invariant 1 holds after the races');
select is(pg_temp.inv2_violations(), 0::bigint, 'invariant 2 holds after the races');
select is(pg_temp.inv5_violations(), 0::bigint, 'invariant 5 holds after the races');
select is(pg_temp.inv6_violations(), 0::bigint, 'invariant 6 holds after the races');

select * from finish();
drop extension dblink;

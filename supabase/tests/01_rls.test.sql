-- RLS per role (architecture §7): anon, customer A, customer B, staff, owner, blocked staff.
begin;
\ir fixtures/setup.psql
-- pgTAP must be callable while impersonating browser roles (rolled back with the test).
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
      join pg_depend d on d.objid = p.oid and d.deptype = 'e'
      join pg_extension e on e.oid = d.refobjid and e.extname = 'pgtap'
  loop
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end;
$$;

select no_plan();

-- Fixtures (as postgres) -----------------------------------------------------------------------
select pg_temp.make_catalog(:'run');
select pg_temp.new_user('custA') as cust_a \gset
select pg_temp.new_user('custB') as cust_b \gset
select pg_temp.new_user('staff', 'staff') as staff \gset
select pg_temp.new_user('owner', 'owner') as owner \gset

select pg_temp.add_to_cart(:'cust_a', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'cust_a', :'run') -> 'orders' -> 0 ->> 'id' as order_a \gset
select pg_temp.pay(:'cust_a', :'order_a', 112000, 'REF-A-' || :'run', :'run') as pay_a \gset

select pg_temp.add_to_cart(:'cust_b', 'LAST-' || :'run', 1);
select pg_temp.place(:'cust_b', :'run') -> 'orders' -> 0 ->> 'id' as order_b \gset
select pg_temp.add_to_cart(:'cust_b', 'ONHAND-' || :'run', 1);
-- pg_temp helpers are not executable by browser roles, so resolve ids up front.
select pg_temp.variant('ONHAND-' || :'run') as onhand_variant \gset

insert into public.order_notes (order_id, author_id, body) values (:'order_a', :'staff', 'internal note');
insert into public.addresses (user_id, recipient_name, mobile, region_code, region_name, city_code, city_name,
                              barangay_code, barangay_name, street_line, is_default)
values (:'cust_a', 'A', '0917', 'r', 'R', 'c', 'C', 'b', 'B', 'street', true);

-- Anonymous ------------------------------------------------------------------------------------
select pg_temp.as_anon();

select is((select count(*) from public.products where slug like '%-' || :'run'), 3::bigint,
  'anon: sees the 3 published products, not the draft');
select is((select count(*) from public.product_variants where sku like '%-' || :'run'), 3::bigint,
  'anon: sees variants of published products only');
select is((select count(*) from public.artists where slug like '%-' || :'run'), 1::bigint,
  'anon: sees active artists only');
select is((select count(*) from public.pob_offers po join public.products p on p.id = po.product_id
            where p.slug = 'pre-' || :'run'), 1::bigint,
  'anon: sees the POB offer of a published product');
select throws_ok('select count(*) from public.variant_stock', '42501', null, 'anon: no privilege on variant_stock');
select throws_ok('select count(*) from public.bank_accounts', '42501', null, 'anon: no privilege on bank accounts');
select is((select count(*) from public.settings where key = 'reminder_hours_before'), 0::bigint,
  'anon: private settings hidden');
select ok((select count(*) from public.settings where key = 'payment_deadline_hours') = 1,
  'anon: public settings visible');
select throws_ok('select count(*) from public.orders', '42501', null, 'anon: no privilege on orders');
select throws_ok('select count(*) from public.profiles', '42501', null, 'anon: no privilege on profiles');
select throws_ok($$insert into public.artists (name, slug) values ('x', 'x-anon')$$, '42501', null,
  'anon: cannot insert');
select throws_ok(
  format('select public.place_order(%L, %L, %L::jsonb, null, null)', :'cust_a', 'k-anon-1234', '{}'),
  '42501', null, 'anon: cannot execute place_order');
reset role;

-- Customer A -----------------------------------------------------------------------------------
select pg_temp.as_user(:'cust_a');

select is((select count(*) from public.orders where id in (:'order_a', :'order_b')), 1::bigint,
  'customer A: sees own order only');
select is((select count(*) from public.order_items where order_id = :'order_b'), 0::bigint,
  'customer A: cannot see B''s order items');
select is((select count(*) from public.order_events where order_id = :'order_a'), 2::bigint,
  'customer A: sees own timeline (placed + under review)');
select is((select count(*) from public.order_events where order_id = :'order_b'), 0::bigint,
  'customer A: cannot see B''s timeline');
select is((select count(*) from public.payments where id = :'pay_a'), 1::bigint, 'customer A: sees own payment');
select is((select count(*) from public.receipts), 0::bigint, 'customer A: receipts table hidden');
select is((select count(*) from public.payment_checks), 0::bigint, 'customer A: payment_checks hidden');
select is((select count(*) from public.stock_holds), 0::bigint, 'customer A: stock_holds hidden');
select is((select count(*) from public.pob_claims), 0::bigint, 'customer A: pob_claims hidden');
select is((select count(*) from public.variant_stock), 0::bigint, 'customer A: variant_stock hidden');
select is((select count(*) from public.order_notes), 0::bigint, 'customer A: order_notes hidden');
select is((select count(*) from public.audit_log), 0::bigint, 'customer A: audit_log hidden');
select is((select count(*) from public.profiles), 1::bigint, 'customer A: sees own profile only');
select is((select count(*) from public.addresses), 1::bigint, 'customer A: sees own address');
select is((select count(*) from public.cart_items), 0::bigint, 'customer A: cannot see B''s cart');
select ok((select count(*) from public.bank_accounts) >= 1, 'customer A: sees active bank accounts');
select is((select count(*) from public.products where slug = 'draft-' || :'run'), 0::bigint,
  'customer A: draft product hidden');
select throws_ok($$select count(*) from public.email_outbox$$, '42501', null,
  'customer A: email_outbox not readable');
select throws_ok(
  format('update public.profiles set role = %L where id = %L', 'owner', :'cust_a'),
  '42501', null, 'customer A: cannot change own role');
select throws_ok(
  format('update public.orders set paid_centavos = 999999 where id = %L', :'order_a'),
  '42501', null, 'customer A: cannot update own order');
select throws_ok(
  format('select public.set_stock(%L, %L, 100)', :'cust_a', :'onhand_variant'),
  '42501', null, 'customer A: cannot execute set_stock');
reset role;

-- Customer B -----------------------------------------------------------------------------------
select pg_temp.as_user(:'cust_b');
select is((select count(*) from public.orders where id in (:'order_a', :'order_b')), 1::bigint,
  'customer B: sees own order only');
select is((select count(*) from public.payments where id = :'pay_a'), 0::bigint,
  'customer B: cannot see A''s payment');
select is((select count(*) from public.cart_items), 1::bigint, 'customer B: sees own cart');
select is((select count(*) from public.addresses), 0::bigint, 'customer B: cannot see A''s address');
reset role;

-- Staff ----------------------------------------------------------------------------------------
select pg_temp.as_user(:'staff');
select is((select count(*) from public.orders where id in (:'order_a', :'order_b')), 2::bigint,
  'staff: sees all orders');
select is((select count(*) from public.receipts r join public.payments p on p.id = r.payment_id
            where p.id = :'pay_a'), 1::bigint, 'staff: sees receipts');
select is((select count(*) from public.payment_checks where payment_id = :'pay_a'), 1::bigint,
  'staff: sees payment_checks');
select is((select count(*) from public.order_notes where order_id = :'order_a'), 1::bigint,
  'staff: sees order notes');
select is((select count(*) from public.variant_stock vs join public.product_variants v on v.id = vs.variant_id
            where v.sku like '%-' || :'run'), 4::bigint, 'staff: sees variant_stock');
select is((select count(*) from public.products where slug like '%-' || :'run'), 4::bigint,
  'staff: sees draft products');
select is((select count(*) from public.artists where slug like '%-' || :'run'), 2::bigint,
  'staff: sees inactive artists');
select is((select count(*) from public.settings where key = 'reminder_hours_before'), 1::bigint,
  'staff: sees private settings');
select is((select count(*) from public.audit_log), 0::bigint, 'staff: audit_log is owner-only');
select is((select count(*) from public.cart_items), 0::bigint, 'staff: carts are private to customers');
select is((select count(*) from public.addresses), 0::bigint, 'staff: saved addresses are private');
select throws_ok(
  format('update public.orders set status = %L where id = %L', 'processing', :'order_a'),
  '42501', null, 'staff: cannot write directly either');
reset role;

-- Owner ----------------------------------------------------------------------------------------
select pg_temp.as_user(:'owner');
select ok((select count(*) from public.audit_log) > 0, 'owner: reads the audit log');
select is((select count(*) from public.orders where id in (:'order_a', :'order_b')), 2::bigint,
  'owner: sees all orders');
reset role;

-- Blocked staff lose staff reads at once -------------------------------------------------------
update public.profiles set is_blocked = true where id = :'staff';
select pg_temp.as_user(:'staff');
select is((select count(*) from public.variant_stock), 0::bigint, 'blocked staff: no staff reads');
reset role;

select * from finish();
rollback;

-- Phase 8: admin payment queue and stats views, the audited receipt view (migration 18), and the
-- A3 rule that a rejected receipt keeps the order's POB slot (only a cancel releases it).
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('buyer') as buyer \gset
select pg_temp.new_user('fan') as fan \gset
select pg_temp.new_user('staff', 'staff') as staff \gset
select repeat('b', 64) as sha \gset

-- Privileges --------------------------------------------------------------------------------------
select ok(not has_table_privilege('anon', 'public.admin_payment_queue', 'select'),
  'anon cannot read the payment queue');
select ok(not has_table_privilege('anon', 'public.admin_payment_stats', 'select'),
  'anon cannot read the payment stats');
select ok(has_table_privilege('authenticated', 'public.admin_payment_queue', 'select'),
  'signed-in users may query the queue view (rows are filtered to staff)');
select ok(not has_table_privilege('authenticated', 'public.admin_payment_queue', 'insert'),
  'the queue view is read-only for browser roles');
select ok(not has_function_privilege('authenticated', 'public.log_receipt_view(uuid, uuid)', 'execute'),
  'authenticated cannot call log_receipt_view');
select ok(not has_function_privilege('anon', 'public.log_receipt_view(uuid, uuid)', 'execute'),
  'anon cannot call log_receipt_view');
select ok(has_function_privilege('service_role', 'public.log_receipt_view(uuid, uuid)', 'execute'),
  'service_role can call log_receipt_view');
select is(
  (select array_agg(c.relname::text order by c.relname) from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('admin_payment_queue', 'admin_payment_stats')
      and 'security_invoker=true' = any (c.reloptions)),
  array['admin_payment_queue', 'admin_payment_stats'],
  'both admin views run with the caller''s rights');

-- Stats before anything happens here (other test data may exist; everything below is a delta) -----
select pg_temp.as_user(:'staff');
select pending_count as pending0, flagged_count as flagged0, approved_today_count as approved0,
       approved_today_centavos as approvedc0, due_soon_count as due0
  from public.admin_payment_stats \gset
reset role;

-- Two receipts: a clean one, then the same file and reference on another order (flagged) ----------
select pg_temp.add_to_cart(:'buyer', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'buyer', :'run') -> 'orders' -> 0 ->> 'id' as o1 \gset
select pg_temp.pay(:'buyer', :'o1', 112000, 'Q-' || :'run', :'run', :'sha') as p1 \gset

select pg_temp.add_to_cart(:'buyer', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'buyer', :'run') -> 'orders' -> 0 ->> 'id' as o2 \gset
select pg_temp.pay(:'buyer', :'o2', 100000, 'q ' || :'run', :'run', :'sha') as p2 \gset

-- A customer sees nothing through the views, not even their own payments.
select pg_temp.as_user(:'buyer');
select is((select count(*) from public.admin_payment_queue), 0::bigint,
  'a customer sees no rows in the payment queue');
select is((select pending_count from public.admin_payment_stats), 0,
  'a customer sees zero in the stats');
reset role;

select pg_temp.as_user(:'staff');
select is((select count(*) from public.admin_payment_queue where order_id in (:'o1', :'o2')), 2::bigint,
  'staff see every payment in the queue');
select is(
  (select row(is_flagged, reference_reused, duplicate_receipt, amount_diff_centavos)::text
     from public.admin_payment_queue where id = :'p1'),
  row(false, false, false, 0)::text,
  'a clean receipt carries no flags');
select is(
  (select row(is_flagged, reference_reused, duplicate_receipt, amount_diff_centavos)::text
     from public.admin_payment_queue where id = :'p2'),
  row(true, true, true, -12000)::text,
  'the same file and reference on another order is flagged: reused reference, duplicate, ₱120 short');
select is((select customer_email from public.admin_payment_queue where id = :'p1'),
  (select email from public.profiles where id = :'buyer'),
  'the queue carries the customer''s email for search');
select is((select order_number from public.admin_payment_queue where id = :'p1'),
  (select order_number from public.orders where id = :'o1'),
  'the queue carries the order number for search');

select is((select pending_count from public.admin_payment_stats), :pending0 + 2, 'two more receipts waiting');
select is((select flagged_count from public.admin_payment_stats), :flagged0 + 1, 'one more flagged');
reset role;

-- Approved today (Manila date) ---------------------------------------------------------------------
select public.review_payment(:'staff', :'p1', 'approve', 112000);
select pg_temp.as_user(:'staff');
select is((select approved_today_count from public.admin_payment_stats), :approved0 + 1,
  'an approval counts toward approved today');
select is((select approved_today_centavos from public.admin_payment_stats), :approvedc0 + 112000,
  'its amount is added to the amount approved today');
select is((select pending_count from public.admin_payment_stats), :pending0 + 1, 'one fewer waiting');
reset role;

-- Just before midnight in Manila is yesterday; just after is today.
update public.payments
   set reviewed_at = (date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila')
                     - interval '1 second'
 where id = :'p1';
select pg_temp.as_user(:'staff');
select is((select approved_today_count from public.admin_payment_stats), :approved0,
  'an approval at 23:59:59 Manila time yesterday is not today');
reset role;
update public.payments
   set reviewed_at = date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila'
 where id = :'p1';
select pg_temp.as_user(:'staff');
select is((select approved_today_count from public.admin_payment_stats), :approved0 + 1,
  'an approval at 00:00 Manila time today is today');
reset role;

-- Due within 6 hours -------------------------------------------------------------------------------
select pg_temp.add_to_cart(:'fan', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'fan', :'run') -> 'orders' -> 0 ->> 'id' as o3 \gset
select pg_temp.as_user(:'staff');
select is((select due_soon_count from public.admin_payment_stats), :due0,
  'an order due in 24 hours is not due soon');
reset role;
update public.orders set payment_due_at = now() + interval '1 hour' where id = :'o3';
select pg_temp.as_user(:'staff');
select is((select due_soon_count from public.admin_payment_stats), :due0 + 1,
  'an order due within 6 hours is counted');
reset role;

-- log_receipt_view ---------------------------------------------------------------------------------
select is(pg_temp.error_code(format('select public.log_receipt_view(%L, %L)', :'buyer', :'p2')), 'FORBIDDEN',
  'a customer cannot open receipts through the staff route');
select is(pg_temp.error_code(format('select public.log_receipt_view(%L, %L)', :'staff', gen_random_uuid())),
  'NOT_FOUND', 'an unknown payment has no receipt');
select is((public.log_receipt_view(:'staff', :'p2') ->> 'storage_path'),
  (select storage_path from public.receipts where payment_id = :'p2'),
  'staff get the receipt''s storage path');
select is(
  (select count(*) from public.audit_log
    where action = 'receipt.view' and entity = 'payments' and entity_id = :'p2' and actor_id = :'staff'
      and actor_role = 'staff' and after ->> 'order_id' = :'o2'),
  1::bigint,
  'opening a receipt writes one audit row naming the staff member');

-- A3: rejecting a receipt keeps the POB slot; cancelling releases it -------------------------------
select pg_temp.add_to_cart(:'fan', 'PRE-' || :'run', 1);
select pg_temp.place(:'fan', :'run') -> 'orders' -> 0 ->> 'id' as o4 \gset
select claimed_slots as claimed0 from public.pob_offers po
  join public.products p on p.id = po.product_id where p.slug = 'pre-' || :'run' \gset
select pg_temp.pay(:'fan', :'o4', 92000, 'POB-' || :'run', :'run') as p4 \gset
select public.review_payment(:'staff', :'p4', 'reject', null, 'Unreadable screenshot');
select is((select status::text from public.orders where id = :'o4'), 'receipt_rejected', 'reject -> receipt rejected');
select is(
  (select c.status::text from public.pob_claims c join public.order_items oi on oi.id = c.order_item_id
    where oi.order_id = :'o4'),
  'held', 'a rejected receipt keeps the POB claim held (A3)');
select is(
  (select po.claimed_slots from public.pob_offers po join public.products p on p.id = po.product_id
    where p.slug = 'pre-' || :'run'),
  :claimed0, 'and the offer''s claimed slots are unchanged');
select public.cancel_order(:'fan', :'o4', null);
select is(
  (select c.status::text from public.pob_claims c join public.order_items oi on oi.id = c.order_item_id
    where oi.order_id = :'o4'),
  'released', 'cancelling the order releases the POB claim');
select is(pg_temp.inv2_violations(), 0::bigint, 'POB claimed slots stay consistent');

select * from finish();
rollback;

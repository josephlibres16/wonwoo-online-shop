-- Phase 9 / migration 20: combined pending total in the payment queue, the order list view,
-- owner-only staff functions and the new public settings keys.
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('buyer') as buyer \gset
select pg_temp.new_user('staff', 'staff') as staff \gset
select pg_temp.new_user('owner', 'owner') as owner \gset
select pg_temp.new_user('owner2', 'owner') as owner2 \gset
select pg_temp.new_user('fan') as fan \gset

-- Privileges --------------------------------------------------------------------------------------
select ok(not has_table_privilege('anon', 'public.admin_order_list', 'select'), 'anon cannot read the order list');
select ok(not has_table_privilege('authenticated', 'public.admin_order_list', 'insert'),
  'the order list is read-only for browser roles');
select ok(not has_function_privilege('authenticated', 'public.set_staff_role(uuid, uuid, public.user_role)', 'execute'),
  'authenticated cannot call set_staff_role');
select ok(not has_function_privilege('authenticated', 'public.set_user_blocked(uuid, uuid, boolean)', 'execute'),
  'authenticated cannot call set_user_blocked');
select ok(has_function_privilege('service_role', 'public.set_staff_role(uuid, uuid, public.user_role)', 'execute'),
  'service_role can call set_staff_role');

-- Combined pending total --------------------------------------------------------------------------
-- The order costs ₱1,120 (₱1,000 + ₱100 courier + ₱20 packaging).
select pg_temp.add_to_cart(:'buyer', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'buyer', :'run') -> 'orders' -> 0 ->> 'id' as o1 \gset
select pg_temp.pay(:'buyer', :'o1', 60000, 'CA-' || :'run', :'run') as p1 \gset

select pg_temp.as_user(:'staff');
select is(
  (select row(amount_diff_centavos, is_flagged, balance_centavos, pending_total_centavos)::text
     from public.admin_payment_queue where id = :'p1'),
  row(-52000, true, 112000, 60000)::text,
  'one ₱600 payment on a ₱1,120 order is ₱520 short and flagged');
reset role;

select pg_temp.pay(:'buyer', :'o1', 52000, 'CB-' || :'run', :'run') as p2 \gset

select pg_temp.as_user(:'staff');
select is(
  (select row(amount_diff_centavos, is_flagged, pending_total_centavos)::text
     from public.admin_payment_queue where id = :'p2'),
  row(0, false, 112000)::text,
  'the second payment completes the order: no "short", not flagged');
select is(
  (select row(amount_diff_centavos, is_flagged)::text from public.admin_payment_queue where id = :'p1'),
  row(0, false)::text,
  'the first payment is judged together with the second');
reset role;
select is(
  (select amount_diff_centavos from public.payment_checks where payment_id = :'p1'), -52000,
  'the stored upload-time check of the first payment is untouched');

-- A payment that overshoots the balance together is over, and flagged.
select pg_temp.pay(:'buyer', :'o1', 1000, 'CC-' || :'run', :'run') as p3 \gset
select pg_temp.as_user(:'staff');
select is(
  (select row(amount_diff_centavos, is_flagged)::text from public.admin_payment_queue where id = :'p3'),
  row(1000, true)::text,
  'three payments summing to ₱10 more than the balance show ₱10 over');
reset role;

-- Approved payments keep their stored check and drop out of the pending total.
select public.review_payment(:'staff', :'p1', 'approve', 60000);
select pg_temp.as_user(:'staff');
select is(
  (select row(balance_centavos, pending_total_centavos)::text from public.admin_payment_queue where id = :'p2'),
  row(52000, 53000)::text,
  'after the first approval the balance shrinks and the pending total excludes it');
select is(
  (select amount_diff_centavos from public.admin_payment_queue where id = :'p1'), -52000,
  'an approved payment shows its stored upload-time check');
select is(
  (select flagged_count from public.admin_payment_stats),
  (select count(*)::integer from public.admin_payment_queue where status = 'pending' and is_flagged),
  'the flagged stat uses the same combined rule');
reset role;

-- Order list --------------------------------------------------------------------------------------
select pg_temp.as_user(:'buyer');
select is((select count(*) from public.admin_order_list), 0::bigint, 'a customer sees no rows in the order list');
reset role;
select pg_temp.as_user(:'staff');
select is(
  (select row(customer_name, status, item_count, total_centavos)::text from public.admin_order_list where id = :'o1'),
  row('buyer', 'under_review', 1, 112000)::text,
  'staff see the order with customer, status, item count and total');
reset role;

-- Staff accounts ----------------------------------------------------------------------------------
select is(pg_temp.error_code(format('select public.set_staff_role(%L, %L, ''staff'')', :'staff', :'fan')),
  'FORBIDDEN', 'staff cannot promote');
select is(pg_temp.error_code(format('select public.set_staff_role(%L, %L, ''staff'')', :'fan', :'fan')),
  'FORBIDDEN', 'a customer cannot promote');
select is(pg_temp.error_code(format('select public.set_staff_role(%L, %L, ''customer'')', :'owner', :'owner')),
  'FORBIDDEN', 'an owner cannot change their own role');
select is(pg_temp.error_code(format('select public.set_staff_role(%L, %L, ''customer'')', :'owner', :'owner2')),
  'FORBIDDEN', 'an owner cannot demote another owner');
select is(pg_temp.error_code(format('select public.set_staff_role(%L, %L, ''owner'')', :'owner', :'fan')),
  'INVALID_ROLE', 'owner is not an assignable role');
select is(pg_temp.error_code(format('select public.set_staff_role(%L, %L, ''staff'')', :'owner', gen_random_uuid())),
  'NOT_FOUND', 'an unknown account is not found');

select is((public.set_staff_role(:'owner', :'fan', 'staff') ->> 'role'), 'staff', 'the owner promotes a customer');
select is((select role::text from public.profiles where id = :'fan'), 'staff', 'the profile is now staff');
select is(
  (select count(*) from public.audit_log
    where action = 'staff.role' and entity_id = :'fan' and actor_id = :'owner'),
  1::bigint, 'the promotion is in the audit log under the owner');
select is(
  (select count(*) from public.audit_log
    where action = 'update' and entity = 'profiles' and entity_id = :'fan' and actor_id = :'owner'),
  1::bigint, 'and the profile edit itself is audited by the trigger');

select is((public.set_staff_role(:'owner', :'fan', 'customer') ->> 'role'), 'customer', 'and demotes them again');

select is(pg_temp.error_code(format('select public.set_user_blocked(%L, %L, true)', :'staff', :'fan')),
  'FORBIDDEN', 'staff cannot block');
select is(pg_temp.error_code(format('select public.set_user_blocked(%L, %L, true)', :'owner', :'owner')),
  'FORBIDDEN', 'an owner cannot block themselves');
select is(pg_temp.error_code(format('select public.set_user_blocked(%L, %L, true)', :'owner', :'owner2')),
  'FORBIDDEN', 'an owner cannot block another owner');
select is((public.set_user_blocked(:'owner', :'fan', true) ->> 'is_blocked')::boolean, true, 'the owner blocks an account');
select is(
  (select count(*) from public.audit_log where action = 'staff.block' and entity_id = :'fan' and actor_id = :'owner'),
  1::bigint, 'blocking is audited');
select is((public.set_user_blocked(:'owner', :'fan', false) ->> 'is_blocked')::boolean, false, 'and unblocks it');

-- A blocked staff member loses access at once.
select public.set_staff_role(:'owner', :'fan', 'staff');
select public.set_user_blocked(:'owner', :'fan', true);
select is(pg_temp.error_code(format('select public.set_stock(%L, %L, 10)', :'fan', pg_temp.variant('ONHAND-' || :'run'))),
  'FORBIDDEN', 'a blocked staff member cannot edit stock');

-- New public settings ------------------------------------------------------------------------------
select is(
  (select array_agg(key order by key) from public.settings
    where key in ('contact_email', 'messenger_url', 'facebook_url', 'instagram_url', 'x_url') and is_public),
  array['contact_email', 'facebook_url', 'instagram_url', 'messenger_url', 'x_url'],
  'the contact and social settings exist and are public');

select * from finish();
rollback;

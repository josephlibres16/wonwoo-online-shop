-- Structural guarantees: RLS everywhere, no write policies, functions locked to the service role.
begin;
\ir fixtures/setup.psql

select plan(15);

select is(
  (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity),
  0::bigint,
  'every public table has RLS enabled');

select is(
  (select count(*) from pg_policies where schemaname = 'public' and cmd <> 'SELECT'),
  0::bigint,
  'no insert / update / delete / all policy exists on any public table');

select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public'
      and grantee in ('anon', 'authenticated')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
  0::bigint,
  'browser roles have no write privileges on public tables');

select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated')
      and table_name in ('email_outbox', 'rate_limits')),
  0::bigint,
  'email_outbox and rate_limits are not readable by browser roles at all');

-- Every function in public: not executable by anon / authenticated / PUBLIC, executable by service_role.
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (has_function_privilege('anon', p.oid, 'execute')
           or has_function_privilege('authenticated', p.oid, 'execute'))),
  0::bigint,
  'no public function is executable by anon or authenticated');

select ok(
  (select bool_and(has_function_privilege('service_role', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('place_order', 'submit_payment', 'review_payment', 'cancel_order',
                        'set_order_status', 'mark_batch_arrived', 'record_refund', 'set_stock',
                        'expire_unpaid_orders', 'queue_payment_reminders', 'reinstate_order')),
  'service_role can execute every transaction function');

select is(
  (select count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('place_order', 'submit_payment', 'review_payment', 'cancel_order',
                        'set_order_status', 'mark_batch_arrived', 'record_refund', 'set_stock',
                        'expire_unpaid_orders', 'queue_payment_reminders', 'reinstate_order')),
  11::bigint,
  'all 11 transaction functions exist');

select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.prokind = 'f'
      and p.prolang <> (select oid from pg_language where lanname = 'c')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  0::bigint,
  'every public / private function pins search_path');

select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname not in ('is_staff', 'is_owner', 'product_is_visible', 'product_units_sold')
      and (has_function_privilege('anon', p.oid, 'execute')
           or has_function_privilege('authenticated', p.oid, 'execute'))),
  0::bigint,
  'private helpers other than the policy helpers are not executable by browser roles');

select ok(
  exists (select 1 from storage.buckets where id = 'receipts' and not public
            and file_size_limit = 5242880
            and allowed_mime_types @> array['image/jpeg', 'image/png', 'application/pdf']),
  'receipts bucket is private, 5 MB, JPEG / PNG / PDF');

select is(
  (select count(*) from pg_policies where schemaname = 'storage' and qual like '%receipts%'),
  0::bigint,
  'receipts bucket has no storage policies (service role only)');

select is(
  (select count(*) from cron.job where jobname in ('expire-unpaid-orders', 'queue-payment-reminders')),
  2::bigint,
  'both pg_cron jobs are scheduled');

select is(
  (select count(*) from information_schema.columns
    where table_schema = 'public'
      and (data_type in ('real', 'double precision', 'numeric', 'money')
           or (column_name like '%centavos%' and data_type not in ('integer', 'bigint')))),
  0::bigint,
  'money is integer centavos: no float, numeric or money column, and every *_centavos column is an integer');

-- Staff-only data lives in staff-only tables: every read policy on them requires staff.
select is(
  (select count(*) from pg_policies
    where schemaname = 'public'
      and tablename in ('variant_stock', 'stock_holds', 'pob_claims', 'payment_checks', 'receipts', 'order_notes')
      and qual not like '%is_staff%'),
  0::bigint,
  'staff-only tables are readable by staff only (RLS policies all call is_staff)');

select is(
  (select count(*) from pg_tables t
    where schemaname = 'public'
      and tablename in ('variant_stock', 'payment_checks', 'receipts', 'order_notes')
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename)),
  0::bigint,
  'staff-only tables each have an explicit staff read policy');

select * from finish();
rollback;

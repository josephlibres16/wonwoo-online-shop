-- Phase 11 / migration 22: outbox claim / finish, rate limiter, packed + delivered mails, cron ping.
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('buyer') as buyer \gset
select pg_temp.new_user('staff', 'staff') as staff \gset

select ok(not has_function_privilege('authenticated', 'public.claim_emails(integer)', 'execute'),
  'authenticated cannot claim emails');
select ok(has_function_privilege('service_role', 'public.claim_emails(integer)', 'execute'),
  'service_role can claim emails');
select ok(not has_function_privilege('authenticated', 'public.check_rate_limit(text, integer, integer)', 'execute'),
  'authenticated cannot use the rate limiter');

-- Claim / finish ------------------------------------------------------------------------------
delete from public.email_outbox;
insert into public.email_outbox (to_email, template, dedupe_key) values
  ('a@test.local', 'order_placed', 'k1-' || :'run'),
  ('b@test.local', 'order_placed', 'k2-' || :'run'),
  ('c@test.local', 'order_placed', 'k3-' || :'run');
insert into public.email_outbox (to_email, template, dedupe_key, send_after) values
  ('later@test.local', 'order_placed', 'k4-' || :'run', now() + interval '1 hour');

select is((select count(*) from public.claim_emails(2)), 2::bigint, 'claim honours the limit');
select is((select count(*) from public.claim_emails(10)), 1::bigint,
  'a second claim gets only the rows the first did not take, and none that are not due');
select is((select count(*) from public.claim_emails(10)), 0::bigint, 'claimed rows are leased, not handed out again');
select is((select min(attempts) from public.email_outbox where dedupe_key like 'k_-' || :'run'
             and to_email <> 'later@test.local'), 1,
  'claiming counts an attempt');

select id as e1 from public.email_outbox where dedupe_key = 'k1-' || :'run' \gset
select id as e2 from public.email_outbox where dedupe_key = 'k2-' || :'run' \gset
select is(public.finish_email(:'e1', true), 'sent'::public.email_status, 'success marks the row sent');
select is(public.finish_email(:'e1', true), null, 'a row already sent is left alone');
select is(public.finish_email(:'e2', false, 'smtp down'), 'queued'::public.email_status,
  'a first failure goes back in the queue');
select ok((select send_after > now() + interval '4 minutes' and last_error = 'smtp down'
             from public.email_outbox where id = :'e2'), 'retry is delayed and the error kept');

update public.email_outbox set attempts = 5 where id = :'e2';
select is(public.finish_email(:'e2', false, 'still down'), 'failed'::public.email_status,
  'gives up at the maximum attempts');
select is((select count(*) from public.claim_emails(10)), 0::bigint, 'failed rows are never claimed');

-- Rate limiter --------------------------------------------------------------------------------
select is(public.check_rate_limit('t-' || :'run', 3600, 2), true, 'first call is within the limit');
select is(public.check_rate_limit('t-' || :'run', 3600, 2), true, 'second call is within the limit');
select is(public.check_rate_limit('t-' || :'run', 3600, 2), false, 'third call is over the limit');

-- Packed and delivered mails ------------------------------------------------------------------
select pg_temp.add_to_cart(:'buyer', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'buyer', :'run') -> 'orders' -> 0 ->> 'id' as o1 \gset
select pg_temp.pay(:'buyer', :'o1', 112000, 'EM-' || :'run', :'run') as p1 \gset
select public.review_payment(:'staff', :'p1', 'approve', 112000, null);
select public.set_order_status(:'staff', :'o1', 'packed');
select is((select count(*) from public.email_outbox where template = 'order_packed'
             and payload ->> 'order_id' = :'o1'), 1::bigint, 'packing queues one email');
select public.set_order_status(:'staff', :'o1', 'shipped', null,
  (select id from public.couriers where name = 'Courier ' || :'run'), 'TRACK-' || :'run');
select public.set_order_status(:'staff', :'o1', 'delivered');
select is((select count(*) from public.email_outbox where template = 'order_delivered'
             and payload ->> 'order_id' = :'o1'), 1::bigint, 'delivery queues one email');

-- Cron ---------------------------------------------------------------------------------------
select is((select count(*) from cron.job where jobname = 'send-emails'), 1::bigint, 'the send-emails job is scheduled');
select lives_ok($$select private.ping_send_emails()$$, 'the cron ping does nothing without vault secrets');

select * from finish();
rollback;

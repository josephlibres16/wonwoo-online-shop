-- Phase 11 / migration 22: email outbox worker functions, rate limiter, cron ping, packed/delivered mails.

-- claim_emails: the worker takes a batch. Rows are locked with skip locked, attempts is bumped and
-- send_after is pushed 10 minutes ahead (a lease) in the same statement, so two workers never get the
-- same row, and a worker that dies mid-batch only delays its rows.
create function public.claim_emails(p_limit integer default 20)
returns setof public.email_outbox
language sql
security definer
set search_path = ''
as $$
  update public.email_outbox e
     set attempts = e.attempts + 1,
         send_after = now() + interval '10 minutes',
         updated_at = now()
   where e.id in (
     select q.id
       from public.email_outbox q
      where q.status = 'queued' and q.send_after <= now()
      order by q.send_after, q.created_at
      limit greatest(least(p_limit, 100), 1)
        for update skip locked)
  returning e.*;
$$;

-- finish_email: success -> sent. Failure -> back in the queue after 5 min x 2^(attempts-1), or
-- failed for good once attempts reaches p_max_attempts. Only touches a row that is still queued.
create function public.finish_email(
  p_id uuid, p_ok boolean, p_error text default null, p_max_attempts integer default 5
)
returns public.email_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.email_outbox;
begin
  select * into v_row from public.email_outbox where id = p_id and status = 'queued' for update;
  if not found then
    return null;
  end if;
  if p_ok then
    update public.email_outbox
       set status = 'sent', sent_at = now(), last_error = null, updated_at = now()
     where id = p_id;
    return 'sent';
  end if;
  if v_row.attempts >= p_max_attempts then
    update public.email_outbox
       set status = 'failed', last_error = left(p_error, 500), updated_at = now()
     where id = p_id;
    return 'failed';
  end if;
  update public.email_outbox
     set last_error = left(p_error, 500),
         send_after = now() + make_interval(mins => 5 * (2 ^ (v_row.attempts - 1))::integer),
         updated_at = now()
   where id = p_id;
  return 'queued';
end;
$$;

-- check_rate_limit: fixed-window counter on rate_limits; true while the caller is within p_max.
create function public.check_rate_limit(p_key text, p_window_seconds integer, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count integer;
begin
  delete from public.rate_limits where window_start < now() - interval '1 day';
  insert into public.rate_limits (key, window_start, count) values (p_key, v_start, 1)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  return v_count <= p_max;
end;
$$;

-- set_order_status: now also queues the packed and delivered mails.
create or replace function public.set_order_status(
  p_actor_id uuid,
  p_order_id uuid,
  p_to_status public.order_status,
  p_note text default null,
  p_courier_id uuid default null,
  p_tracking_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_after public.orders;
  v_role public.user_role;
  v_is_staff boolean;
  v_courier public.couriers;
  v_ok boolean;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.fail('NOT_FOUND', 'Order not found');
  end if;

  select p.role into v_role
    from public.profiles p
   where p.id = p_actor_id and not p.is_blocked and p.deleted_at is null;
  v_is_staff := coalesce(v_role in ('staff', 'owner'), false);

  -- Customers may only confirm receipt of their own shipped order.
  if not v_is_staff then
    if v_role is null or v_order.user_id <> p_actor_id then
      perform private.fail('NOT_FOUND', 'Order not found');
    end if;
    if not (v_order.status = 'shipped' and p_to_status = 'delivered') then
      perform private.fail('FORBIDDEN', 'Not allowed');
    end if;
  end if;

  v_ok := case
    when v_order.status = 'processing' and p_to_status = 'arrived_ph' then v_order.kind = 'preorder'
    when v_order.status = 'processing' and p_to_status = 'packed' then v_order.kind = 'onhand'
    when v_order.status = 'arrived_ph' and p_to_status = 'packed' then true
    when v_order.status = 'packed' and p_to_status = 'shipped' then true
    when v_order.status = 'shipped' and p_to_status = 'delivered' then true
    else false
  end;
  if not v_ok then
    perform private.fail('INVALID_TRANSITION',
      format('Cannot move an order from %s to %s', v_order.status, p_to_status));
  end if;

  if p_to_status = 'shipped' then
    if nullif(btrim(p_tracking_number), '') is null then
      perform private.fail('TRACKING_REQUIRED', 'A tracking number is required to mark as shipped');
    end if;
    if p_courier_id is not null then
      select * into v_courier from public.couriers where id = p_courier_id;
      if not found then
        perform private.fail('INVALID_COURIER', 'Courier not found');
      end if;
    elsif v_order.courier_id is null then
      perform private.fail('COURIER_REQUIRED', 'Choose the courier');
    end if;
  end if;

  update public.orders
     set status = p_to_status,
         courier_id = case when p_to_status = 'shipped' then coalesce(v_courier.id, courier_id) else courier_id end,
         courier_name = case when p_to_status = 'shipped' then coalesce(v_courier.name, courier_name) else courier_name end,
         tracking_number = case when p_to_status = 'shipped' then btrim(p_tracking_number) else tracking_number end,
         shipped_at = case when p_to_status = 'shipped' then now() else shipped_at end,
         delivered_at = case when p_to_status = 'delivered' then now() else delivered_at end,
         updated_by = p_actor_id
   where id = v_order.id
  returning * into v_after;

  perform private.log_event(v_order.id, v_order.status, p_to_status, p_actor_id, nullif(btrim(p_note), ''));

  if v_is_staff then
    perform private.audit(p_actor_id, 'order.status', 'orders', v_order.id::text,
                          private.order_json(v_order), private.order_json(v_after)
                            || jsonb_build_object('tracking_number', v_after.tracking_number));
  end if;

  if p_to_status in ('arrived_ph', 'packed', 'shipped', 'delivered') then
    perform private.queue_email(
      private.customer_email(v_order.user_id),
      case p_to_status when 'arrived_ph' then 'order_arrived' when 'packed' then 'order_packed'
             when 'shipped' then 'order_shipped' else 'order_delivered' end,
      jsonb_build_object('order_id', v_order.id),
      'order_' || p_to_status || ':' || v_order.id);
  end if;

  return private.order_json(v_after);
end;
$$;

-- Cron ping (architecture §2): pg_cron asks the API to drain the outbox every minute through pg_net.
-- The API URL and the shared secret live in Vault ('api_url', 'cron_secret'); without them this does
-- nothing, so a fresh reset, CI and tests are unaffected.
create extension if not exists pg_net;

create function private.ping_send_emails()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'api_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || '/api/v1/jobs/send-emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000);
end;
$$;

select cron.schedule('send-emails', '* * * * *', $$select private.ping_send_emails()$$);

revoke execute on function private.ping_send_emails() from public, anon, authenticated;
revoke execute on function
  public.claim_emails(integer),
  public.finish_email(uuid, boolean, text, integer),
  public.check_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function
  public.claim_emails(integer),
  public.finish_email(uuid, boolean, text, integer),
  public.check_rate_limit(text, integer, integer)
  to service_role;

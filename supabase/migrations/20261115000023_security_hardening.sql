-- Phase 13 / migration 23: hardening from the security review (docs/security-review.md).
--
--   D1  browser roles hold only the table privileges they use
--   D2  (pg_net grants: recorded only, see below)
--   D3  rate limiter: no cleanup scan per call; hourly cron cleanup instead
--   W1  banner links are https:// or a site path, also in the database
--   A2  an unconfirmed sign-up can be discarded (pre-registration hijack), and only a confirmed
--       account can be promoted to staff
--   U2  at most 5 receipts waiting for review per order
--   P1  the audit log no longer stores a customer's name, email or mobile

-- D1 ---------------------------------------------------------------------------------------------
-- RLS already hides every row, but a browser role should not hold a privilege it never needs: a
-- future policy mistake then still fails closed. anon reads the public catalog only.
revoke trigger, references on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke trigger, references on tables from anon, authenticated;

revoke all on
  public.addresses, public.audit_log, public.bank_accounts, public.cart_items, public.checkouts,
  public.order_events, public.order_items, public.order_notes, public.orders, public.payment_checks,
  public.payments, public.pob_claims, public.profiles, public.receipts, public.refunds,
  public.stock_holds, public.variant_stock
  from anon;

-- D2 (not changed here) ---------------------------------------------------------------------------
-- pg_net grants its schema to the browser roles. Those grants belong to the platform's admin role,
-- so a migration cannot revoke them (the statement is a silent no-op). The `net` schema is not
-- exposed by the Data API; see docs/security-review.md D2.

-- D3 ---------------------------------------------------------------------------------------------
create index rate_limits_window_idx on public.rate_limits (window_start);

create or replace function public.check_rate_limit(p_key text, p_window_seconds integer, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count integer;
begin
  insert into public.rate_limits (key, window_start, count) values (p_key, v_start, 1)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  return v_count <= p_max;
end;
$$;

create function private.purge_rate_limits()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.rate_limits where window_start < now() - interval '1 day';
$$;
revoke execute on function private.purge_rate_limits() from public, anon, authenticated;
select cron.schedule('purge-rate-limits', '17 * * * *', $$select private.purge_rate_limits()$$);

-- W1 ---------------------------------------------------------------------------------------------
alter table public.banners
  add constraint banners_link_url_safe
  check (link_url is null or link_url ~ '^(https://|/[^/\\])' or link_url = '/');

-- A2 ---------------------------------------------------------------------------------------------
-- Supabase Auth keeps the FIRST password when an email signs up twice before it is confirmed. So
-- someone could sign up with another person's address; when that person later signs up and opens
-- the confirmation link, the account is confirmed with the attacker's password. The web calls this
-- (through the API) right before a sign-up: a pending, never-confirmed account for that email is
-- thrown away, so the new sign-up creates a fresh account with the new password.
-- An account that was never confirmed could never log in, so it has no orders, cart or addresses.
create function public.discard_unconfirmed_signup(p_email text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select u.id into v_id
    from auth.users u
   where lower(u.email) = lower(btrim(p_email))
     and u.email_confirmed_at is null
     and u.last_sign_in_at is null
     -- a double submit of the same form must not cancel the mail that was just sent
     and u.created_at < now() - interval '60 seconds'
     and not exists (select 1 from public.orders o where o.user_id = u.id)
   for update;
  if not found then
    return false;
  end if;

  update public.profiles
     set email = null, full_name = null, mobile = null, deleted_at = now()
   where id = v_id;
  delete from auth.users where id = v_id;
  return true;
end;
$$;
revoke execute on function public.discard_unconfirmed_signup(text) from public, anon, authenticated;
grant execute on function public.discard_unconfirmed_signup(text) to service_role;

-- Promote only an account whose email was confirmed (the owner promotes by email address).
create or replace function public.set_staff_role(p_owner_id uuid, p_user_id uuid, p_role public.user_role)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.profiles;
  v_after public.profiles;
begin
  perform private.require_staff(p_owner_id, true);

  select * into v_before from public.profiles where id = p_user_id for update;
  if not found or v_before.deleted_at is not null then
    perform private.fail('NOT_FOUND', 'Account not found');
  end if;
  if p_role not in ('customer', 'staff') then
    perform private.fail('INVALID_ROLE', 'Choose customer or staff');
  end if;
  if p_user_id = p_owner_id then
    perform private.fail('FORBIDDEN', 'You cannot change your own role');
  end if;
  if v_before.role = 'owner' then
    perform private.fail('FORBIDDEN', 'An owner''s role cannot be changed here');
  end if;
  if p_role = 'staff' and not exists (
       select 1 from auth.users u where u.id = p_user_id and u.email_confirmed_at is not null) then
    perform private.fail('EMAIL_NOT_CONFIRMED', 'This account has not confirmed its email yet');
  end if;

  update public.profiles set role = p_role, updated_by = p_owner_id
   where id = p_user_id returning * into v_after;

  perform private.audit(p_owner_id, 'staff.role', 'profiles', p_user_id::text,
    jsonb_build_object('role', v_before.role), jsonb_build_object('role', v_after.role));

  return jsonb_build_object('id', v_after.id, 'role', v_after.role, 'is_blocked', v_after.is_blocked);
end;
$$;

-- U2 ---------------------------------------------------------------------------------------------
-- submit_payment holds the order's row lock when it inserts, so this count cannot race.
create function private.limit_pending_payments()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.payments p
       where p.order_id = new.order_id and p.status = 'pending') >= 5 then
    perform private.fail('TOO_MANY_PENDING',
      'This order already has 5 receipts waiting for review. Please wait for the shop to check them.');
  end if;
  return new;
end;
$$;
revoke execute on function private.limit_pending_payments() from public, anon, authenticated;

create trigger payments_limit_pending
  before insert on public.payments
  for each row execute function private.limit_pending_payments();

-- P1 ---------------------------------------------------------------------------------------------
-- Account deletion wipes the profile, but the audit rows of earlier profile edits kept the old name,
-- email and mobile for good (the log is append-only). For profiles the log now records that these
-- fields were set or changed, not their values. Role, blocked and consent changes are logged as before.
create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ignore text[] := array['updated_at', 'search', 'availability', 'stock_reserved', 'claimed_slots'];
  v_personal text[] := array['email', 'full_name', 'mobile'];
  v_before jsonb;
  v_after jsonb;
  v_row jsonb;
  v_actor uuid;
  v_key text;
  v_changed boolean;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_before := to_jsonb(old) - v_ignore;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_after := to_jsonb(new) - v_ignore;
  end if;

  if tg_op = 'UPDATE' and v_before - 'updated_by' = v_after - 'updated_by' then
    return null;
  end if;

  v_row := coalesce(v_after, v_before);
  -- order_notes has author_id instead of updated_by.
  v_actor := nullif(coalesce(v_after ->> 'updated_by', v_before ->> 'updated_by',
                             v_after ->> 'author_id', v_before ->> 'author_id'), '')::uuid;

  if tg_table_name = 'profiles' then
    foreach v_key in array v_personal loop
      v_changed := (v_before -> v_key) is distinct from (v_after -> v_key);
      if v_before is not null and v_before -> v_key <> 'null'::jsonb then
        v_before := jsonb_set(v_before, array[v_key], '"[not logged]"');
      end if;
      if v_after is not null and v_after -> v_key <> 'null'::jsonb then
        v_after := jsonb_set(v_after, array[v_key],
          case when v_changed and tg_op = 'UPDATE' then '"[changed, not logged]"' else '"[not logged]"' end::jsonb);
      end if;
    end loop;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity, entity_id, before, after)
  values (
    v_actor,
    (select p.role from public.profiles p where p.id = v_actor),
    lower(tg_op),
    tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'variant_id', v_row ->> 'key', v_row ->> 'slug'),
    v_before,
    v_after
  );
  return null;
end;
$$;

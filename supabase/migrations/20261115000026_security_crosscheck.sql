-- Phase 13 / migration 26: fixes from the independent cross-check (docs/security-review.md, X-series).
--
--   X2  account deletion checks the password in the database, not with a sign-in through Auth
--   X3  any added or changed payment account emails the owners and the staff alert address
--   X8  staff cannot record a refund on, or reinstate, their own order (like SELF_REVIEW for payments)
--   X11 the audit log keeps the length of a staff note, not its text

-- X2 ---------------------------------------------------------------------------------------------
-- The API used to sign in with the password to confirm it. With CAPTCHA on sign-in (launch checklist)
-- that call has no captcha token and always fails, and every check came from the API's own address,
-- sharing Auth's per-address sign-in limit. The API limits calls (5 per 15 minutes per account).
create function public.verify_user_password(p_user_id uuid, p_password text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hash text;
begin
  select u.encrypted_password into v_hash from auth.users u where u.id = p_user_id;
  -- No login, or one without a password: nothing can match (crypt() refuses an empty salt).
  if v_hash is null or v_hash = '' or p_password is null or p_password = '' then
    return false;
  end if;
  return v_hash = extensions.crypt(p_password, v_hash);
end;
$$;
revoke execute on function public.verify_user_password(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_user_password(uuid, text) to service_role;

-- X3 ---------------------------------------------------------------------------------------------
-- Customers pay into these accounts. A stolen owner password could change a number quietly, so every
-- change that customers would see (not the sort order) is mailed to every owner and the staff alert
-- address. The mail carries only the last 4 digits.
create function private.alert_bank_account_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fields text[] := array[]::text[];
  v_event text := gen_random_uuid()::text;
  v_actor text;
  v_payload jsonb;
  v_to text;
begin
  if tg_op = 'UPDATE' then
    if new.kind is distinct from old.kind then v_fields := array_append(v_fields, 'type'); end if;
    if new.bank_name is distinct from old.bank_name then v_fields := array_append(v_fields, 'bank name'); end if;
    if new.account_name is distinct from old.account_name then v_fields := array_append(v_fields, 'account name'); end if;
    if new.account_number is distinct from old.account_number then v_fields := array_append(v_fields, 'account number'); end if;
    if new.instructions is distinct from old.instructions then v_fields := array_append(v_fields, 'instructions'); end if;
    if new.is_active is distinct from old.is_active then v_fields := array_append(v_fields, 'shown at checkout'); end if;
    if cardinality(v_fields) = 0 then
      return null;
    end if;
  end if;

  select coalesce(p.full_name, p.email) into v_actor from public.profiles p where p.id = new.updated_by;

  v_payload := jsonb_build_object(
    'bank_account_id', new.id,
    'action', case when tg_op = 'INSERT' then 'added' else 'changed' end,
    'bank_name', new.bank_name,
    'account_name', new.account_name,
    'account_ending', right(regexp_replace(new.account_number, '\D', '', 'g'), 4),
    'previous_ending', case when tg_op = 'UPDATE' and new.account_number is distinct from old.account_number
                            then right(regexp_replace(old.account_number, '\D', '', 'g'), 4) end,
    'is_active', new.is_active,
    'changed_fields', to_jsonb(v_fields),
    'changed_by', v_actor,
    'changed_at', now());

  for v_to in
    select distinct lower(e) from (
      select p.email as e from public.profiles p
       where p.role = 'owner' and p.deleted_at is null and p.email is not null
      union all
      select private.setting_text('staff_alert_email')
    ) r where e is not null
  loop
    perform private.queue_email(v_to, 'bank_account_changed', v_payload,
                                'bank_account_changed:' || v_event || ':' || v_to);
  end loop;
  return null;
end;
$$;
revoke execute on function private.alert_bank_account_change() from public, anon, authenticated;

create trigger bank_accounts_alert
  after insert or update on public.bank_accounts
  for each row execute function private.alert_bank_account_change();

-- X8 ---------------------------------------------------------------------------------------------
-- review_payment already refuses a staff member's own order (SELF_REVIEW). A refund pays money out
-- and a reinstatement re-claims stock, so the same rule holds for both. Triggers, so the checks sit
-- next to the rows they protect and cover record_refund and reinstate_order without copying them.
create function private.forbid_own_refund()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.orders o where o.id = new.order_id and o.user_id = new.created_by) then
    perform private.fail('SELF_REVIEW', 'You cannot record a refund on your own order');
  end if;
  return new;
end;
$$;
revoke execute on function private.forbid_own_refund() from public, anon, authenticated;

create trigger refunds_not_own_order
  before insert on public.refunds
  for each row execute function private.forbid_own_refund();

-- Only reinstate_order moves an order out of `cancelled`.
create function private.forbid_own_reinstate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.updated_by = new.user_id then
    perform private.fail('SELF_REVIEW', 'You cannot reinstate your own order');
  end if;
  return new;
end;
$$;
revoke execute on function private.forbid_own_reinstate() from public, anon, authenticated;

create trigger orders_not_own_reinstate
  before update of status on public.orders
  for each row
  when (old.status = 'cancelled' and new.status <> 'cancelled')
  execute function private.forbid_own_reinstate();

-- X11 --------------------------------------------------------------------------------------------
-- Staff notes are free text and may hold a customer's name or number; the log is append-only, so it
-- keeps only the note's length. The note itself stays in order_notes (staff only). Same as
-- migration 23 otherwise.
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
  elsif tg_table_name = 'order_notes' then
    if v_before ? 'body' then
      v_before := jsonb_set(v_before, '{body}', to_jsonb(format('[note, %s characters]', length(v_before ->> 'body'))));
    end if;
    if v_after ? 'body' then
      v_after := jsonb_set(v_after, '{body}', to_jsonb(format('[note, %s characters]', length(v_after ->> 'body'))));
    end if;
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

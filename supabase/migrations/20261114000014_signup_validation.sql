-- Phase 3 / migration 14: validate sign-up metadata in the database, and require consent to check out.
--
-- The sign-up form validates with zod, but anyone can call Supabase Auth's sign-up endpoint directly,
-- so the database cannot trust the metadata (name, mobile, consent).

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_mobile text := nullif(btrim(v_meta ->> 'mobile'), '');
begin
  insert into public.profiles (id, email, full_name, mobile, consent_at)
  values (
    new.id,
    new.email,
    left(nullif(btrim(v_meta ->> 'full_name'), ''), 100),
    -- Philippine mobile in the stored form 09XXXXXXXXX; anything else is dropped, not stored.
    case when v_mobile ~ '^09[0-9]{9}$' then v_mobile end,
    -- Only a literal JSON true counts as consent.
    case when v_meta -> 'consent' = 'true'::jsonb then now() end
  );
  return new;
end;
$$;

-- The consent checkbox is also a legal requirement (Data Privacy Act), so it is enforced where orders
-- are created: place_order inserts a checkouts row for every new checkout (a replay returns before
-- that insert), and this trigger refuses it for a customer who never consented.
create function private.require_consent_for_checkout()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p where p.id = new.user_id and p.consent_at is not null
  ) then
    perform private.fail('CONSENT_REQUIRED', 'Agree to the Privacy Policy before placing an order');
  end if;
  return new;
end;
$$;

create trigger checkouts_require_consent
  before insert on public.checkouts
  for each row execute function private.require_consent_for_checkout();

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_staff(), private.is_owner(), private.product_is_visible(uuid)
  to anon, authenticated;

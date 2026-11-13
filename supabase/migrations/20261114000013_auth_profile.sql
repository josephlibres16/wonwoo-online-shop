-- Phase 3 / migration 13: sign-up stores the mobile number and the privacy consent.
--
-- Sign-up goes browser -> Supabase Auth directly, so the form sends these as user metadata.
-- Name, mobile and the consent flag are not security-sensitive; the ROLE is never read from
-- metadata (it is always 'customer'; owners are set by hand in SQL, staff by the owner-only API).

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, email, full_name, mobile, consent_at)
  values (
    new.id,
    new.email,
    nullif(btrim(v_meta ->> 'full_name'), ''),
    nullif(btrim(v_meta ->> 'mobile'), ''),
    -- Only a literal JSON true counts as consent.
    case when v_meta -> 'consent' = 'true'::jsonb then now() end
  );
  return new;
end;
$$;

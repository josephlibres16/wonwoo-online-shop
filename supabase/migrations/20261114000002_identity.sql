-- Phase 2 / migration 2: profiles and addresses (architecture §4 Identity).

-- id = auth.users.id. Deliberately no foreign key: account deletion removes the login but keeps the
-- anonymised profile, because orders and payments still reference it (architecture §7, Privacy).
create table public.profiles (
  id uuid primary key,
  email text,
  full_name text,
  mobile text,
  role public.user_role not null default 'customer',
  is_blocked boolean not null default false,
  consent_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index profiles_role_idx on public.profiles (role) where role <> 'customer';

create table public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  recipient_name text not null,
  mobile text not null,
  region_code text not null,
  region_name text not null,
  province_code text,
  province_name text,
  city_code text not null,
  city_name text not null,
  barangay_code text not null,
  barangay_name text not null,
  street_line text not null,
  postal_code text,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index addresses_user_idx on public.addresses (user_id);
create unique index addresses_one_default_idx on public.addresses (user_id) where is_default;

-- New auth user -> profile row, always as customer (role is never taken from user metadata).
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, nullif(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Keep profiles.email in sync with auth.users.email.
create function private.sync_user_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.sync_user_email();

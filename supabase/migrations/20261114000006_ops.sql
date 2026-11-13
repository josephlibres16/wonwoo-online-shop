-- Phase 2 / migration 6: settings, content, operations (architecture §4).
-- (couriers is in migration 4 and bank_accounts in migration 5, because orders and payments reference them.)

create table public.settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.banners (
  id uuid primary key default gen_random_uuid(),
  image_path text not null,
  link_url text,
  alt text,
  sort integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.pages (
  slug text primary key,
  title text not null,
  body_md text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- Append-only (trigger in migration 7). Owner-readable.
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_role public.user_role,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, created_at desc);
create index audit_log_created_idx on public.audit_log (created_at desc);

-- Service-only. Written in the same transaction as the event that causes the email.
create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  to_email text not null,
  template text not null,
  payload jsonb not null default '{}',
  dedupe_key text not null unique,
  status public.email_status not null default 'queued',
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  send_after timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index email_outbox_queue_idx on public.email_outbox (send_after) where status = 'queued';

-- Service-only. Fixed-window counters for the API rate limiter.
create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0 check (count >= 0),
  primary key (key, window_start)
);

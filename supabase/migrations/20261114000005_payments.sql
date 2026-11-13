-- Phase 2 / migration 5: payments (architecture §4 Payments). bank_accounts lives here because payments reference it.

create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  kind public.bank_account_kind not null default 'bank',
  bank_name text not null,
  account_name text not null,
  account_number text not null,
  instructions text,
  is_active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  user_id uuid not null references public.profiles (id),
  bank_account_id uuid references public.bank_accounts (id),
  bank_name text not null,
  declared_amount_centavos integer not null check (declared_amount_centavos > 0),
  reference_number text not null check (length(reference_number) between 1 and 100),
  reference_norm text generated always as (
    upper(regexp_replace(reference_number, '[^A-Za-z0-9]', '', 'g'))
  ) stored,
  transferred_on date not null,
  status public.payment_status not null default 'pending',
  approved_amount_centavos integer check (approved_amount_centavos is null or approved_amount_centavos >= 0),
  reject_reason text,
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  is_late boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_approved_amount check (
    (status = 'approved') = (approved_amount_centavos is not null)
  ),
  constraint payments_reject_reason check (status <> 'rejected' or reject_reason is not null)
);
create index payments_order_idx on public.payments (order_id, created_at);
create index payments_user_idx on public.payments (user_id);
create index payments_status_idx on public.payments (status, created_at);
create index payments_reference_norm_idx on public.payments (reference_norm);

-- Staff-only: auto-check results.
create table public.payment_checks (
  payment_id uuid primary key references public.payments (id),
  amount_diff_centavos integer not null,
  reference_reused_payment_id uuid references public.payments (id),
  duplicate_receipt_id uuid,
  is_late boolean not null default false,
  is_flagged boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Staff-only: receipt file metadata and fingerprints.
create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null unique references public.payments (id),
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  phash bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint receipts_phash_images_only check (phash is null or mime_type <> 'application/pdf')
);
create index receipts_sha256_idx on public.receipts (sha256);
create index receipts_phash_idx on public.receipts (phash) where phash is not null;

alter table public.payment_checks
  add constraint payment_checks_duplicate_receipt_fk
  foreign key (duplicate_receipt_id) references public.receipts (id);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  amount_centavos integer not null check (amount_centavos > 0),
  method text not null,
  reference_number text,
  reason text not null,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index refunds_order_idx on public.refunds (order_id);

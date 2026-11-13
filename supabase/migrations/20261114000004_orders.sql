-- Phase 2 / migration 4: cart and orders (architecture §4 Cart and orders).

create table public.cart_items (
  user_id uuid not null references public.profiles (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id),
  qty integer not null check (qty between 1 and 99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, variant_id)
);

-- Any cart write takes the same per-customer lock as place_order, so a cart cannot change while a
-- checkout is reading it (otherwise an order line could exceed what was reserved).
create function private.cart_customer_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if tg_op = 'DELETE' then
    v_user := old.user_id;
  else
    v_user := new.user_id;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('customer:' || v_user::text, 0));
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger cart_items_customer_lock
  before insert or update or delete on public.cart_items
  for each row execute function private.cart_customer_lock();

create table public.checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  idempotency_key text not null check (length(idempotency_key) between 8 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create table public.couriers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  fee_centavos integer not null check (fee_centavos >= 0),
  is_active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique
    default ('WW-' || lpad(nextval('public.order_number_seq')::text, 6, '0')),
  user_id uuid not null references public.profiles (id),
  checkout_id uuid references public.checkouts (id),
  kind public.product_type not null,
  batch_id uuid references public.preorder_batches (id),
  status public.order_status not null default 'awaiting_payment',
  subtotal_centavos integer not null check (subtotal_centavos >= 0),
  shipping_fee_centavos integer not null default 0 check (shipping_fee_centavos >= 0),
  packaging_fee_centavos integer not null default 0 check (packaging_fee_centavos >= 0),
  total_centavos integer not null check (total_centavos >= 0),
  paid_centavos integer not null default 0 check (paid_centavos >= 0),
  refunded_centavos integer not null default 0 check (refunded_centavos >= 0),
  payment_due_at timestamptz,
  shipping_address jsonb not null,
  courier_id uuid references public.couriers (id),
  courier_name text,
  tracking_number text,
  customer_note text check (customer_note is null or length(customer_note) <= 1000),
  cancel_reason text,
  -- true when the system cancelled it for non-payment: only those take a late receipt (A6).
  cancelled_unpaid boolean not null default false,
  placed_at timestamptz not null default now(),
  paid_at timestamptz,
  shipped_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint orders_total_sum check (
    total_centavos = subtotal_centavos + shipping_fee_centavos + packaging_fee_centavos
  ),
  constraint orders_preorder_batch check (kind = 'onhand' or batch_id is not null),
  constraint orders_refund_le_paid check (refunded_centavos <= paid_centavos),
  -- Invariant 6 as a constraint: a paid state requires full payment.
  constraint orders_paid_state_fully_paid check (
    status not in ('processing', 'arrived_ph', 'packed', 'shipped', 'delivered')
    or paid_centavos >= total_centavos
  )
);
create index orders_user_idx on public.orders (user_id, placed_at desc);
create index orders_checkout_idx on public.orders (checkout_id);
create index orders_batch_idx on public.orders (batch_id);
create index orders_status_idx on public.orders (status, placed_at);
create index orders_due_idx on public.orders (payment_due_at)
  where status in ('awaiting_payment', 'receipt_rejected');

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  variant_id uuid not null references public.product_variants (id),
  product_id uuid not null references public.products (id),
  product_name text not null,
  variant_name text not null,
  sku text not null,
  unit_price_centavos integer not null check (unit_price_centavos >= 0),
  qty integer not null check (qty > 0),
  pob_qty integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint order_items_pob_qty check (pob_qty between 0 and qty)
);
create index order_items_order_idx on public.order_items (order_id);
create index order_items_product_idx on public.order_items (product_id);
create index order_items_variant_idx on public.order_items (variant_id);

-- Staff-only.
create table public.stock_holds (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null unique references public.order_items (id),
  variant_id uuid not null references public.product_variants (id),
  qty integer not null check (qty > 0),
  status public.hold_status not null default 'held',
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index stock_holds_variant_idx on public.stock_holds (variant_id) where status <> 'released';

-- Staff-only.
create table public.pob_claims (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null unique references public.order_items (id),
  pob_offer_id uuid not null references public.pob_offers (id),
  qty integer not null check (qty > 0),
  status public.hold_status not null default 'held' check (status in ('held', 'released')),
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pob_claims_offer_idx on public.pob_claims (pob_offer_id) where status = 'held';

-- Customer-visible timeline. Append-only.
create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  from_status public.order_status,
  to_status public.order_status not null,
  actor_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index order_events_order_idx on public.order_events (order_id, created_at);

-- Staff-only internal notes.
create table public.order_notes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  author_id uuid not null references public.profiles (id),
  body text not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index order_notes_order_idx on public.order_notes (order_id, created_at);

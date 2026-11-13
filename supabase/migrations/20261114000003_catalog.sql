-- Phase 2 / migration 3: catalog (architecture §4 Catalog).

create table public.artists (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  image_path text,
  sort integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  sort integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.preorder_batches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  cutoff_at timestamptz not null,
  eta_text text,
  status public.batch_status not null default 'open',
  arrived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index preorder_batches_cutoff_idx on public.preorder_batches (cutoff_at) where status = 'open';

create table public.products (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid references public.artists (id),
  category_id uuid references public.categories (id),
  name text not null,
  slug text not null unique,
  description text,
  inclusions text,
  shipping_notes text,
  type public.product_type not null,
  batch_id uuid references public.preorder_batches (id),
  per_customer_limit integer check (per_customer_limit is null or per_customer_limit > 0),
  status public.product_status not null default 'draft',
  publish_at timestamptz,
  opens_at timestamptz,
  tags text[] not null default '{}',
  is_limited boolean not null default false,
  counts_toward_charts boolean not null default false,
  release_date date,
  search tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint products_preorder_needs_batch check (type = 'onhand' or batch_id is not null)
);
create index products_artist_idx on public.products (artist_id);
create index products_category_idx on public.products (category_id);
create index products_batch_idx on public.products (batch_id);
create index products_status_idx on public.products (status, publish_at);
create index products_search_idx on public.products using gin (search);

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  path text not null,
  alt text,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index product_images_product_idx on public.product_images (product_id, sort);

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  name text not null,
  sku text not null unique,
  price_centavos integer not null check (price_centavos >= 0),
  sort integer not null default 0,
  is_active boolean not null default true,
  availability public.availability not null default 'sold_out',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index product_variants_product_idx on public.product_variants (product_id, sort);

-- Staff-only. The row place_order locks. The checks make an oversell impossible at the DB level.
create table public.variant_stock (
  variant_id uuid primary key references public.product_variants (id),
  stock_total integer check (stock_total is null or stock_total >= 0),
  stock_reserved integer not null default 0,
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint variant_stock_reserved_nonneg check (stock_reserved >= 0),
  constraint variant_stock_no_oversell check (stock_total is null or stock_reserved <= stock_total)
);

create table public.pob_offers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null unique references public.products (id),
  description text not null,
  total_slots integer not null check (total_slots >= 0),
  claimed_slots integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint pob_offers_claimed_range check (claimed_slots between 0 and total_slots)
);

-- products.search: name, tags and artist name. Kept by trigger (array_to_string is not immutable,
-- and the artist name needs a lookup), so it cannot be a generated column.
create function private.products_search_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.search :=
    setweight(to_tsvector('simple', coalesce(new.name, '')), 'A')
    || setweight(to_tsvector('simple', coalesce(
         (select a.name from public.artists a where a.id = new.artist_id), '')), 'A')
    || setweight(to_tsvector('simple', array_to_string(new.tags, ' ')), 'B')
    || setweight(to_tsvector('simple', coalesce(new.description, '')), 'C');
  return new;
end;
$$;

create trigger products_search
  before insert or update of name, artist_id, tags, description on public.products
  for each row execute function private.products_search_update();

-- Artist renamed -> refresh its products' search vectors.
create function private.artists_refresh_product_search()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.products set name = name where artist_id = new.id;
  return null;
end;
$$;

create trigger artists_refresh_search
  after update of name on public.artists
  for each row when (old.name is distinct from new.name)
  execute function private.artists_refresh_product_search();

-- Every variant gets a stock row (stock 0 = sold out until staff set it).
create function private.create_variant_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.variant_stock (variant_id, stock_total, updated_by)
  values (new.id, 0, new.updated_by)
  on conflict (variant_id) do nothing;
  return null;
end;
$$;

create trigger product_variants_create_stock
  after insert on public.product_variants
  for each row execute function private.create_variant_stock();

-- variant availability follows variant_stock.
create function private.sync_variant_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_avail public.availability;
  v_left integer;
begin
  if new.stock_total is null then
    v_avail := 'in_stock';
  else
    v_left := new.stock_total - new.stock_reserved;
    v_avail := case
      when v_left <= 0 then 'sold_out'
      when v_left <= new.low_stock_threshold then 'low_stock'
      else 'in_stock'
    end;
  end if;

  update public.product_variants
     set availability = v_avail
   where id = new.variant_id and availability is distinct from v_avail;
  return null;
end;
$$;

create trigger variant_stock_sync_availability
  after insert or update of stock_total, stock_reserved, low_stock_threshold on public.variant_stock
  for each row execute function private.sync_variant_availability();

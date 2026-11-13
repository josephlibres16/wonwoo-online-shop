-- Phase 2 / migration 8: RLS (architecture §7). Read-only policies only; no insert/update/delete
-- policy exists for any browser role. All writes go through the API's service role.

-- Role helpers ---------------------------------------------------------------------------------
create function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = (select auth.uid())
       and p.role in ('staff', 'owner')
       and not p.is_blocked
       and p.deleted_at is null
  );
$$;

create function private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = (select auth.uid())
       and p.role = 'owner'
       and not p.is_blocked
       and p.deleted_at is null
  );
$$;

-- A product is visible to the public when published and its publish time has passed.
create function private.product_is_visible(p_product_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.products pr
     where pr.id = p_product_id
       and pr.status = 'published'
       and (pr.publish_at is null or pr.publish_at <= now())
  );
$$;

-- Trigger functions and helpers are not callable by browser roles, except the three policy helpers.
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_staff(), private.is_owner(), private.product_is_visible(uuid)
  to anon, authenticated, service_role;

-- No direct writes from browser roles (defence in depth on top of "no write policies").
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
revoke all on public.email_outbox, public.rate_limits from anon, authenticated;
revoke usage, select, update on all sequences in schema public from anon, authenticated;

-- Enable RLS everywhere ------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end;
$$;

-- Public catalog: active rows for everyone, all rows for staff --------------------------------
create policy "read active or staff" on public.artists
  for select to anon, authenticated using (is_active or (select private.is_staff()));
create policy "read active or staff" on public.categories
  for select to anon, authenticated using (is_active or (select private.is_staff()));
create policy "read active or staff" on public.banners
  for select to anon, authenticated using (is_active or (select private.is_staff()));
create policy "read active or staff" on public.couriers
  for select to anon, authenticated using (is_active or (select private.is_staff()));
create policy "read all" on public.pages
  for select to anon, authenticated using (true);

-- A batch is public while it has a visible product; staff see all.
create policy "read with visible product or staff" on public.preorder_batches
  for select to anon, authenticated using (
    (select private.is_staff())
    or exists (
      select 1 from public.products pr
       where pr.batch_id = preorder_batches.id
         and pr.status = 'published'
         and (pr.publish_at is null or pr.publish_at <= now())
    )
  );

create policy "read published or staff" on public.products
  for select to anon, authenticated using (
    (status = 'published' and (publish_at is null or publish_at <= now()))
    or (select private.is_staff())
  );
create policy "read published or staff" on public.product_images
  for select to anon, authenticated using (
    private.product_is_visible(product_id) or (select private.is_staff())
  );
create policy "read published or staff" on public.product_variants
  for select to anon, authenticated using (
    (is_active and private.product_is_visible(product_id)) or (select private.is_staff())
  );
create policy "read published or staff" on public.pob_offers
  for select to anon, authenticated using (
    (is_active and private.product_is_visible(product_id)) or (select private.is_staff())
  );

create policy "read public or staff" on public.settings
  for select to anon, authenticated using (is_public or (select private.is_staff()));

-- Logged-in only ------------------------------------------------------------------------------
create policy "read active or staff" on public.bank_accounts
  for select to authenticated using (is_active or (select private.is_staff()));

create policy "read own or staff" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or (select private.is_staff()));

-- Own rows only (staff have no reason to read carts or saved addresses) -----------------------
create policy "read own" on public.addresses
  for select to authenticated using (user_id = (select auth.uid()));
create policy "read own" on public.cart_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy "read own" on public.checkouts
  for select to authenticated using (user_id = (select auth.uid()));

-- Orders and money: own rows, or staff ---------------------------------------------------------
create policy "read own or staff" on public.orders
  for select to authenticated using (user_id = (select auth.uid()) or (select private.is_staff()));
create policy "read own or staff" on public.payments
  for select to authenticated using (user_id = (select auth.uid()) or (select private.is_staff()));
create policy "read own or staff" on public.order_items
  for select to authenticated using (
    (select private.is_staff())
    or exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()))
  );
create policy "read own or staff" on public.order_events
  for select to authenticated using (
    (select private.is_staff())
    or exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()))
  );
create policy "read own or staff" on public.refunds
  for select to authenticated using (
    (select private.is_staff())
    or exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()))
  );

-- Staff-only tables ----------------------------------------------------------------------------
create policy "staff read" on public.variant_stock
  for select to authenticated using ((select private.is_staff()));
create policy "staff read" on public.stock_holds
  for select to authenticated using ((select private.is_staff()));
create policy "staff read" on public.pob_claims
  for select to authenticated using ((select private.is_staff()));
create policy "staff read" on public.payment_checks
  for select to authenticated using ((select private.is_staff()));
create policy "staff read" on public.receipts
  for select to authenticated using ((select private.is_staff()));
create policy "staff read" on public.order_notes
  for select to authenticated using ((select private.is_staff()));

-- Owner-only -----------------------------------------------------------------------------------
create policy "owner read" on public.audit_log
  for select to authenticated using ((select private.is_owner()));

-- email_outbox, rate_limits: RLS on, no policies -> service role only.

-- Phase 5: public catalog read model.
--
-- `catalog_products` is one flat row per product for the catalog list, search, the home page and
-- sorting/filtering/pagination. It is `security_invoker`, so the caller's RLS on the underlying tables
-- applies: a logged-out visitor sees only published products, active variants, active artists and
-- categories. It carries `availability` (never stock numbers; `variant_stock` is not touched).

-- Units sold for a product (non-cancelled, non-refunded orders). Security definer because orders are
-- hidden from visitors by RLS; it returns one number for one product, nothing else.
create function private.product_units_sold(p_product_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(oi.qty), 0)::integer
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
   where oi.product_id = p_product_id
     and o.status not in ('cancelled', 'refunded');
$$;
revoke execute on function private.product_units_sold(uuid) from public;
grant execute on function private.product_units_sold(uuid) to anon, authenticated, service_role;

create view public.catalog_products
with (security_invoker = true)
as
select
  p.id,
  p.slug,
  p.name,
  p.type,
  p.status,
  p.is_limited,
  p.counts_toward_charts,
  p.opens_at,
  p.publish_at,
  p.created_at,
  p.search,
  p.artist_id,
  a.slug as artist_slug,
  a.name as artist_name,
  p.category_id,
  c.slug as category_slug,
  c.name as category_name,
  b.cutoff_at,
  b.status as batch_status,
  (select min(v.price_centavos) from public.product_variants v
    where v.product_id = p.id and v.is_active) as min_price_centavos,
  (select max(v.price_centavos) from public.product_variants v
    where v.product_id = p.id and v.is_active) as max_price_centavos,
  exists (select 1 from public.product_variants v
           where v.product_id = p.id and v.is_active and v.availability <> 'sold_out') as in_stock,
  exists (select 1 from public.product_variants v
           where v.product_id = p.id and v.is_active) as has_variants,
  (select i.path from public.product_images i
    where i.product_id = p.id order by i.sort, i.created_at limit 1) as image_path,
  (select i.alt from public.product_images i
    where i.product_id = p.id order by i.sort, i.created_at limit 1) as image_alt,
  o.total_slots as pob_total,
  o.claimed_slots as pob_claimed,
  private.product_units_sold(p.id) as units_sold
from public.products p
left join public.artists a on a.id = p.artist_id
left join public.categories c on c.id = p.category_id
left join public.preorder_batches b on b.id = p.batch_id
left join public.pob_offers o on o.product_id = p.id and o.is_active;

revoke all on public.catalog_products from anon, authenticated;
grant select on public.catalog_products to anon, authenticated, service_role;

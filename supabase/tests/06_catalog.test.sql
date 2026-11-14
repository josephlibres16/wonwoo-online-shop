-- Phase 5: the public catalog view. A visitor sees published products only, no draft or hidden or
-- future ones; the view carries availability but no stock numbers; writes are refused.
begin;
\ir fixtures/setup.psql
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
      join pg_depend d on d.objid = p.oid and d.deptype = 'e'
      join pg_extension e on e.oid = d.refobjid and e.extname = 'pgtap'
  loop
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end;
$$;

select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('staff', 'staff') as staff \gset

-- Extra products: hidden, and published with a publish time in the future.
insert into public.products (name, slug, type, status)
values ('Hidden ' || :'run', 'hidden-' || :'run', 'onhand', 'hidden');
insert into public.products (name, slug, type, status, publish_at)
values ('Future ' || :'run', 'future-' || :'run', 'onhand', 'published', now() + interval '2 days');

-- The view calls private.product_units_sold for every row, so browser roles need execute on it
-- (migration 16 revoked it; migration 19 grants it back).
select ok(
  has_function_privilege('anon', 'private.product_units_sold(uuid)', 'execute')
    and has_function_privilege('authenticated', 'private.product_units_sold(uuid)', 'execute'),
  'anon and authenticated can execute private.product_units_sold'
);

select pg_temp.as_anon();

select is(
  (select units_sold from public.catalog_products where slug = 'pre-' || :'run'),
  0,
  'a visitor can read units_sold (best-sellers ranking) from the view'
);

select is(
  (select count(*)::int from public.catalog_products where slug like '%-' || :'run'),
  3,
  'a visitor sees the three published products, not the draft, hidden or future ones'
);
select is(
  (select count(*)::int from public.catalog_products where slug in ('draft-' || :'run', 'hidden-' || :'run', 'future-' || :'run')),
  0,
  'draft, hidden and future products are not in the view for a visitor'
);
select is(
  (select min_price_centavos from public.catalog_products where slug = 'pre-' || :'run'),
  80000,
  'the view carries the lowest active version price'
);
select is(
  (select pob_total from public.catalog_products where slug = 'pre-' || :'run'),
  2,
  'the view carries the POB slot total'
);
select ok(
  (select in_stock from public.catalog_products where slug = 'last-' || :'run'),
  'in_stock is derived from availability'
);
select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'public' and table_name = 'catalog_products'
      and column_name in ('stock_total', 'stock_reserved', 'low_stock_threshold')),
  0,
  'the view exposes no stock numbers'
);
select throws_ok(
  $$ update public.catalog_products set name = 'x' $$,
  null, null, 'a visitor cannot write through the view'
);

reset role;
select pg_temp.as_user(:'staff');
select is(
  (select count(*)::int from public.catalog_products where slug in ('draft-' || :'run', 'hidden-' || :'run', 'future-' || :'run')),
  3,
  'staff see unpublished products in the view (the API filters them out for the shop)'
);

select * from finish();
rollback;

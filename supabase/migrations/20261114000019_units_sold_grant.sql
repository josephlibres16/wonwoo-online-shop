-- Fix: browser roles lost execute on private.product_units_sold.
--
-- Migration 16 ran `revoke execute on all functions in schema private from public, anon,
-- authenticated` and re-granted only is_staff, is_owner and product_is_visible. The
-- security_invoker view public.catalog_products calls product_units_sold for every row (best-sellers
-- ranking, migration 15), so any visitor read of the view, including GET /api/v1/home, failed with
-- "permission denied for function product_units_sold". It returns one number per product and
-- nothing else, so it is safe for browser roles.
grant execute on function private.product_units_sold(uuid) to anon, authenticated;

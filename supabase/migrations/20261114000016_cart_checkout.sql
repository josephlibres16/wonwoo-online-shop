-- Phase 6 / migration 16: cart and saved-address writes (architecture §6, phase 6 notes).
--
-- Why functions and not plain table writes from the API: a raw UPDATE or DELETE on cart_items locks
-- the cart row first and only then fires the BEFORE trigger that takes the per-customer advisory
-- lock. place_order takes that advisory lock first and then deletes the cart rows, so the two could
-- deadlock (the "deadlock detected" notice in the phase 2 concurrency test). Every function here takes
-- private.customer_lock() BEFORE touching any row: the same lock order as place_order, so a cart edit
-- simply waits for a running checkout (and vice versa). The trigger's second advisory lock in the same
-- transaction is re-entrant and costs nothing.
--
-- All functions are security definer, callable by the API's service role only, and take the acting
-- user's id as a parameter (from the verified token, never from the request body).

-- A variant can go in a cart when it is active and its product is published and visible. Whether it
-- can be ordered right now (stock, cut-off, opens_at, limit) is place_order's decision; the cart only
-- shows warnings for those.
create function private.variant_is_cartable(p_variant_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.product_variants v
      join public.products p on p.id = v.product_id
     where v.id = p_variant_id
       and v.is_active
       and p.status = 'published'
       and (p.publish_at is null or p.publish_at <= now())
  );
$$;

create function public.cart_set_item(
  p_user_id uuid,
  p_variant_id uuid,
  p_qty integer,
  p_add boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_qty integer;
begin
  if p_user_id is null then
    perform private.fail('UNAUTHENTICATED', 'Not signed in');
  end if;
  if p_qty is null or p_qty < 1 or p_qty > 99 then
    perform private.fail('INVALID_QTY', 'Quantity must be between 1 and 99');
  end if;

  perform private.customer_lock(p_user_id);

  if not private.variant_is_cartable(p_variant_id) then
    perform private.fail('ITEM_UNAVAILABLE', 'This item is not available',
                         jsonb_build_object('variant_id', p_variant_id));
  end if;

  insert into public.cart_items (user_id, variant_id, qty)
  values (p_user_id, p_variant_id, p_qty)
  on conflict (user_id, variant_id) do update
    set qty = case when p_add then least(public.cart_items.qty + excluded.qty, 99) else excluded.qty end
  returning qty into v_qty;

  return jsonb_build_object('variant_id', p_variant_id, 'qty', v_qty);
end;
$$;

create function public.cart_remove_item(p_user_id uuid, p_variant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.customer_lock(p_user_id);
  delete from public.cart_items where user_id = p_user_id and variant_id = p_variant_id;
end;
$$;

-- Guest cart -> account cart at login. Per line the larger quantity wins (not the sum), so merging
-- the same guest cart twice, or on two devices, never doubles it. Unavailable lines are skipped.
create function public.cart_merge(p_user_id uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_variant uuid;
  v_qty integer;
  v_merged integer := 0;
  v_skipped integer := 0;
begin
  if p_user_id is null then
    perform private.fail('UNAUTHENTICATED', 'Not signed in');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50 then
    perform private.fail('INVALID_CART', 'A cart can hold at most 50 lines');
  end if;

  perform private.customer_lock(p_user_id);

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    begin
      v_variant := (v_item ->> 'variant_id')::uuid;
      v_qty := least(greatest((v_item ->> 'qty')::integer, 1), 99);
    exception when others then
      v_variant := null;
    end;
    if v_variant is null or v_qty is null or not private.variant_is_cartable(v_variant) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into public.cart_items (user_id, variant_id, qty)
    values (p_user_id, v_variant, v_qty)
    on conflict (user_id, variant_id) do update
      set qty = greatest(public.cart_items.qty, excluded.qty);
    v_merged := v_merged + 1;
  end loop;

  return jsonb_build_object('merged', v_merged, 'skipped', v_skipped);
end;
$$;

-- Saved addresses ------------------------------------------------------------------------------
-- The API validates the PSGC codes and fills in the names from its dataset before calling this.
-- Exactly one default per customer: the first address is always the default, and a default change
-- unsets the old one before setting the new one (the partial unique index is checked per row).
create function public.save_address(
  p_user_id uuid,
  p_address_id uuid,
  p_address jsonb,
  p_make_default boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_has_default boolean;
  v_row public.addresses;
begin
  if p_user_id is null then
    perform private.fail('UNAUTHENTICATED', 'Not signed in');
  end if;
  if p_address is null or jsonb_typeof(p_address) <> 'object' or not (p_address ?& array[
       'recipient_name', 'mobile', 'region_code', 'region_name', 'city_code', 'city_name',
       'barangay_code', 'barangay_name', 'street_line'])
     or exists (select 1 from jsonb_each_text(p_address) e where length(e.value) > 200) then
    perform private.fail('INVALID_ADDRESS', 'Shipping address is incomplete');
  end if;

  perform private.customer_lock(p_user_id);

  if p_address_id is null then
    if (select count(*) from public.addresses where user_id = p_user_id) >= 20 then
      perform private.fail('ADDRESS_LIMIT', 'You can save up to 20 addresses. Delete one first.');
    end if;
    insert into public.addresses (
      user_id, recipient_name, mobile, region_code, region_name, province_code, province_name,
      city_code, city_name, barangay_code, barangay_name, street_line, postal_code
    ) values (
      p_user_id, p_address ->> 'recipient_name', p_address ->> 'mobile',
      p_address ->> 'region_code', p_address ->> 'region_name',
      nullif(p_address ->> 'province_code', ''), nullif(p_address ->> 'province_name', ''),
      p_address ->> 'city_code', p_address ->> 'city_name',
      p_address ->> 'barangay_code', p_address ->> 'barangay_name',
      p_address ->> 'street_line', nullif(p_address ->> 'postal_code', '')
    )
    returning id into v_id;
  else
    update public.addresses
       set recipient_name = p_address ->> 'recipient_name',
           mobile = p_address ->> 'mobile',
           region_code = p_address ->> 'region_code',
           region_name = p_address ->> 'region_name',
           province_code = nullif(p_address ->> 'province_code', ''),
           province_name = nullif(p_address ->> 'province_name', ''),
           city_code = p_address ->> 'city_code',
           city_name = p_address ->> 'city_name',
           barangay_code = p_address ->> 'barangay_code',
           barangay_name = p_address ->> 'barangay_name',
           street_line = p_address ->> 'street_line',
           postal_code = nullif(p_address ->> 'postal_code', '')
     where id = p_address_id and user_id = p_user_id
    returning id into v_id;
    if v_id is null then
      perform private.fail('NOT_FOUND', 'Address not found');
    end if;
  end if;

  select exists (select 1 from public.addresses where user_id = p_user_id and is_default and id <> v_id)
    into v_has_default;
  if p_make_default or not v_has_default then
    update public.addresses set is_default = false where user_id = p_user_id and is_default and id <> v_id;
    update public.addresses set is_default = true where id = v_id and not is_default;
  end if;

  select * into v_row from public.addresses where id = v_id;
  return to_jsonb(v_row) - 'user_id';
end;
$$;

create function public.set_default_address(p_user_id uuid, p_address_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.customer_lock(p_user_id);
  if not exists (select 1 from public.addresses where id = p_address_id and user_id = p_user_id) then
    perform private.fail('NOT_FOUND', 'Address not found');
  end if;
  update public.addresses set is_default = false
   where user_id = p_user_id and is_default and id <> p_address_id;
  update public.addresses set is_default = true where id = p_address_id and not is_default;
end;
$$;

-- Deleting the default makes the most recently added remaining address the default.
create function public.delete_address(p_user_id uuid, p_address_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was_default boolean;
begin
  perform private.customer_lock(p_user_id);
  delete from public.addresses
   where id = p_address_id and user_id = p_user_id
  returning is_default into v_was_default;
  if v_was_default is null then
    perform private.fail('NOT_FOUND', 'Address not found');
  end if;
  if v_was_default then
    update public.addresses set is_default = true
     where id = (select a.id from public.addresses a where a.user_id = p_user_id
                  order by a.created_at desc, a.id desc limit 1);
  end if;
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_staff(), private.is_owner(), private.product_is_visible(uuid)
  to anon, authenticated;
revoke execute on function
  public.cart_set_item(uuid, uuid, integer, boolean),
  public.cart_remove_item(uuid, uuid),
  public.cart_merge(uuid, jsonb),
  public.save_address(uuid, uuid, jsonb, boolean),
  public.set_default_address(uuid, uuid),
  public.delete_address(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.cart_set_item(uuid, uuid, integer, boolean),
  public.cart_remove_item(uuid, uuid),
  public.cart_merge(uuid, jsonb),
  public.save_address(uuid, uuid, jsonb, boolean),
  public.set_default_address(uuid, uuid),
  public.delete_address(uuid, uuid)
  to service_role;

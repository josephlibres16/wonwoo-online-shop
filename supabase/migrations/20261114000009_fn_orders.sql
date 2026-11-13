-- Phase 2 / migration 9: shared helpers and the order transaction functions (architecture §5, §6).
--
-- LOCK ORDER (never deviate): per-customer advisory lock -> orders row -> variant_stock rows by
-- variant_id -> pob_offers rows by id.
--
-- Errors: raised with errcode P0001; HINT carries a stable code (SOLD_OUT, LIMIT_EXCEEDED, ...) that
-- the API maps to its error shape; DETAIL may carry JSON.

-- Helpers --------------------------------------------------------------------------------------
create function private.fail(p_code text, p_message text, p_details jsonb default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'P0001',
    message = p_message,
    hint = p_code,
    detail = coalesce(p_details::text, '');
end;
$$;

create function private.setting_int(p_key text, p_default integer)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce((select (s.value #>> '{}')::integer from public.settings s where s.key = p_key), p_default);
$$;

create function private.setting_bool(p_key text, p_default boolean)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select (s.value #>> '{}')::boolean from public.settings s where s.key = p_key), p_default);
$$;

create function private.setting_text(p_key text)
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(s.value #>> '{}', '') from public.settings s where s.key = p_key;
$$;

create function private.customer_lock(p_user_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('customer:' || p_user_id::text, 0));
$$;

-- Returns the actor's role; fails unless the actor is active staff (or owner when p_owner_only).
create function private.require_staff(p_actor_id uuid, p_owner_only boolean default false)
returns public.user_role
language plpgsql
stable
set search_path = ''
as $$
declare
  v_role public.user_role;
begin
  select p.role into v_role
    from public.profiles p
   where p.id = p_actor_id and not p.is_blocked and p.deleted_at is null;
  if v_role is null or v_role = 'customer' or (p_owner_only and v_role <> 'owner') then
    perform private.fail('FORBIDDEN', 'Staff access required');
  end if;
  return v_role;
end;
$$;

create function private.audit(
  p_actor_id uuid, p_action text, p_entity text, p_entity_id text, p_before jsonb, p_after jsonb
)
returns void
language sql
set search_path = ''
as $$
  insert into public.audit_log (actor_id, actor_role, action, entity, entity_id, before, after)
  values (
    p_actor_id,
    (select p.role from public.profiles p where p.id = p_actor_id),
    p_action, p_entity, p_entity_id, p_before, p_after
  );
$$;

create function private.queue_email(
  p_to text, p_template text, p_payload jsonb, p_dedupe_key text, p_send_after timestamptz default now()
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_to is null or p_to = '' then
    return;
  end if;
  insert into public.email_outbox (to_email, template, payload, dedupe_key, send_after)
  values (p_to, p_template, coalesce(p_payload, '{}'), p_dedupe_key, p_send_after)
  on conflict (dedupe_key) do nothing;
end;
$$;

create function private.customer_email(p_user_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select p.email from public.profiles p where p.id = p_user_id and p.deleted_at is null;
$$;

create function private.log_event(
  p_order_id uuid, p_from public.order_status, p_to public.order_status, p_actor_id uuid, p_note text
)
returns void
language sql
set search_path = ''
as $$
  insert into public.order_events (order_id, from_status, to_status, actor_id, note)
  values (p_order_id, p_from, p_to, p_actor_id, p_note);
$$;

create function private.order_json(p_order public.orders)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_order.id,
    'order_number', p_order.order_number,
    'kind', p_order.kind,
    'batch_id', p_order.batch_id,
    'status', p_order.status,
    'subtotal_centavos', p_order.subtotal_centavos,
    'shipping_fee_centavos', p_order.shipping_fee_centavos,
    'packaging_fee_centavos', p_order.packaging_fee_centavos,
    'total_centavos', p_order.total_centavos,
    'paid_centavos', p_order.paid_centavos,
    'refunded_centavos', p_order.refunded_centavos,
    'balance_centavos', greatest(p_order.total_centavos - p_order.paid_centavos, 0),
    'payment_due_at', p_order.payment_due_at
  );
$$;

-- Releases every unreleased stock hold and POB claim of an order. Caller must hold the order lock.
create function private.release_order_holds(p_order_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform 1
     from public.variant_stock vs
    where vs.variant_id in (
      select h.variant_id
        from public.stock_holds h
        join public.order_items oi on oi.id = h.order_item_id
       where oi.order_id = p_order_id and h.status <> 'released')
    order by vs.variant_id
      for update;

  perform 1
     from public.pob_offers po
    where po.id in (
      select c.pob_offer_id
        from public.pob_claims c
        join public.order_items oi on oi.id = c.order_item_id
       where oi.order_id = p_order_id and c.status = 'held')
    order by po.id
      for update;

  with released as (
    update public.stock_holds h
       set status = 'released', released_at = now()
      from public.order_items oi
     where oi.id = h.order_item_id and oi.order_id = p_order_id and h.status <> 'released'
    returning h.variant_id, h.qty
  ), totals as (
    select variant_id, sum(qty)::integer as qty from released group by variant_id
  )
  update public.variant_stock vs
     set stock_reserved = vs.stock_reserved - t.qty
    from totals t
   where vs.variant_id = t.variant_id;

  with released as (
    update public.pob_claims c
       set status = 'released', released_at = now()
      from public.order_items oi
     where oi.id = c.order_item_id and oi.order_id = p_order_id and c.status = 'held'
    returning c.pob_offer_id, c.qty
  ), totals as (
    select pob_offer_id, sum(qty)::integer as qty from released group by pob_offer_id
  )
  update public.pob_offers po
     set claimed_slots = po.claimed_slots - t.qty
    from totals t
   where po.id = t.pob_offer_id;
end;
$$;

create function private.checkout_summary(p_checkout_id uuid, p_replayed boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'checkout_id', p_checkout_id,
    'replayed', p_replayed,
    'orders', coalesce((
      select jsonb_agg(
               private.order_json(o) || jsonb_build_object(
                 'items', (
                   select jsonb_agg(jsonb_build_object(
                            'variant_id', oi.variant_id,
                            'sku', oi.sku,
                            'product_name', oi.product_name,
                            'variant_name', oi.variant_name,
                            'unit_price_centavos', oi.unit_price_centavos,
                            'qty', oi.qty,
                            'pob_qty', oi.pob_qty)
                          order by oi.created_at, oi.id)
                     from public.order_items oi
                    where oi.order_id = o.id))
               order by o.kind, o.order_number)
        from public.orders o
       where o.checkout_id = p_checkout_id), '[]'::jsonb)
  );
$$;

-- place_order ----------------------------------------------------------------------------------
create function public.place_order(
  p_user_id uuid,
  p_idempotency_key text,
  p_address jsonb,
  p_courier_id uuid,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_courier public.couriers;
  v_checkout_id uuid;
  v_packaging integer;
  v_due timestamptz;
  v_line record;
  v_group record;
  v_offer record;
  v_order_id uuid;
  v_item_id uuid;
  v_subtotal integer;
  v_prior integer;
  v_give integer;
begin
  if p_user_id is null then
    perform private.fail('UNAUTHENTICATED', 'Not signed in');
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 200 then
    perform private.fail('INVALID_IDEMPOTENCY_KEY', 'Idempotency key must be 8 to 200 characters');
  end if;

  -- 1. Serialise this customer's checkouts (makes the per-customer limit airtight).
  perform private.customer_lock(p_user_id);

  -- 2. Idempotent replay.
  select c.id into v_checkout_id
    from public.checkouts c
   where c.user_id = p_user_id and c.idempotency_key = p_idempotency_key;
  if found then
    return private.checkout_summary(v_checkout_id, true);
  end if;

  select * into v_profile from public.profiles where id = p_user_id;
  if not found or v_profile.deleted_at is not null then
    perform private.fail('NOT_FOUND', 'Account not found');
  end if;
  if v_profile.is_blocked then
    perform private.fail('ACCOUNT_BLOCKED', 'This account cannot place orders');
  end if;
  if private.setting_bool('store_closed', false) then
    perform private.fail('STORE_CLOSED', 'The store is not taking orders right now');
  end if;

  if p_address is null or jsonb_typeof(p_address) <> 'object' or not (p_address ?& array[
       'recipient_name', 'mobile', 'region_code', 'region_name', 'city_code', 'city_name',
       'barangay_code', 'barangay_name', 'street_line']) then
    perform private.fail('INVALID_ADDRESS', 'Shipping address is incomplete');
  end if;

  select * into v_courier from public.couriers where id = p_courier_id and is_active;
  if not found then
    perform private.fail('INVALID_COURIER', 'Choose an available courier');
  end if;

  if not exists (select 1 from public.cart_items where user_id = p_user_id) then
    perform private.fail('CART_EMPTY', 'Your cart is empty');
  end if;

  -- 3-4. Read the cart and reject anything that cannot be ordered right now.
  for v_line in
    select v.sku, v.is_active, p.name as product_name, p.status, p.publish_at, p.opens_at, p.type,
           b.status as batch_status, b.cutoff_at
      from public.cart_items c
      join public.product_variants v on v.id = c.variant_id
      join public.products p on p.id = v.product_id
      left join public.preorder_batches b on b.id = p.batch_id
     where c.user_id = p_user_id
  loop
    if not v_line.is_active or v_line.status <> 'published' or v_line.publish_at > now() then
      perform private.fail('ITEM_UNAVAILABLE',
        format('%s is no longer available', v_line.product_name), jsonb_build_object('sku', v_line.sku));
    end if;
    if v_line.opens_at > now() then
      perform private.fail('NOT_YET_OPEN',
        format('%s is not open for orders yet', v_line.product_name), jsonb_build_object('sku', v_line.sku));
    end if;
    if v_line.type = 'preorder' and (v_line.batch_status <> 'open' or v_line.cutoff_at <= now()) then
      perform private.fail('PAST_CUTOFF',
        format('The pre-order for %s has closed', v_line.product_name), jsonb_build_object('sku', v_line.sku));
    end if;
  end loop;

  -- 5. Per-customer limit across every order that is not cancelled or refunded, plus this cart (A9).
  for v_line in
    select p.id, p.name, p.per_customer_limit, sum(c.qty)::integer as cart_qty
      from public.cart_items c
      join public.product_variants v on v.id = c.variant_id
      join public.products p on p.id = v.product_id
     where c.user_id = p_user_id and p.per_customer_limit is not null
     group by p.id, p.name, p.per_customer_limit
  loop
    select coalesce(sum(oi.qty), 0)::integer into v_prior
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where o.user_id = p_user_id
       and oi.product_id = v_line.id
       and o.status not in ('cancelled', 'refunded');
    if v_prior + v_line.cart_qty > v_line.per_customer_limit then
      perform private.fail('LIMIT_EXCEEDED',
        format('%s is limited to %s per customer', v_line.name, v_line.per_customer_limit),
        jsonb_build_object('product_id', v_line.id, 'limit', v_line.per_customer_limit,
                           'already_ordered', v_prior, 'in_cart', v_line.cart_qty));
    end if;
  end loop;

  -- 6. Lock stock rows in variant_id order, then reserve.
  perform 1
     from public.variant_stock vs
    where vs.variant_id in (select c.variant_id from public.cart_items c where c.user_id = p_user_id)
    order by vs.variant_id
      for update;

  for v_line in
    select c.variant_id, c.qty, v.sku, p.name as product_name,
           vs.variant_id as stock_row, vs.stock_total, vs.stock_reserved
      from public.cart_items c
      join public.product_variants v on v.id = c.variant_id
      join public.products p on p.id = v.product_id
      left join public.variant_stock vs on vs.variant_id = c.variant_id
     where c.user_id = p_user_id
     order by c.variant_id
  loop
    if v_line.stock_row is null
       or (v_line.stock_total is not null and v_line.stock_reserved + v_line.qty > v_line.stock_total) then
      perform private.fail('SOLD_OUT',
        format('%s (%s) is sold out or has fewer than %s left', v_line.product_name, v_line.sku, v_line.qty),
        jsonb_build_object('sku', v_line.sku,
                           'available', greatest(coalesce(v_line.stock_total - v_line.stock_reserved, 0), 0)));
    end if;
    update public.variant_stock
       set stock_reserved = stock_reserved + v_line.qty
     where variant_id = v_line.variant_id;
  end loop;

  -- 7. Lock POB offers in id order (allocated per line below).
  perform 1
     from public.pob_offers po
    where po.is_active
      and po.product_id in (
        select v.product_id
          from public.cart_items c
          join public.product_variants v on v.id = c.variant_id
         where c.user_id = p_user_id)
    order by po.id
      for update;

  -- 8. Split into orders: one for on-hand items, one per pre-order batch.
  insert into public.checkouts (user_id, idempotency_key)
  values (p_user_id, p_idempotency_key)
  returning id into v_checkout_id;

  v_packaging := private.setting_int('packaging_fee_centavos', 0);
  v_due := now() + make_interval(hours => private.setting_int('payment_deadline_hours', 24));

  for v_group in
    select distinct p.type, case when p.type = 'preorder' then p.batch_id end as batch_id
      from public.cart_items c
      join public.product_variants v on v.id = c.variant_id
      join public.products p on p.id = v.product_id
     where c.user_id = p_user_id
     order by 1, 2
  loop
    -- Subtotal is set from the inserted line snapshots below, so it always equals their sum.
    insert into public.orders (
      user_id, checkout_id, kind, batch_id, status,
      subtotal_centavos, shipping_fee_centavos, packaging_fee_centavos, total_centavos,
      payment_due_at, shipping_address, courier_id, courier_name, customer_note, updated_by
    ) values (
      p_user_id, v_checkout_id, v_group.type, v_group.batch_id, 'awaiting_payment',
      0, v_courier.fee_centavos, v_packaging, v_courier.fee_centavos + v_packaging,
      v_due, p_address, v_courier.id, v_courier.name, nullif(btrim(p_note), ''), p_user_id
    )
    returning id into v_order_id;

    for v_line in
      select c.variant_id, c.qty, v.name as variant_name, v.sku, v.price_centavos,
             p.id as product_id, p.name as product_name
        from public.cart_items c
        join public.product_variants v on v.id = c.variant_id
        join public.products p on p.id = v.product_id
       where c.user_id = p_user_id
         and p.type = v_group.type
         and (case when p.type = 'preorder' then p.batch_id end) is not distinct from v_group.batch_id
       order by p.name, v.sort, v.id
    loop
      insert into public.order_items (
        order_id, variant_id, product_id, product_name, variant_name, sku, unit_price_centavos, qty
      ) values (
        v_order_id, v_line.variant_id, v_line.product_id, v_line.product_name, v_line.variant_name,
        v_line.sku, v_line.price_centavos, v_line.qty
      )
      returning id into v_item_id;

      insert into public.stock_holds (order_item_id, variant_id, qty)
      values (v_item_id, v_line.variant_id, v_line.qty);

      -- POB: as many slots as remain, up to the line quantity. Running out never fails the order.
      select po.id, po.total_slots - po.claimed_slots as remaining into v_offer
        from public.pob_offers po
       where po.product_id = v_line.product_id and po.is_active;
      if found and v_offer.remaining > 0 then
        v_give := least(v_offer.remaining, v_line.qty);
        update public.pob_offers set claimed_slots = claimed_slots + v_give where id = v_offer.id;
        update public.order_items set pob_qty = v_give where id = v_item_id;
        insert into public.pob_claims (order_item_id, pob_offer_id, qty)
        values (v_item_id, v_offer.id, v_give);
      end if;
    end loop;

    select sum(oi.qty * oi.unit_price_centavos)::integer into v_subtotal
      from public.order_items oi where oi.order_id = v_order_id;
    update public.orders
       set subtotal_centavos = v_subtotal,
           total_centavos = v_subtotal + shipping_fee_centavos + packaging_fee_centavos
     where id = v_order_id;

    perform private.log_event(v_order_id, null, 'awaiting_payment', p_user_id, 'Order placed');
    perform private.queue_email(
      v_profile.email, 'order_placed',
      jsonb_build_object('order_id', v_order_id),
      'order_placed:' || v_order_id);
  end loop;

  -- 9. Empty the cart.
  delete from public.cart_items where user_id = p_user_id;

  return private.checkout_summary(v_checkout_id, false);
end;
$$;

-- cancel ---------------------------------------------------------------------------------------
-- Core cancel. Caller has locked the order and checked permissions. p_actor_id null = system.
create function private.cancel_order_core(p_order public.orders, p_actor_id uuid, p_reason text)
returns public.orders
language plpgsql
set search_path = ''
as $$
declare
  v_after public.orders;
begin
  perform private.release_order_holds(p_order.id);

  update public.orders
     set status = 'cancelled',
         cancelled_at = now(),
         cancel_reason = p_reason,
         cancelled_unpaid = (p_actor_id is null),
         payment_due_at = null,
         updated_by = p_actor_id
   where id = p_order.id
  returning * into v_after;

  perform private.log_event(p_order.id, p_order.status, 'cancelled', p_actor_id, p_reason);
  perform private.queue_email(
    private.customer_email(p_order.user_id), 'order_cancelled',
    jsonb_build_object('order_id', p_order.id, 'reason', p_reason),
    'order_cancelled:' || p_order.id || ':' || extract(epoch from v_after.cancelled_at)::bigint);
  return v_after;
end;
$$;

create function public.cancel_order(p_actor_id uuid, p_order_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_after public.orders;
  v_role public.user_role;
  v_is_staff boolean;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.fail('NOT_FOUND', 'Order not found');
  end if;

  select p.role into v_role
    from public.profiles p
   where p.id = p_actor_id and not p.is_blocked and p.deleted_at is null;
  v_is_staff := v_role in ('staff', 'owner');

  if p_actor_id is null or v_role is null then
    perform private.fail('FORBIDDEN', 'Not allowed');
  end if;
  if not v_is_staff and v_order.user_id <> p_actor_id then
    perform private.fail('NOT_FOUND', 'Order not found');
  end if;

  if v_order.status not in ('awaiting_payment', 'receipt_rejected') then
    perform private.fail('INVALID_TRANSITION',
      format('An order in %s cannot be cancelled', v_order.status));
  end if;
  -- A5: customers can cancel only unpaid orders; staff can cancel part-paid ones (then refund).
  if not v_is_staff and v_order.paid_centavos > 0 then
    perform private.fail('ORDER_PART_PAID', 'This order has a payment on it; contact the shop to cancel');
  end if;

  v_after := private.cancel_order_core(
    v_order, p_actor_id,
    coalesce(nullif(btrim(p_reason), ''), case when v_is_staff then 'Cancelled by the shop' else 'Cancelled by customer' end));

  if v_is_staff then
    perform private.audit(p_actor_id, 'order.cancel', 'orders', v_order.id::text,
                          private.order_json(v_order), private.order_json(v_after));
  end if;

  return private.order_json(v_after);
end;
$$;

-- set_order_status: the fulfilment part of the state machine (§5). Payment, cancel, refund and
-- reinstate transitions have their own functions and are rejected here.
create function public.set_order_status(
  p_actor_id uuid,
  p_order_id uuid,
  p_to_status public.order_status,
  p_note text default null,
  p_courier_id uuid default null,
  p_tracking_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_after public.orders;
  v_role public.user_role;
  v_is_staff boolean;
  v_courier public.couriers;
  v_ok boolean;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.fail('NOT_FOUND', 'Order not found');
  end if;

  select p.role into v_role
    from public.profiles p
   where p.id = p_actor_id and not p.is_blocked and p.deleted_at is null;
  v_is_staff := coalesce(v_role in ('staff', 'owner'), false);

  -- Customers may only confirm receipt of their own shipped order.
  if not v_is_staff then
    if v_role is null or v_order.user_id <> p_actor_id then
      perform private.fail('NOT_FOUND', 'Order not found');
    end if;
    if not (v_order.status = 'shipped' and p_to_status = 'delivered') then
      perform private.fail('FORBIDDEN', 'Not allowed');
    end if;
  end if;

  v_ok := case
    when v_order.status = 'processing' and p_to_status = 'arrived_ph' then v_order.kind = 'preorder'
    when v_order.status = 'processing' and p_to_status = 'packed' then v_order.kind = 'onhand'
    when v_order.status = 'arrived_ph' and p_to_status = 'packed' then true
    when v_order.status = 'packed' and p_to_status = 'shipped' then true
    when v_order.status = 'shipped' and p_to_status = 'delivered' then true
    else false
  end;
  if not v_ok then
    perform private.fail('INVALID_TRANSITION',
      format('Cannot move an order from %s to %s', v_order.status, p_to_status));
  end if;

  if p_to_status = 'shipped' then
    if nullif(btrim(p_tracking_number), '') is null then
      perform private.fail('TRACKING_REQUIRED', 'A tracking number is required to mark as shipped');
    end if;
    if p_courier_id is not null then
      select * into v_courier from public.couriers where id = p_courier_id;
      if not found then
        perform private.fail('INVALID_COURIER', 'Courier not found');
      end if;
    elsif v_order.courier_id is null then
      perform private.fail('COURIER_REQUIRED', 'Choose the courier');
    end if;
  end if;

  update public.orders
     set status = p_to_status,
         courier_id = case when p_to_status = 'shipped' then coalesce(v_courier.id, courier_id) else courier_id end,
         courier_name = case when p_to_status = 'shipped' then coalesce(v_courier.name, courier_name) else courier_name end,
         tracking_number = case when p_to_status = 'shipped' then btrim(p_tracking_number) else tracking_number end,
         shipped_at = case when p_to_status = 'shipped' then now() else shipped_at end,
         delivered_at = case when p_to_status = 'delivered' then now() else delivered_at end,
         updated_by = p_actor_id
   where id = v_order.id
  returning * into v_after;

  perform private.log_event(v_order.id, v_order.status, p_to_status, p_actor_id, nullif(btrim(p_note), ''));

  if v_is_staff then
    perform private.audit(p_actor_id, 'order.status', 'orders', v_order.id::text,
                          private.order_json(v_order), private.order_json(v_after)
                            || jsonb_build_object('tracking_number', v_after.tracking_number));
  end if;

  if p_to_status in ('arrived_ph', 'shipped') then
    perform private.queue_email(
      private.customer_email(v_order.user_id),
      case p_to_status when 'arrived_ph' then 'order_arrived' else 'order_shipped' end,
      jsonb_build_object('order_id', v_order.id),
      'order_' || p_to_status || ':' || v_order.id);
  end if;

  return private.order_json(v_after);
end;
$$;

-- mark_batch_arrived: every processing order in the batch -> arrived_ph, one event and email each.
create function public.mark_batch_arrived(p_staff_id uuid, p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.preorder_batches;
  v_order public.orders;
  v_count integer := 0;
begin
  perform private.require_staff(p_staff_id);

  select * into v_batch from public.preorder_batches where id = p_batch_id for update;
  if not found then
    perform private.fail('NOT_FOUND', 'Batch not found');
  end if;
  if v_batch.status = 'open' and v_batch.cutoff_at > now() then
    perform private.fail('BATCH_STILL_OPEN', 'Close the batch before marking it arrived');
  end if;

  update public.preorder_batches
     set status = 'arrived', arrived_at = coalesce(arrived_at, now()), updated_by = p_staff_id
   where id = p_batch_id;

  for v_order in
    select * from public.orders
     where batch_id = p_batch_id and status = 'processing'
     order by id
       for update
  loop
    update public.orders set status = 'arrived_ph', updated_by = p_staff_id where id = v_order.id;
    perform private.log_event(v_order.id, 'processing', 'arrived_ph', p_staff_id, 'Batch arrived in PH');
    perform private.queue_email(
      private.customer_email(v_order.user_id), 'order_arrived',
      jsonb_build_object('order_id', v_order.id),
      'order_arrived_ph:' || v_order.id);
    v_count := v_count + 1;
  end loop;

  perform private.audit(p_staff_id, 'batch.arrived', 'preorder_batches', p_batch_id::text,
                        null, jsonb_build_object('orders_moved', v_count));

  return jsonb_build_object('batch_id', p_batch_id, 'orders_moved', v_count);
end;
$$;

-- reinstate_order (A6): a cancelled order that has a late receipt waiting, or money already
-- approved on it, comes back if its stock can be held again and the customer's limit still allows
-- it. POB slots are re-claimed where they remain. New status: processing when fully paid,
-- under_review when a receipt is pending, otherwise awaiting_payment with a fresh deadline.
create function public.reinstate_order(p_staff_id uuid, p_order_id uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_after public.orders;
  v_line record;
  v_remaining integer;
  v_give integer;
  v_user uuid;
  v_pending boolean;
  v_to public.order_status;
begin
  perform private.require_staff(p_staff_id);

  -- Lock order: customer lock, then the order row.
  select o.user_id into v_user from public.orders o where o.id = p_order_id;
  if not found then
    perform private.fail('NOT_FOUND', 'Order not found');
  end if;
  perform private.customer_lock(v_user);

  select * into v_order from public.orders where id = p_order_id for update;
  v_pending := exists (select 1 from public.payments where order_id = v_order.id and status = 'pending');
  if v_order.status <> 'cancelled' or v_order.refunded_centavos > 0 then
    perform private.fail('INVALID_TRANSITION', 'Only a cancelled, unrefunded order can be reinstated');
  end if;
  if not v_pending and v_order.paid_centavos = 0 then
    perform private.fail('NO_PENDING_PAYMENT', 'Reinstate only when a late payment has arrived');
  end if;

  -- Per-customer limit (A9): the customer may have ordered more since this was cancelled.
  for v_line in
    select p.id, p.name, p.per_customer_limit, sum(oi.qty)::integer as qty
      from public.order_items oi
      join public.products p on p.id = oi.product_id
     where oi.order_id = v_order.id and p.per_customer_limit is not null
     group by p.id, p.name, p.per_customer_limit
  loop
    if v_line.qty + (
         select coalesce(sum(oi2.qty), 0)::integer
           from public.order_items oi2
           join public.orders o2 on o2.id = oi2.order_id
          where o2.user_id = v_order.user_id and oi2.product_id = v_line.id
            and o2.id <> v_order.id and o2.status not in ('cancelled', 'refunded')
       ) > v_line.per_customer_limit then
      perform private.fail('LIMIT_EXCEEDED',
        format('Reinstating would put the customer over the limit for %s', v_line.name),
        jsonb_build_object('product_id', v_line.id, 'limit', v_line.per_customer_limit));
    end if;
  end loop;

  -- Lock stock rows in variant_id order, then POB offers in id order.
  perform 1
     from public.variant_stock vs
    where vs.variant_id in (select oi.variant_id from public.order_items oi where oi.order_id = v_order.id)
    order by vs.variant_id
      for update;
  perform 1
     from public.pob_offers po
    where po.id in (
      select c.pob_offer_id from public.pob_claims c
        join public.order_items oi on oi.id = c.order_item_id
       where oi.order_id = v_order.id)
    order by po.id
      for update;

  for v_line in
    select h.id as hold_id, h.variant_id, h.qty, oi.sku, vs.stock_total, vs.stock_reserved
      from public.stock_holds h
      join public.order_items oi on oi.id = h.order_item_id
      join public.variant_stock vs on vs.variant_id = h.variant_id
     where oi.order_id = v_order.id and h.status = 'released'
     order by h.variant_id
  loop
    if v_line.stock_total is not null and v_line.stock_reserved + v_line.qty > v_line.stock_total then
      perform private.fail('SOLD_OUT',
        format('%s no longer has enough stock to reinstate this order', v_line.sku),
        jsonb_build_object('sku', v_line.sku));
    end if;
    update public.variant_stock set stock_reserved = stock_reserved + v_line.qty where variant_id = v_line.variant_id;
    update public.stock_holds set status = 'held', released_at = null where id = v_line.hold_id;
  end loop;

  for v_line in
    select c.id as claim_id, c.pob_offer_id, oi.id as item_id, oi.pob_qty
      from public.pob_claims c
      join public.order_items oi on oi.id = c.order_item_id
     where oi.order_id = v_order.id and c.status = 'released'
     order by c.pob_offer_id
  loop
    select po.total_slots - po.claimed_slots into v_remaining
      from public.pob_offers po where po.id = v_line.pob_offer_id and po.is_active;
    v_give := least(coalesce(v_remaining, 0), v_line.pob_qty);
    if v_give > 0 then
      update public.pob_offers set claimed_slots = claimed_slots + v_give where id = v_line.pob_offer_id;
      update public.pob_claims set status = 'held', released_at = null, qty = v_give where id = v_line.claim_id;
    end if;
    update public.order_items set pob_qty = v_give where id = v_line.item_id;
  end loop;

  v_to := case
    when v_order.paid_centavos >= v_order.total_centavos then 'processing'
    when v_pending then 'under_review'
    else 'awaiting_payment'
  end;
  if v_to = 'processing' then
    -- private.commit_order_holds is defined in the next migration (resolved at call time).
    perform private.commit_order_holds(v_order.id);
  end if;

  update public.orders
     set status = v_to,
         cancelled_at = null,
         cancel_reason = null,
         cancelled_unpaid = false,
         paid_at = case when v_to = 'processing' then coalesce(paid_at, now()) else paid_at end,
         payment_due_at = case when v_to = 'awaiting_payment'
           then now() + make_interval(hours => private.setting_int('payment_deadline_hours', 24)) end,
         updated_by = p_staff_id
   where id = v_order.id
  returning * into v_after;

  perform private.log_event(v_order.id, 'cancelled', v_to, p_staff_id,
                            coalesce(nullif(btrim(p_note), ''), 'Order reinstated after a late payment'));
  perform private.audit(p_staff_id, 'order.reinstate', 'orders', v_order.id::text,
                        private.order_json(v_order), private.order_json(v_after));

  return private.order_json(v_after);
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_staff(), private.is_owner(), private.product_is_visible(uuid)
  to anon, authenticated;
revoke execute on function
  public.place_order(uuid, text, jsonb, uuid, text),
  public.cancel_order(uuid, uuid, text),
  public.set_order_status(uuid, uuid, public.order_status, text, uuid, text),
  public.mark_batch_arrived(uuid, uuid),
  public.reinstate_order(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.place_order(uuid, text, jsonb, uuid, text),
  public.cancel_order(uuid, uuid, text),
  public.set_order_status(uuid, uuid, public.order_status, text, uuid, text),
  public.mark_batch_arrived(uuid, uuid),
  public.reinstate_order(uuid, uuid, text)
  to service_role;

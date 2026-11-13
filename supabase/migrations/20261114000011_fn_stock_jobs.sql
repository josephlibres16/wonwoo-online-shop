-- Phase 2 / migration 11: set_stock and the scheduled jobs (architecture §6).

-- set_stock: refuses a total below what is already reserved. null total = no cap (pre-orders).
-- The audit trigger on variant_stock records the change (actor = updated_by).
create function public.set_stock(
  p_staff_id uuid,
  p_variant_id uuid,
  p_stock_total integer,
  p_low_stock_threshold integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stock public.variant_stock;
begin
  perform private.require_staff(p_staff_id);

  select * into v_stock from public.variant_stock where variant_id = p_variant_id for update;
  if not found then
    perform private.fail('NOT_FOUND', 'Version not found');
  end if;
  if p_stock_total is not null and p_stock_total < 0 then
    perform private.fail('INVALID_STOCK', 'Stock cannot be negative');
  end if;
  if p_stock_total is not null and p_stock_total < v_stock.stock_reserved then
    perform private.fail('STOCK_BELOW_RESERVED',
      format('%s units are already held by orders; stock cannot go below that', v_stock.stock_reserved),
      jsonb_build_object('stock_reserved', v_stock.stock_reserved));
  end if;
  if p_low_stock_threshold is not null and p_low_stock_threshold < 0 then
    perform private.fail('INVALID_STOCK', 'Low-stock threshold cannot be negative');
  end if;

  update public.variant_stock
     set stock_total = p_stock_total,
         low_stock_threshold = coalesce(p_low_stock_threshold, low_stock_threshold),
         updated_by = p_staff_id
   where variant_id = p_variant_id
  returning * into v_stock;

  return jsonb_build_object(
    'variant_id', v_stock.variant_id,
    'stock_total', v_stock.stock_total,
    'stock_reserved', v_stock.stock_reserved,
    'low_stock_threshold', v_stock.low_stock_threshold);
end;
$$;

-- expire_unpaid_orders: pg_cron, every 5 minutes. Cancels orders past their deadline with nothing
-- paid and no receipt waiting (A4, A5). skip locked: an order being reviewed right now is left
-- alone and picked up next run if still unpaid.
create function public.expire_unpaid_orders(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_ids uuid[];
  v_count integer := 0;
begin
  -- 1. Lock the batch of orders (orders before stock, per the lock order).
  select array_agg(s.id) into v_ids
    from (
      select o.id
        from public.orders o
       where o.status in ('awaiting_payment', 'receipt_rejected')
         and o.payment_due_at < now()
         and o.paid_centavos = 0
         and not exists (select 1 from public.payments p where p.order_id = o.id and p.status = 'pending')
       order by o.payment_due_at
       limit p_limit
         for update of o skip locked
    ) s;
  if v_ids is null then
    return 0;
  end if;

  -- 2. Lock every stock row, then every POB row, the whole batch needs, each in id order. Locking
  -- per order instead would interleave ids across orders and can deadlock with place_order.
  perform 1
     from public.variant_stock vs
    where vs.variant_id in (
      select h.variant_id from public.stock_holds h
        join public.order_items oi on oi.id = h.order_item_id
       where oi.order_id = any (v_ids) and h.status <> 'released')
    order by vs.variant_id
      for update;
  perform 1
     from public.pob_offers po
    where po.id in (
      select c.pob_offer_id from public.pob_claims c
        join public.order_items oi on oi.id = c.order_item_id
       where oi.order_id = any (v_ids) and c.status = 'held')
    order by po.id
      for update;

  -- 3. Cancel each (release_order_holds re-locks rows this transaction already holds).
  for v_order in
    select o.* from public.orders o where o.id = any (v_ids) order by o.payment_due_at
  loop
    -- Re-check after the lock (a concurrent transaction may have changed the order).
    if v_order.status in ('awaiting_payment', 'receipt_rejected')
       and v_order.payment_due_at < now()
       and v_order.paid_centavos = 0
       and not exists (select 1 from public.payments p where p.order_id = v_order.id and p.status = 'pending') then
      perform private.cancel_order_core(v_order, null, 'Not paid by the deadline');
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- queue_payment_reminders: pg_cron, every 15 minutes. One reminder per order and deadline
-- (a fresh deadline after a rejection gets its own reminder), enforced by email_outbox.dedupe_key.
create function public.queue_payment_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.email_outbox (to_email, template, payload, dedupe_key)
  select p.email,
         'payment_reminder',
         jsonb_build_object('order_id', o.id, 'payment_due_at', o.payment_due_at,
                            'balance_centavos', o.total_centavos - o.paid_centavos),
         'payment_reminder:' || o.id || ':' || extract(epoch from o.payment_due_at)::bigint
    from public.orders o
    join public.profiles p on p.id = o.user_id
   where o.status in ('awaiting_payment', 'receipt_rejected')
     and o.payment_due_at > now()
     and o.payment_due_at <= now() + make_interval(hours => private.setting_int('reminder_hours_before', 12))
     and p.email is not null
     and p.deleted_at is null
  on conflict (dedupe_key) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_staff(), private.is_owner(), private.product_is_visible(uuid)
  to anon, authenticated;
revoke execute on function
  public.set_stock(uuid, uuid, integer, integer),
  public.expire_unpaid_orders(integer),
  public.queue_payment_reminders()
  from public, anon, authenticated;
grant execute on function
  public.set_stock(uuid, uuid, integer, integer),
  public.expire_unpaid_orders(integer),
  public.queue_payment_reminders()
  to service_role;

-- Phase 13 / migration 24: record_refund is idempotent (security review M1).
--
-- A double click or a retried request used to record the same refund twice. Two halves of what was
-- paid then added up to a full refund: the order moved to `refunded` and its stock was released,
-- with no way back (refunds are never deleted). The admin form now sends one key per form; the same
-- key on the same order returns the refund that was already recorded.

alter table public.refunds
  add column idempotency_key text check (idempotency_key is null or length(idempotency_key) between 8 and 200);
create unique index refunds_order_key_idx on public.refunds (order_id, idempotency_key)
  where idempotency_key is not null;

drop function public.record_refund(uuid, uuid, integer, text, text, text);

create function public.record_refund(
  p_staff_id uuid,
  p_order_id uuid,
  p_amount_centavos integer,
  p_method text,
  p_reference_number text,
  p_reason text,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_after public.orders;
  v_refund_id uuid;
  v_refunded integer;
  v_to public.order_status;
begin
  perform private.require_staff(p_staff_id);

  -- The order lock also serialises two requests that carry the same key.
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.fail('NOT_FOUND', 'Order not found');
  end if;

  if p_idempotency_key is not null then
    select r.id into v_refund_id
      from public.refunds r
     where r.order_id = v_order.id and r.idempotency_key = p_idempotency_key;
    if found then
      return jsonb_build_object('refund_id', v_refund_id, 'order', private.order_json(v_order), 'replayed', true);
    end if;
  end if;

  if p_amount_centavos is null or p_amount_centavos <= 0 then
    perform private.fail('INVALID_AMOUNT', 'Enter the refund amount');
  end if;
  if nullif(btrim(p_method), '') is null or nullif(btrim(p_reason), '') is null then
    perform private.fail('INVALID_REFUND', 'Method and reason are required');
  end if;
  -- Refunds only on paid or cancelled orders: refunding part of an unpaid order's money would let a
  -- later payment push it to processing with less money actually kept. Cancel it first.
  if v_order.status not in ('processing', 'arrived_ph', 'packed', 'shipped', 'delivered', 'cancelled', 'refunded') then
    perform private.fail('REFUND_NOT_ALLOWED', 'Cancel the order before refunding a part payment');
  end if;

  v_refunded := v_order.refunded_centavos + p_amount_centavos;
  if v_refunded > v_order.paid_centavos then
    perform private.fail('REFUND_EXCEEDS_PAID', 'Refunds cannot exceed the amount paid',
      jsonb_build_object('paid_centavos', v_order.paid_centavos,
                         'already_refunded_centavos', v_order.refunded_centavos));
  end if;

  insert into public.refunds (order_id, amount_centavos, method, reference_number, reason, created_by, idempotency_key)
  values (v_order.id, p_amount_centavos, btrim(p_method), nullif(btrim(p_reference_number), ''),
          btrim(p_reason), p_staff_id, p_idempotency_key)
  returning id into v_refund_id;

  v_to := v_order.status;
  if v_refunded >= v_order.paid_centavos and v_order.status in ('processing', 'arrived_ph', 'packed') then
    v_to := 'refunded';
    perform private.release_order_holds(v_order.id);
  end if;

  update public.orders
     set refunded_centavos = v_refunded, status = v_to, updated_by = p_staff_id
   where id = v_order.id
  returning * into v_after;

  if v_to <> v_order.status then
    perform private.log_event(v_order.id, v_order.status, v_to, p_staff_id, 'Order refunded');
  end if;

  perform private.audit(
    p_staff_id, 'order.refund', 'refunds', v_refund_id::text,
    private.order_json(v_order),
    private.order_json(v_after) || jsonb_build_object(
      'refund_amount_centavos', p_amount_centavos, 'method', btrim(p_method), 'reason', btrim(p_reason)));

  perform private.queue_email(
    private.customer_email(v_order.user_id), 'refund_recorded',
    jsonb_build_object('order_id', v_order.id, 'refund_id', v_refund_id,
                       'amount_centavos', p_amount_centavos, 'method', btrim(p_method),
                       'reference_number', nullif(btrim(p_reference_number), '')),
    'refund_recorded:' || v_refund_id);

  return jsonb_build_object('refund_id', v_refund_id, 'order', private.order_json(v_after), 'replayed', false);
end;
$$;

revoke execute on function public.record_refund(uuid, uuid, integer, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_refund(uuid, uuid, integer, text, text, text, text)
  to service_role;

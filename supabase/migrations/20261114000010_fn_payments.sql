-- Phase 2 / migration 10: payment and refund transaction functions (architecture §5, §6; A1, A2, A4, A6).

-- Holds become committed once an order is fully paid (stock stays reserved; it is now sold).
create function private.commit_order_holds(p_order_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.stock_holds h
     set status = 'committed'
    from public.order_items oi
   where oi.id = h.order_item_id and oi.order_id = p_order_id and h.status = 'held';
$$;

-- submit_payment -------------------------------------------------------------------------------
-- The API has already checked the stored file (real type, size) and computed its fingerprints.
create function public.submit_payment(
  p_user_id uuid,
  p_order_id uuid,
  p_declared_amount_centavos integer,
  p_reference_number text,
  p_transferred_on date,
  p_bank_account_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes integer,
  p_sha256 text,
  p_phash bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_after public.orders;
  v_profile public.profiles;
  v_bank public.bank_accounts;
  v_payment_id uuid;
  v_receipt_id uuid;
  v_ref_norm text;
  v_reused uuid;
  v_duplicate uuid;
  v_late boolean;
  v_diff integer;
  v_moves boolean;
  v_late_days integer;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.user_id is distinct from p_user_id then
    perform private.fail('NOT_FOUND', 'Order not found');
  end if;

  select * into v_profile from public.profiles where id = p_user_id;
  if v_profile.is_blocked or v_profile.deleted_at is not null then
    perform private.fail('ACCOUNT_BLOCKED', 'This account cannot upload payments');
  end if;

  if p_declared_amount_centavos is null or p_declared_amount_centavos <= 0 then
    perform private.fail('INVALID_AMOUNT', 'Enter the amount you sent');
  end if;
  if nullif(btrim(p_reference_number), '') is null then
    perform private.fail('REFERENCE_REQUIRED', 'Enter the reference number');
  end if;
  if p_transferred_on is null or p_transferred_on > (now() at time zone 'Asia/Manila')::date then
    perform private.fail('INVALID_DATE', 'Enter the date of the transfer');
  end if;
  if p_storage_path is null or p_storage_path not like p_order_id::text || '/%' then
    perform private.fail('INVALID_RECEIPT', 'Receipt upload not found for this order');
  end if;
  if exists (select 1 from public.receipts where storage_path = p_storage_path) then
    perform private.fail('RECEIPT_ALREADY_USED', 'This upload has already been submitted');
  end if;

  select * into v_bank from public.bank_accounts where id = p_bank_account_id and is_active;
  if not found then
    perform private.fail('INVALID_BANK_ACCOUNT', 'Choose the account you paid into');
  end if;

  -- Which states take a payment (§6): unpaid, rejected, any paid state (top-up), or cancelled for
  -- non-payment within late_upload_days (A6).
  v_late_days := private.setting_int('late_upload_days', 7);
  if v_order.status = 'refunded' then
    perform private.fail('ORDER_CLOSED', 'This order has been refunded');
  elsif v_order.status = 'cancelled' then
    if not v_order.cancelled_unpaid then
      perform private.fail('ORDER_CANCELLED', 'This order was cancelled and cannot take a payment');
    end if;
    if v_order.paid_centavos > 0 or v_order.cancelled_at < now() - make_interval(days => v_late_days) then
      perform private.fail('LATE_WINDOW_PASSED', 'This order was cancelled and can no longer take a payment');
    end if;
  end if;

  v_moves := v_order.status in ('awaiting_payment', 'receipt_rejected');
  v_late := v_order.status = 'cancelled' or (v_order.payment_due_at is not null and now() > v_order.payment_due_at);
  v_diff := p_declared_amount_centavos - greatest(v_order.total_centavos - v_order.paid_centavos, 0);
  v_ref_norm := upper(regexp_replace(p_reference_number, '[^A-Za-z0-9]', '', 'g'));

  -- Reference used before. A re-upload for the same order after a rejection is not counted.
  select p.id into v_reused
    from public.payments p
   where p.reference_norm = v_ref_norm
     and not (p.order_id = v_order.id and p.status = 'rejected')
   order by p.created_at
   limit 1;

  -- Same receipt before: exact file match, or a look-alike image (perceptual hash within 8 bits).
  select r.id into v_duplicate
    from public.receipts r
    join public.payments p on p.id = r.payment_id
   where not (p.order_id = v_order.id and p.status = 'rejected')
     and (r.sha256 = p_sha256
          or (p_phash is not null and r.phash is not null
              and bit_count((r.phash # p_phash)::bit(64)) <= 8))
   order by (r.sha256 = p_sha256) desc, r.created_at
   limit 1;

  insert into public.payments (
    order_id, user_id, bank_account_id, bank_name, declared_amount_centavos,
    reference_number, transferred_on, is_late
  ) values (
    v_order.id, p_user_id, v_bank.id, v_bank.bank_name, p_declared_amount_centavos,
    btrim(p_reference_number), p_transferred_on, v_late
  )
  returning id into v_payment_id;

  insert into public.receipts (payment_id, storage_path, mime_type, size_bytes, sha256, phash)
  values (v_payment_id, p_storage_path, p_mime_type, p_size_bytes, p_sha256, p_phash)
  returning id into v_receipt_id;

  insert into public.payment_checks (
    payment_id, amount_diff_centavos, reference_reused_payment_id, duplicate_receipt_id, is_late, is_flagged
  ) values (
    v_payment_id, v_diff, v_reused, v_duplicate, v_late,
    v_diff <> 0 or v_reused is not null or v_duplicate is not null or v_late
  );

  if v_moves then
    -- A4: a receipt waiting for review pauses the deadline.
    update public.orders
       set status = 'under_review', payment_due_at = null, updated_by = p_user_id
     where id = v_order.id
    returning * into v_after;
    perform private.log_event(v_order.id, v_order.status, 'under_review', p_user_id, 'Receipt uploaded');
  else
    v_after := v_order;
  end if;

  perform private.queue_email(
    v_profile.email, 'payment_received',
    jsonb_build_object('order_id', v_order.id, 'payment_id', v_payment_id),
    'payment_received:' || v_payment_id);
  perform private.queue_email(
    private.setting_text('staff_alert_email'), 'staff_new_receipt',
    jsonb_build_object('order_id', v_order.id, 'payment_id', v_payment_id, 'is_late', v_late),
    'staff_new_receipt:' || v_payment_id);

  return jsonb_build_object('payment_id', v_payment_id, 'order', private.order_json(v_after));
end;
$$;

-- review_payment -------------------------------------------------------------------------------
create function public.review_payment(
  p_staff_id uuid,
  p_payment_id uuid,
  p_decision text,
  p_approved_amount_centavos integer default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_order public.orders;
  v_after public.orders;
  v_payment public.payments;
  v_payment_after public.payments;
  v_paid integer;
  v_to public.order_status;
  v_other_pending boolean;
  v_due timestamptz;
begin
  perform private.require_staff(p_staff_id);
  if p_decision not in ('approve', 'reject') then
    perform private.fail('INVALID_DECISION', 'Decision must be approve or reject');
  end if;

  select p.order_id into v_order_id from public.payments p where p.id = p_payment_id;
  if not found then
    perform private.fail('NOT_FOUND', 'Payment not found');
  end if;

  -- Lock order, then payment.
  select * into v_order from public.orders where id = v_order_id for update;
  select * into v_payment from public.payments where id = p_payment_id for update;

  if v_payment.status <> 'pending' then
    perform private.fail('ALREADY_REVIEWED', 'This payment has already been reviewed');
  end if;
  if v_order.user_id = p_staff_id then
    perform private.fail('SELF_REVIEW', 'You cannot review a payment on your own order');
  end if;

  v_other_pending := exists (
    select 1 from public.payments p
     where p.order_id = v_order.id and p.status = 'pending' and p.id <> p_payment_id);
  v_due := now() + make_interval(hours => private.setting_int('payment_deadline_hours', 24));
  v_to := v_order.status;

  if p_decision = 'approve' then
    if p_approved_amount_centavos is null or p_approved_amount_centavos <= 0 then
      perform private.fail('INVALID_AMOUNT', 'Enter the amount actually received');
    end if;

    update public.payments
       set status = 'approved', approved_amount_centavos = p_approved_amount_centavos,
           reviewed_by = p_staff_id, reviewed_at = now()
     where id = p_payment_id
    returning * into v_payment_after;

    v_paid := v_order.paid_centavos + p_approved_amount_centavos;

    -- §5 / A1: fully paid -> processing; part paid -> awaiting_payment with a fresh deadline,
    -- unless another receipt is still waiting (then it stays under review, deadline paused).
    if v_order.status in ('under_review', 'awaiting_payment', 'receipt_rejected') then
      if v_paid >= v_order.total_centavos then
        v_to := 'processing';
      elsif v_other_pending then
        v_to := 'under_review';
      else
        v_to := 'awaiting_payment';
      end if;
    end if;
    -- Paid states (top-up) and cancelled (late payment not reinstated) keep their status.

    update public.orders
       set paid_centavos = v_paid,
           status = v_to,
           paid_at = case when v_to = 'processing' then now() else paid_at end,
           payment_due_at = case
             when v_to = 'awaiting_payment' then v_due
             when v_to in ('processing', 'under_review') then null
             else payment_due_at end,
           updated_by = p_staff_id
     where id = v_order.id
    returning * into v_after;

    if v_to = 'processing' and v_order.status <> 'processing' then
      perform private.commit_order_holds(v_order.id);
    end if;

    perform private.queue_email(
      private.customer_email(v_order.user_id),
      case when v_to = 'awaiting_payment' then 'payment_balance_due' else 'payment_approved' end,
      jsonb_build_object('order_id', v_order.id, 'payment_id', p_payment_id,
                         'approved_centavos', p_approved_amount_centavos,
                         'balance_centavos', greatest(v_after.total_centavos - v_after.paid_centavos, 0)),
      'payment_reviewed:' || p_payment_id);
  else
    if nullif(btrim(p_reason), '') is null then
      perform private.fail('REASON_REQUIRED', 'Give the customer a reason for the rejection');
    end if;

    update public.payments
       set status = 'rejected', reject_reason = btrim(p_reason),
           reviewed_by = p_staff_id, reviewed_at = now()
     where id = p_payment_id
    returning * into v_payment_after;

    if v_order.status = 'under_review' and not v_other_pending then
      v_to := 'receipt_rejected';
    end if;

    update public.orders
       set status = v_to,
           payment_due_at = case when v_to = 'receipt_rejected' then v_due else payment_due_at end,
           updated_by = p_staff_id
     where id = v_order.id
    returning * into v_after;

    perform private.queue_email(
      private.customer_email(v_order.user_id), 'payment_rejected',
      jsonb_build_object('order_id', v_order.id, 'payment_id', p_payment_id, 'reason', btrim(p_reason)),
      'payment_reviewed:' || p_payment_id);
  end if;

  if v_to <> v_order.status then
    perform private.log_event(
      v_order.id, v_order.status, v_to, p_staff_id,
      case when p_decision = 'approve' then 'Payment approved' else 'Receipt rejected: ' || btrim(p_reason) end);
  end if;

  perform private.audit(
    p_staff_id, 'payment.' || p_decision, 'payments', p_payment_id::text,
    to_jsonb(v_payment) || jsonb_build_object('order', private.order_json(v_order)),
    to_jsonb(v_payment_after) || jsonb_build_object('order', private.order_json(v_after)));

  return jsonb_build_object(
    'payment_id', p_payment_id,
    'payment_status', v_payment_after.status,
    'order', private.order_json(v_after));
end;
$$;

-- record_refund (A2) ---------------------------------------------------------------------------
-- A refund covering everything paid on a processing / arrived_ph / packed order moves it to
-- refunded and releases its stock and POB. Any other refund (e.g. overpayment) leaves the status.
create function public.record_refund(
  p_staff_id uuid,
  p_order_id uuid,
  p_amount_centavos integer,
  p_method text,
  p_reference_number text,
  p_reason text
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

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.fail('NOT_FOUND', 'Order not found');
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

  insert into public.refunds (order_id, amount_centavos, method, reference_number, reason, created_by)
  values (v_order.id, p_amount_centavos, btrim(p_method), nullif(btrim(p_reference_number), ''),
          btrim(p_reason), p_staff_id)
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

  return jsonb_build_object('refund_id', v_refund_id, 'order', private.order_json(v_after));
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_staff(), private.is_owner(), private.product_is_visible(uuid)
  to anon, authenticated;
revoke execute on function
  public.submit_payment(uuid, uuid, integer, text, date, uuid, text, text, integer, text, bigint),
  public.review_payment(uuid, uuid, text, integer, text),
  public.record_refund(uuid, uuid, integer, text, text, text)
  from public, anon, authenticated;
grant execute on function
  public.submit_payment(uuid, uuid, integer, text, date, uuid, text, text, integer, text, bigint),
  public.review_payment(uuid, uuid, text, integer, text),
  public.record_refund(uuid, uuid, integer, text, text, text)
  to service_role;

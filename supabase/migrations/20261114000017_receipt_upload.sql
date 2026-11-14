-- Phase 7 / migration 17: receipt upload (architecture §8).
--
-- The API now stores each receipt at `{order_id}/{user_id}/{upload_id}`, a path it chooses. submit_payment
-- used to accept anything under `{order_id}/`; it now also requires the caller's own user folder, so
-- the user scoping of an upload holds in the database and not only in the API. The body is otherwise
-- unchanged from migration 10.

create or replace function public.submit_payment(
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
  -- Phase 7: the path must be `{order_id}/{user_id}/{one file name}` for this order and this user.
  if p_storage_path is null
     or p_storage_path !~ ('^' || p_order_id::text || '/' || p_user_id::text || '/[A-Za-z0-9_-][A-Za-z0-9._-]*$')
     or p_storage_path like '%..%' then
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

-- create or replace keeps the existing privileges; restated so this file stands on its own.
revoke execute on function
  public.submit_payment(uuid, uuid, integer, text, date, uuid, text, text, integer, text, bigint)
  from public, anon, authenticated;
grant execute on function
  public.submit_payment(uuid, uuid, integer, text, date, uuid, text, text, integer, text, bigint)
  to service_role;

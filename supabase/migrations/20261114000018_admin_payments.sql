-- Phase 8 / migration 18: admin payment verification (feature-spec §19, architecture §9 Staff).
--
-- review_payment and reinstate_order (migrations 9 and 10) already do the writes. This adds what the
-- admin screens read, plus an audited way to open a receipt:
--   * admin_payment_queue: one row per payment with its order, customer and auto-check results, so
--     the API can search across them in one PostgREST query (it cannot `or` across embedded tables).
--   * admin_payment_stats: the stat cards and the sidebar badge, in one row.
--   * log_receipt_view: returns a receipt's storage path and writes the audit row in the same call,
--     so the API never signs a staff link without recording who opened it.
--
-- Both views are security_invoker: the caller's RLS on payments, orders, profiles and payment_checks
-- applies, and `private.is_staff()` hides every row from customers (they would otherwise see their own
-- payments, but not the checks, which are staff-only). Views, not functions: no public function is
-- executable by browser roles (00_schema).

create view public.admin_payment_queue
with (security_invoker = true)
as
select
  p.id,
  p.order_id,
  o.order_number,
  o.status as order_status,
  o.total_centavos,
  o.paid_centavos,
  p.user_id,
  pr.full_name as customer_name,
  pr.email as customer_email,
  p.bank_name,
  p.declared_amount_centavos,
  p.approved_amount_centavos,
  p.reference_number,
  p.reference_norm,
  p.status,
  p.is_late,
  p.created_at,
  p.reviewed_at,
  c.amount_diff_centavos,
  c.reference_reused_payment_id is not null as reference_reused,
  c.duplicate_receipt_id is not null as duplicate_receipt,
  coalesce(c.is_flagged, false) as is_flagged
from public.payments p
join public.orders o on o.id = p.order_id
join public.profiles pr on pr.id = p.user_id
left join public.payment_checks c on c.payment_id = p.id
where (select private.is_staff());

comment on view public.admin_payment_queue is
  'Staff payment queue (phase 8). security_invoker; empty for non-staff.';

-- "Today" is the Philippine date (architecture §4: times are shown in Asia/Manila).
create view public.admin_payment_stats
with (security_invoker = true)
as
select
  count(*) filter (where p.status = 'pending')::integer as pending_count,
  min(p.created_at) filter (where p.status = 'pending') as oldest_pending_at,
  count(*) filter (where p.status = 'pending' and c.is_flagged)::integer as flagged_count,
  count(*) filter (
    where p.status = 'approved'
      and (p.reviewed_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date
  )::integer as approved_today_count,
  coalesce(sum(p.approved_amount_centavos) filter (
    where p.status = 'approved'
      and (p.reviewed_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date
  ), 0)::integer as approved_today_centavos,
  (select count(*)::integer
     from public.orders o
    where o.status in ('awaiting_payment', 'receipt_rejected')
      and o.payment_due_at is not null
      and o.payment_due_at <= now() + interval '6 hours'
      and (select private.is_staff())) as due_soon_count
from public.payments p
left join public.payment_checks c on c.payment_id = p.id
where (select private.is_staff());

comment on view public.admin_payment_stats is
  'Staff stat cards (phase 8): waiting, flagged, approved today (count and centavos), due within 6 h.';

revoke all on public.admin_payment_queue, public.admin_payment_stats from anon, authenticated;
grant select on public.admin_payment_queue, public.admin_payment_stats to authenticated, service_role;

-- log_receipt_view -------------------------------------------------------------------------------
-- Staff open receipts through short-lived signed links (A10). Each view is audited (feature-spec §19:
-- "every action logged ... including each time a receipt is opened").
create function public.log_receipt_view(p_staff_id uuid, p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt public.receipts;
  v_order_id uuid;
begin
  perform private.require_staff(p_staff_id);

  select r.* into v_receipt from public.receipts r where r.payment_id = p_payment_id;
  if not found then
    perform private.fail('NOT_FOUND', 'Receipt not found');
  end if;
  select p.order_id into v_order_id from public.payments p where p.id = p_payment_id;

  perform private.audit(
    p_staff_id, 'receipt.view', 'payments', p_payment_id::text, null,
    jsonb_build_object('order_id', v_order_id, 'receipt_id', v_receipt.id));

  return jsonb_build_object('storage_path', v_receipt.storage_path, 'mime_type', v_receipt.mime_type);
end;
$$;

revoke execute on function public.log_receipt_view(uuid, uuid) from public, anon, authenticated;
grant execute on function public.log_receipt_view(uuid, uuid) to service_role;

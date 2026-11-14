-- Phase 9 / migration 20: admin shop (feature-spec §20-§22, §26; architecture §9 Staff and Owner).
--
--   * admin_payment_queue / admin_payment_stats: a pending payment is now compared with the order's
--     balance together with the other pending payments on the same order, so a second ₱520 payment
--     that completes a ₱1,040 order no longer shows as "₱520 short".
--   * admin_order_list: one row per order with the customer and batch, so the order search can `or`
--     across order number, customer and tracking number (PostgREST cannot across embedded tables).
--   * set_staff_role / set_user_blocked: owner-only, with the "no self, no other owner" rule in the DB.
--   * New public settings keys for the footer contact and the Messenger button.

-- 1. Payment queue and stats: combined pending total vs balance ------------------------------------
drop view public.admin_payment_queue;
drop view public.admin_payment_stats;

create view public.admin_payment_queue
with (security_invoker = true)
as
select
  x.id,
  x.order_id,
  x.order_number,
  x.order_status,
  x.total_centavos,
  x.paid_centavos,
  x.balance_centavos,
  x.pending_total_centavos,
  x.user_id,
  x.customer_name,
  x.customer_email,
  x.bank_name,
  x.declared_amount_centavos,
  x.approved_amount_centavos,
  x.reference_number,
  x.reference_norm,
  x.status,
  x.is_late,
  x.created_at,
  x.reviewed_at,
  -- A pending payment is judged together with the order's other pending payments against the
  -- balance still owed (declared total minus balance: negative = short, 0 = exact, positive = over).
  -- Decided payments keep the check taken when they were uploaded.
  case when x.status = 'pending'
       then x.pending_total_centavos - x.balance_centavos
       else x.stored_diff_centavos end as amount_diff_centavos,
  x.reference_reused,
  x.duplicate_receipt,
  case when x.status = 'pending'
       then (x.pending_total_centavos <> x.balance_centavos
             or x.reference_reused or x.duplicate_receipt or x.is_late)
       else x.stored_flagged end as is_flagged
from (
  select
    p.id,
    p.order_id,
    o.order_number,
    o.status as order_status,
    o.total_centavos,
    o.paid_centavos,
    greatest(o.total_centavos - o.paid_centavos, 0) as balance_centavos,
    coalesce(sum(p.declared_amount_centavos) filter (where p.status = 'pending')
             over (partition by p.order_id), 0)::integer as pending_total_centavos,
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
    c.amount_diff_centavos as stored_diff_centavos,
    c.reference_reused_payment_id is not null as reference_reused,
    c.duplicate_receipt_id is not null as duplicate_receipt,
    coalesce(c.is_flagged, false) as stored_flagged
  from public.payments p
  join public.orders o on o.id = p.order_id
  join public.profiles pr on pr.id = p.user_id
  left join public.payment_checks c on c.payment_id = p.id
  where (select private.is_staff())
) x;

comment on view public.admin_payment_queue is
  'Staff payment queue (phase 8, combined pending total in phase 9). security_invoker; empty for non-staff.';

create view public.admin_payment_stats
with (security_invoker = true)
as
select
  count(*) filter (where q.status = 'pending')::integer as pending_count,
  min(q.created_at) filter (where q.status = 'pending') as oldest_pending_at,
  count(*) filter (where q.status = 'pending' and q.is_flagged)::integer as flagged_count,
  count(*) filter (
    where q.status = 'approved'
      and (q.reviewed_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date
  )::integer as approved_today_count,
  coalesce(sum(q.approved_amount_centavos) filter (
    where q.status = 'approved'
      and (q.reviewed_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date
  ), 0)::integer as approved_today_centavos,
  (select count(*)::integer
     from public.orders o
    where o.status in ('awaiting_payment', 'receipt_rejected')
      and o.payment_due_at is not null
      and o.payment_due_at <= now() + interval '6 hours'
      and (select private.is_staff())) as due_soon_count
from public.admin_payment_queue q;

comment on view public.admin_payment_stats is
  'Staff stat cards (phase 8): waiting, flagged, approved today (count and centavos), due within 6 h.';

revoke all on public.admin_payment_queue, public.admin_payment_stats from anon, authenticated;
grant select on public.admin_payment_queue, public.admin_payment_stats to authenticated, service_role;

-- 2. Order list ---------------------------------------------------------------------------------------
create view public.admin_order_list
with (security_invoker = true)
as
select
  o.id,
  o.order_number,
  o.kind,
  o.status,
  o.total_centavos,
  o.paid_centavos,
  o.refunded_centavos,
  o.tracking_number,
  o.courier_name,
  o.placed_at,
  o.payment_due_at,
  o.user_id,
  pr.full_name as customer_name,
  pr.email as customer_email,
  b.name as batch_name,
  (select coalesce(sum(i.qty), 0)::integer from public.order_items i where i.order_id = o.id) as item_count
from public.orders o
join public.profiles pr on pr.id = o.user_id
left join public.preorder_batches b on b.id = o.batch_id
where (select private.is_staff());

comment on view public.admin_order_list is 'Staff order list (phase 9). security_invoker; empty for non-staff.';

revoke all on public.admin_order_list from anon, authenticated;
grant select on public.admin_order_list to authenticated, service_role;

-- 3. Staff accounts ------------------------------------------------------------------------------------
-- The owner promotes or demotes an existing account and blocks or unblocks it. The shop can never lose
-- its owner this way: nobody can change themselves or another owner, and `owner` is not assignable.
-- The audit trigger on profiles records the edit (actor = updated_by); the explicit row names the action.
create function public.set_staff_role(p_owner_id uuid, p_user_id uuid, p_role public.user_role)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.profiles;
  v_after public.profiles;
begin
  perform private.require_staff(p_owner_id, true);

  select * into v_before from public.profiles where id = p_user_id for update;
  if not found or v_before.deleted_at is not null then
    perform private.fail('NOT_FOUND', 'Account not found');
  end if;
  if p_role not in ('customer', 'staff') then
    perform private.fail('INVALID_ROLE', 'Choose customer or staff');
  end if;
  if p_user_id = p_owner_id then
    perform private.fail('FORBIDDEN', 'You cannot change your own role');
  end if;
  if v_before.role = 'owner' then
    perform private.fail('FORBIDDEN', 'An owner''s role cannot be changed here');
  end if;

  update public.profiles set role = p_role, updated_by = p_owner_id
   where id = p_user_id returning * into v_after;

  perform private.audit(p_owner_id, 'staff.role', 'profiles', p_user_id::text,
    jsonb_build_object('role', v_before.role), jsonb_build_object('role', v_after.role));

  return jsonb_build_object('id', v_after.id, 'role', v_after.role, 'is_blocked', v_after.is_blocked);
end;
$$;

create function public.set_user_blocked(p_owner_id uuid, p_user_id uuid, p_blocked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.profiles;
  v_after public.profiles;
begin
  perform private.require_staff(p_owner_id, true);

  select * into v_before from public.profiles where id = p_user_id for update;
  if not found or v_before.deleted_at is not null then
    perform private.fail('NOT_FOUND', 'Account not found');
  end if;
  if p_user_id = p_owner_id then
    perform private.fail('FORBIDDEN', 'You cannot block yourself');
  end if;
  if v_before.role = 'owner' then
    perform private.fail('FORBIDDEN', 'An owner cannot be blocked here');
  end if;

  update public.profiles set is_blocked = p_blocked, updated_by = p_owner_id
   where id = p_user_id returning * into v_after;

  perform private.audit(p_owner_id, 'staff.block', 'profiles', p_user_id::text,
    jsonb_build_object('is_blocked', v_before.is_blocked), jsonb_build_object('is_blocked', v_after.is_blocked));

  return jsonb_build_object('id', v_after.id, 'role', v_after.role, 'is_blocked', v_after.is_blocked);
end;
$$;

revoke execute on function
  public.set_staff_role(uuid, uuid, public.user_role),
  public.set_user_blocked(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function
  public.set_staff_role(uuid, uuid, public.user_role),
  public.set_user_blocked(uuid, uuid, boolean)
  to service_role;

-- 4. New public settings: footer contact and the Messenger button ----------------------------------------
insert into public.settings (key, value, is_public) values
  ('contact_email', '""', true),
  ('messenger_url', '""', true),
  ('facebook_url', '""', true),
  ('instagram_url', '""', true),
  ('x_url', '""', true)
on conflict (key) do nothing;

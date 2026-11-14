-- Phase 10 / migration 21: customer account deletion (spec §17, architecture §7 Privacy).
--
-- delete_account anonymises the profile and addresses and keeps the orders and payments without
-- personal details. The login itself (auth.users) is removed by the API afterwards, with the Auth
-- admin API; profiles has no foreign key to auth.users, so nothing here depends on it.

create function public.delete_account(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_open integer;
begin
  perform private.customer_lock(p_user_id);

  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found or v_profile.deleted_at is not null then
    perform private.fail('NOT_FOUND', 'Account not found');
  end if;
  if v_profile.role <> 'customer' then
    perform private.fail('FORBIDDEN', 'Staff accounts are removed by the shop owner');
  end if;

  -- Unpaid or unshipped orders (and any payment still waiting for review) block the deletion:
  -- the shop still has to act on them, and needs a customer to do it for.
  select count(*) into v_open
    from public.orders o
   where o.user_id = p_user_id
     and (o.status in ('awaiting_payment', 'receipt_rejected', 'under_review', 'processing',
                       'arrived_ph', 'packed', 'shipped')
          or exists (select 1 from public.payments p where p.order_id = o.id and p.status = 'pending'));
  if v_open > 0 then
    perform private.fail('ACCOUNT_HAS_OPEN_ORDERS',
      format('You still have %s open order(s). Cancel unpaid orders, or wait until the rest are delivered, then try again.', v_open),
      jsonb_build_object('open_orders', v_open));
  end if;

  -- Orders and payments stay; the person goes.
  update public.orders
     set shipping_address = jsonb_build_object('deleted', true),
         customer_note = null,
         updated_by = p_user_id
   where user_id = p_user_id;

  -- Emails addressed to the old address: unsent ones are dropped, sent ones lose the address.
  if v_profile.email is not null then
    delete from public.email_outbox where to_email = v_profile.email and status <> 'sent';
    update public.email_outbox set to_email = 'deleted' where to_email = v_profile.email;
  end if;

  delete from public.addresses where user_id = p_user_id;
  delete from public.cart_items where user_id = p_user_id;

  update public.profiles
     set email = null, full_name = null, mobile = null,
         deleted_at = now(), updated_by = p_user_id
   where id = p_user_id;

  -- No personal data in this row.
  perform private.audit(p_user_id, 'account.delete', 'profiles', p_user_id::text, null, null);
  return jsonb_build_object('deleted', true);
end;
$$;

revoke execute on function public.delete_account(uuid) from public, anon, authenticated;

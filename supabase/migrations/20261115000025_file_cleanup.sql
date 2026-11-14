-- Phase 13 / migration 25: file cleanup and receipt retention (security review U1, P2).
--
--   * Uploads that never became a payment (receipts bucket) or a picture (media/uploads) are deleted
--     after a day (architecture §8 step 5, deferred until now).
--   * A receipt file is deleted `receipt_retention_days` after its order reached a final state
--     (delivered, cancelled or refunded) and stopped changing. One rule for every customer; deleting
--     an account does not delete sooner, so evidence of a fake receipt cannot be wiped that way.
--     The payment row (amount, reference, bank, date) and the file fingerprints stay.
--
-- The files themselves are removed by the API (POST /api/v1/jobs/cleanup-files) through the Storage
-- API: deleting a storage.objects row in SQL would leave the stored file behind.

alter table public.receipts add column file_deleted_at timestamptz;

insert into public.settings (key, value, is_public) values ('receipt_retention_days', '180', false)
on conflict (key) do nothing;

create function public.files_to_delete(p_limit integer default 200)
returns table (bucket text, path text, receipt_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  (select o.bucket_id, o.name, null::uuid
     from storage.objects o
    where o.bucket_id = 'receipts'
      and o.created_at < now() - interval '1 day'
      and not exists (select 1 from public.receipts r where r.storage_path = o.name)
    limit greatest(least(p_limit, 1000), 1))
  union all
  (select o.bucket_id, o.name, null::uuid
     from storage.objects o
    where o.bucket_id = 'media'
      and o.name like 'uploads/%'
      and o.created_at < now() - interval '1 day'
    limit greatest(least(p_limit, 1000), 1))
  union all
  (select 'receipts', r.storage_path, r.id
     from public.receipts r
     join public.payments p on p.id = r.payment_id
     join public.orders o on o.id = p.order_id
    where r.file_deleted_at is null
      and o.status in ('delivered', 'cancelled', 'refunded')
      and o.updated_at < now() - make_interval(days => private.setting_int('receipt_retention_days', 180))
      and not exists (select 1 from public.payments p2 where p2.order_id = o.id and p2.status = 'pending')
    limit greatest(least(p_limit, 1000), 1));
$$;

create function public.mark_receipt_files_deleted(p_receipt_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.receipts set file_deleted_at = now()
   where id = any (p_receipt_ids) and file_deleted_at is null;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    perform private.audit(null, 'receipt.files_deleted', 'receipts', null, null,
                          jsonb_build_object('count', v_count));
  end if;
  return v_count;
end;
$$;

-- Staff receipt link: refuse (and do not log a view) once the file is gone.
create or replace function public.log_receipt_view(p_staff_id uuid, p_payment_id uuid)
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
  if v_receipt.file_deleted_at is not null then
    perform private.fail('RECEIPT_DELETED', 'This receipt file was deleted after the retention period');
  end if;
  select p.order_id into v_order_id from public.payments p where p.id = p_payment_id;

  perform private.audit(
    p_staff_id, 'receipt.view', 'payments', p_payment_id::text, null,
    jsonb_build_object('order_id', v_order_id, 'receipt_id', v_receipt.id));

  return jsonb_build_object('storage_path', v_receipt.storage_path, 'mime_type', v_receipt.mime_type);
end;
$$;

-- Daily ping, 03:00 Philippine time. Same Vault secrets as the email ping; without them it does nothing.
create function private.ping_job(p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'api_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || p_path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
end;
$$;

select cron.schedule('cleanup-files', '0 19 * * *', $$select private.ping_job('/api/v1/jobs/cleanup-files')$$);

revoke execute on function private.ping_job(text) from public, anon, authenticated;
revoke execute on function
  public.files_to_delete(integer),
  public.mark_receipt_files_deleted(uuid[]),
  public.log_receipt_view(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.files_to_delete(integer),
  public.mark_receipt_files_deleted(uuid[]),
  public.log_receipt_view(uuid, uuid)
  to service_role;

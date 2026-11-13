-- Phase 2 / migration 12: pg_cron schedules and storage buckets (architecture §6, §8).

-- Jobs run inside the database, so stock is released even if the API is down.
-- (The every-minute ping to POST /internal/send-emails is added in phase 11: it needs the API URL
-- and the cron secret from Vault.)
select cron.schedule('expire-unpaid-orders', '*/5 * * * *', $$select public.expire_unpaid_orders()$$);
select cron.schedule('queue-payment-reminders', '*/15 * * * *', $$select public.queue_payment_reminders()$$);

-- receipts: private. No storage policies at all, so only the service role can read or write.
-- The bucket itself enforces 5 MB and JPEG / PNG / PDF; the API re-checks the real file type.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- media: public read through public URLs. Writes by the service role only (no insert/update/delete
-- policies). Originals are uploaded here by signed link, then the API stores WebP at 3 widths.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

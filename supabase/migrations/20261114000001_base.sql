-- Phase 2 / migration 1: extensions, schemas, enums, default privileges.
-- See docs/architecture.md §4 (enums) and §6 (functions are service-role only).

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron;

-- Helpers and trigger functions live here. Not exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

-- Functions are NOT executable by browser roles unless granted explicitly.
-- PUBLIC's execute grant is global (a per-schema revoke can't remove it); Supabase's anon/authenticated
-- grants are per-schema. Revoke both. Every function is also revoked explicitly in its own migration.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema private revoke execute on functions from anon, authenticated;

-- Browser roles never write tables directly (architecture §1 rule 1).
alter default privileges in schema public revoke insert, update, delete, truncate on tables from anon, authenticated;

create type public.user_role as enum ('customer', 'staff', 'owner');
create type public.product_type as enum ('onhand', 'preorder');
create type public.product_status as enum ('draft', 'published', 'hidden');
create type public.availability as enum ('in_stock', 'low_stock', 'sold_out');
create type public.batch_status as enum ('open', 'closed', 'ordered', 'arrived');
create type public.order_status as enum (
  'awaiting_payment', 'under_review', 'receipt_rejected', 'processing', 'arrived_ph',
  'packed', 'shipped', 'delivered', 'cancelled', 'refunded'
);
create type public.payment_status as enum ('pending', 'approved', 'rejected');
create type public.hold_status as enum ('held', 'committed', 'released');
create type public.bank_account_kind as enum ('bank', 'ewallet');
create type public.email_status as enum ('queued', 'sent', 'failed');

create sequence public.order_number_seq;

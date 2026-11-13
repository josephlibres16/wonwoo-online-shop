-- Phase 2 / migration 7: shared triggers — updated_at, audit of staff edits, no hard deletes,
-- append-only history (architecture §4 conventions and §7 "Other protections").

-- updated_at ------------------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  t record;
begin
  for t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables tb
        on tb.table_schema = c.table_schema and tb.table_name = c.table_name
     where c.table_schema = 'public'
       and c.column_name = 'updated_at'
       and tb.table_type = 'BASE TABLE'
  loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function private.set_updated_at()', t.table_name);
  end loop;
end;
$$;

-- audit of staff-edited tables -----------------------------------------------------------------
-- Actor = the row's updated_by. The API MUST set updated_by on every staff write, or the change is
-- credited to the previous editor. Columns that only change as a side
-- effect (search vector, availability, reserved/claimed counters — the transaction functions write
-- their own audit rows for those) are ignored, so a side-effect-only update logs nothing.
create function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ignore text[] := array['updated_at', 'search', 'availability', 'stock_reserved', 'claimed_slots'];
  v_before jsonb;
  v_after jsonb;
  v_row jsonb;
  v_actor uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_before := to_jsonb(old) - v_ignore;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_after := to_jsonb(new) - v_ignore;
  end if;

  if tg_op = 'UPDATE' and v_before - 'updated_by' = v_after - 'updated_by' then
    return null;
  end if;

  v_row := coalesce(v_after, v_before);
  -- order_notes has author_id instead of updated_by.
  v_actor := nullif(coalesce(v_after ->> 'updated_by', v_before ->> 'updated_by',
                             v_after ->> 'author_id', v_before ->> 'author_id'), '')::uuid;

  insert into public.audit_log (actor_id, actor_role, action, entity, entity_id, before, after)
  values (
    v_actor,
    (select p.role from public.profiles p where p.id = v_actor),
    lower(tg_op),
    tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'variant_id', v_row ->> 'key', v_row ->> 'slug'),
    v_before,
    v_after
  );
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'artists', 'categories', 'preorder_batches', 'products', 'product_images',
    'product_variants', 'variant_stock', 'pob_offers', 'couriers', 'bank_accounts',
    'settings', 'banners', 'pages', 'order_notes'
  ]
  loop
    execute format(
      'create trigger audit_row_change after insert or update or delete on public.%I
         for each row execute function private.audit_row_change()', t);
  end loop;
end;
$$;

-- no hard deletes ------------------------------------------------------------------------------
-- Catalog/settings rows are soft-deleted (is_active / status = hidden). Order and money records are
-- never deleted. (product_images, addresses, cart_items keep real deletes.)
create function private.block_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Rows in % cannot be deleted; deactivate or archive them instead', tg_table_name
    using errcode = 'P0001', hint = 'NO_HARD_DELETE';
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'artists', 'categories', 'preorder_batches', 'products', 'product_variants',
    'variant_stock', 'pob_offers', 'couriers', 'bank_accounts', 'settings', 'banners', 'pages',
    'checkouts', 'orders', 'order_items', 'stock_holds', 'pob_claims', 'order_notes',
    'payments', 'payment_checks', 'receipts', 'refunds'
  ]
  loop
    execute format(
      'create trigger block_delete before delete on public.%I
         for each row execute function private.block_delete()', t);
  end loop;
end;
$$;

-- append-only history --------------------------------------------------------------------------
create function private.append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name
    using errcode = 'P0001', hint = 'APPEND_ONLY';
end;
$$;

create trigger append_only before update or delete on public.audit_log
  for each row execute function private.append_only();
create trigger append_only_truncate before truncate on public.audit_log
  for each statement execute function private.append_only();

create trigger append_only before update or delete on public.order_events
  for each row execute function private.append_only();
create trigger append_only_truncate before truncate on public.order_events
  for each statement execute function private.append_only();

-- =============================================================================
-- Three faults of the till: a transfer could take a shop below zero, crate weights of 1 g
-- were accepted, and "Añadir a mano" retried after a lost answer added twice.
--
-- Triggers and a new function, not new versions of the old ones: they hold whichever version
-- of approve_stock_transfer(), create_manual_item() or ingest_parsed_invoice() is current.
-- =============================================================================

-- 1. Crate weights ------------------------------------------------------------
-- What a crate of fruit or vegetables weighs: from 100 g (125 g berry trays, counted one by one
-- on some facturas) to a 500 kg pallet bin (watermelons, pumpkins). src/lib/crates.ts holds the
-- same limits.
create or replace function private.crate_weight_ok(p_grams numeric)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select p_grams between 100 and 500000
$$;

create or replace function private.require_crate_weight(p_grams numeric, p_product_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.crate_weight_ok(p_grams) then
    raise exception 'CRATE_WEIGHT_INVALID'
      using detail = jsonb_build_object(
              'product', (select p.name from public.products p where p.id = p_product_id),
              'crate_grams', round(p_grams))::text,
            errcode = 'P0001';
  end if;
end;
$$;

-- A weight being set or changed. Rows stored before this check stay usable: nothing else
-- about them is refused.
create or replace function private.products_crate_weight_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.default_crate_weight_grams is distinct from old.default_crate_weight_grams then
    if not private.crate_weight_ok(new.default_crate_weight_grams) then
      raise exception 'CRATE_WEIGHT_INVALID'
        using detail = jsonb_build_object('product', new.name, 'crate_grams', new.default_crate_weight_grams)::text, errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists products_crate_weight_check on public.products;
create trigger products_crate_weight_check
  before insert or update of default_crate_weight_grams on public.products
  for each row execute function private.products_crate_weight_check();

-- What each crate of a delivery weighs, scanned or typed.
create or replace function private.invoice_lines_crate_weight_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.crates_bought > 0 then
    perform private.require_crate_weight(new.total_weight_grams::numeric / new.crates_bought, new.product_id);
  end if;
  return new;
end;
$$;

-- Named after invoice_lines_guard, so that the guard speaks first about a published line.
drop trigger if exists invoice_lines_weight_check on public.invoice_lines;
create trigger invoice_lines_weight_check
  before insert or update of total_weight_grams, crates_bought on public.invoice_lines
  for each row execute function private.invoice_lines_crate_weight_check();

-- Crates of a product whose stored weight is a mistake are not a quantity.
create or replace function private.stock_transfers_crate_weight_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_crate_weight(p.default_crate_weight_grams, p.id) from public.products p where p.id = new.product_id;
  return new;
end;
$$;

drop trigger if exists stock_transfers_crate_weight_check on public.stock_transfers;
create trigger stock_transfers_crate_weight_check
  before insert on public.stock_transfers
  for each row execute function private.stock_transfers_crate_weight_check();

-- 2. A transfer never takes a shop below zero ---------------------------------
-- The till switch as the app reads it (src/lib/features/resolve.ts): the owner's choice for
-- the shop, then for every shop, then the installation's default.
create or replace function private.till_is_on(p_shop_id smallint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select f.enabled from public.feature_settings f where f.key = 'till' and not f.baseline and f.shop_id = p_shop_id),
    (select f.enabled from public.feature_settings f where f.key = 'till' and not f.baseline and f.shop_id is null),
    (select f.enabled from public.feature_settings f where f.key = 'till' and f.baseline and f.shop_id = p_shop_id),
    (select f.enabled from public.feature_settings f where f.key = 'till' and f.baseline and f.shop_id is null),
    false)
$$;

create or replace function private.stock_transfers_stock_check()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_available bigint;
begin
  -- One approval at a time for this shop and product: the next one sees what this one took.
  perform pg_advisory_xact_lock(hashtextextended(format('transfer_stock:%s:%s', new.from_shop_id, new.product_id), 0));
  -- A shop without a till records no sales, so its stock is not known: nothing to check against.
  if not private.till_is_on(new.from_shop_id) then
    return new;
  end if;
  v_available := private.shop_product_grams(new.from_shop_id, new.product_id);
  if v_available < new.grams_amount then
    raise exception 'TRANSFER_EXCEEDS_STOCK'
      using detail = (
              select jsonb_build_object(
                       'shop', s.name, 'product', p.name, 'available_grams', greatest(v_available, 0),
                       'requested_grams', new.grams_amount, 'crate_grams', p.default_crate_weight_grams)::text
                from public.shops s, public.products p
               where s.id = new.from_shop_id and p.id = new.product_id),
            errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists stock_transfers_stock_check on public.stock_transfers;
create trigger stock_transfers_stock_check
  before update of status on public.stock_transfers
  for each row
  when (new.status = 'approved' and old.status is distinct from 'approved')
  execute function private.stock_transfers_stock_check();

-- 3. "Añadir a mano" once per request -----------------------------------------
create table if not exists public.manual_item_requests (
  request_id uuid primary key,
  result jsonb not null,
  created_at timestamptz not null default now()
);
comment on table public.manual_item_requests is
  'What each "Añadir a mano" request made, so that a retry answers with it. Written only by create_manual_item_once().';

alter table public.manual_item_requests enable row level security;
revoke all on public.manual_item_requests from public, anon, authenticated, service_role;
grant select on public.manual_item_requests to service_role;

create or replace function public.create_manual_item_once(p_request_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if p_request_id is null then
    perform private.invalid_payload('p_request_id es obligatorio');
  end if;
  -- A retry that arrives while the first try still runs waits for it.
  perform pg_advisory_xact_lock(hashtextextended('manual_item:' || p_request_id::text, 0));
  select r.result into v_result from public.manual_item_requests r where r.request_id = p_request_id;
  if found then
    return v_result || '{"duplicate": true}'::jsonb;
  end if;
  v_result := public.create_manual_item(p_payload);
  insert into public.manual_item_requests (request_id, result) values (p_request_id, v_result);
  return v_result || '{"duplicate": false}'::jsonb;
end;
$$;

comment on function public.create_manual_item_once(uuid, jsonb) is
  'create_manual_item() once per request id: a repeat returns the first result with duplicate:true and writes nothing.';

-- 4. Security -----------------------------------------------------------------
revoke all on function private.crate_weight_ok(numeric) from public;
revoke all on function private.require_crate_weight(numeric, uuid) from public;
revoke all on function private.products_crate_weight_check() from public;
revoke all on function private.invoice_lines_crate_weight_check() from public;
revoke all on function private.stock_transfers_crate_weight_check() from public;
revoke all on function private.till_is_on(smallint) from public;
revoke all on function private.stock_transfers_stock_check() from public;
revoke all on function public.create_manual_item_once(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.create_manual_item_once(uuid, jsonb) to service_role;

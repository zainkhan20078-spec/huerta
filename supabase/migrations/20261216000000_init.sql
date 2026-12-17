-- =============================================================================
-- Fruterías — initial schema (ARCHITECTURE.md §3, spec §S1 + §S7)
--
-- Target: Supabase Postgres 15+. The whole file is re-runnable: every statement
-- is guarded (if not exists / create or replace / on conflict / drop-then-create).
--
-- Conventions
--   * Every table lives in `public` with RLS enabled; there are NO write policies.
--     All writes go through the SECURITY DEFINER RPCs below, called by the
--     Next.js server with the service-role key after it authorised the caller.
--   * Every function: SECURITY DEFINER + `set search_path = ''` + fully
--     qualified names. EXECUTE is revoked from public/anon/authenticated (Supabase
--     default privileges grant it on creation) and granted to service_role only.
--   * Errors: raise exception '<CODE>' using detail = '<texto>', errcode = 'P0001'.
--     PostgREST surfaces `error.message = '<CODE>'` (src/lib/supabase/rpc-errors.ts callRpc / RPC_ERRORS).
--   * Grams are integers (bigint). Money is numeric. Business days are
--     Europe/Madrid calendar days: (ts at time zone 'Europe/Madrid')::date.
--   * Internal helpers and trigger functions live in schema `private`, which is
--     not exposed by PostgREST and has no grants for API roles.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 0. Schemas
-- -----------------------------------------------------------------------------

create schema if not exists private;
comment on schema private is
  'Internal helpers and trigger functions of Fruterías. Not exposed through the API; no grants to anon/authenticated/service_role.';
revoke all on schema private from public;


-- -----------------------------------------------------------------------------
-- 1. Enums (§3.1)
-- -----------------------------------------------------------------------------

do $$
begin
  if to_regtype('public.product_category') is null then
    create type public.product_category as enum ('Fruta', 'Verdura', 'Hortaliza', 'Frutos Secos', 'Otros');
  end if;
  if to_regtype('public.invoice_status') is null then
    create type public.invoice_status as enum ('draft', 'published');
  end if;
  if to_regtype('public.movement_type') is null then
    create type public.movement_type as enum ('unloading', 'sale', 'transfer_in', 'transfer_out', 'spoilage');
  end if;
  if to_regtype('public.transfer_status') is null then
    create type public.transfer_status as enum ('pending', 'approved', 'rejected');
  end if;
  if to_regtype('public.payment_method') is null then
    create type public.payment_method as enum ('cash', 'card', 'bizum');
  end if;
end;
$$;


-- -----------------------------------------------------------------------------
-- 2. Tables (§3.2). Column order mirrors src/lib/supabase/database.types.ts.
-- -----------------------------------------------------------------------------

create table if not exists public.shops (
  id smallint primary key,
  name text not null,
  address text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint shops_id_positive check (id > 0),
  constraint shops_name_not_blank check (btrim(name) <> '')
);
comment on table public.shops is 'The three Zaragoza shops (ids 1..3). Seeded by this migration.';

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tax_id text,
  created_at timestamptz not null default now(),
  constraint suppliers_name_not_blank check (btrim(name) <> '')
);
comment on table public.suppliers is 'Wholesale suppliers. tax_id = Spanish CIF/NIF, stored upper-case without separators.';

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category_bracket public.product_category not null default 'Otros',
  image_url text,
  default_crate_weight_grams integer not null default 10000,
  current_retail_price_per_kg numeric(10, 2) not null default 0,
  is_promo boolean not null default false,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_name_not_blank check (btrim(name) <> ''),
  constraint products_default_crate_weight_positive check (default_crate_weight_grams > 0),
  constraint products_price_non_negative check (current_retail_price_per_kg >= 0)
);
comment on table public.products is
  'POS catalog. Readable by POS devices, therefore it holds NO cost data (costs live in invoice_lines). '
  'AI-created products stay inactive until their first publish.';

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references public.suppliers (id),
  invoice_number text,
  invoice_date date not null default ((now() at time zone 'Europe/Madrid')::date),
  source text not null default 'ai',
  source_image_paths text[] not null default '{}',
  status public.invoice_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoices_source_check check (source in ('ai', 'manual'))
);
comment on table public.invoices is 'Supplier invoices / delivery notes (facturas, albaranes). Published when all lines are.';

create table if not exists public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  supplier_id uuid references public.suppliers (id),
  product_id uuid not null references public.products (id),
  raw_product_name text not null default '',
  brand_name text,
  crates_bought integer not null,
  crates_unloaded integer not null default 0,
  total_weight_grams bigint not null,
  weight_per_crate_grams bigint not null generated always as (total_weight_grams / crates_bought) stored,
  cost_per_kg numeric(10, 4) not null,
  markup_percent numeric(5, 2) not null default 35.00,
  final_retail_price_per_kg numeric(10, 2) not null,
  is_promo boolean not null default false,
  proposed_image_url text,
  needs_review boolean not null default false,
  status public.invoice_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  constraint invoice_lines_crates_bought_positive check (crates_bought > 0),
  constraint invoice_lines_crates_unloaded_range check (crates_unloaded between 0 and crates_bought),
  constraint invoice_lines_total_weight_positive check (total_weight_grams > 0),
  constraint invoice_lines_cost_non_negative check (cost_per_kg >= 0),
  constraint invoice_lines_markup_range check (markup_percent > -100),
  constraint invoice_lines_final_price_non_negative check (final_retail_price_per_kg >= 0),
  constraint invoice_lines_published_at_consistency check ((status = 'published') = (published_at is not null))
);
comment on table public.invoice_lines is
  'Invoice lines (one product each). Draft until the owner publishes prices; publishing posts the unloaded crates to the ledger.';
comment on column public.invoice_lines.crates_unloaded is
  'Maintained by unloading_events triggers. The range CHECK rejects over-unloading.';

create table if not exists public.unloading_events (
  id uuid primary key default gen_random_uuid(),
  invoice_line_id uuid not null references public.invoice_lines (id) on delete restrict,
  shop_id smallint not null references public.shops (id),
  ai_detected_crates integer,
  confirmed_crates integer not null,
  photo_url text,
  created_at timestamptz not null default now(),
  posted_to_ledger_at timestamptz,
  constraint unloading_events_ai_detected_non_negative check (ai_detected_crates >= 0),
  constraint unloading_events_confirmed_positive check (confirmed_crates > 0)
);
comment on table public.unloading_events is
  'Descargas: crates of one invoice line left at one shop. Posted to inventory_ledger when the line is published.';

create table if not exists public.inventory_ledger (
  id bigint generated always as identity primary key,
  shop_id smallint not null references public.shops (id),
  product_id uuid not null references public.products (id),
  grams_delta bigint not null,
  movement_type public.movement_type not null,
  reference_id uuid,
  note text,
  created_at timestamptz not null default now(),
  constraint inventory_ledger_grams_delta_non_zero check (grams_delta <> 0),
  constraint inventory_ledger_sign_check check (
    (movement_type in ('unloading', 'transfer_in') and grams_delta > 0)
    or (movement_type in ('sale', 'transfer_out', 'spoilage') and grams_delta < 0)
  )
);
comment on table public.inventory_ledger is
  'Append-only stock ledger. Stock of (shop, product) = sum(grams_delta). UPDATE/DELETE/TRUNCATE are rejected by triggers.';
comment on column public.inventory_ledger.reference_id is
  'unloading -> unloading_events.id; sale -> sale_items.id; transfer_in/out -> stock_transfers.id; '
  'spoilage -> client-generated event id (record_spoilage idempotency key).';

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  shop_id smallint not null references public.shops (id),
  total_amount numeric(10, 2) not null,
  payment_method public.payment_method not null,
  device_id text,
  created_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  constraint sales_total_non_negative check (total_amount >= 0)
);
comment on table public.sales is
  'Checkout tickets. id is the client-generated idempotency key. created_at = time of sale (device time for offline-queued sales), received_at = server time.';

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales (id) on delete restrict,
  product_id uuid not null references public.products (id),
  grams_sold bigint not null,
  price_per_kg_snapshot numeric(10, 2) not null,
  cost_per_kg_snapshot numeric(10, 4),
  line_total numeric(10, 2) not null,
  created_at timestamptz not null default now(),
  constraint sale_items_grams_positive check (grams_sold > 0),
  constraint sale_items_price_non_negative check (price_per_kg_snapshot >= 0),
  constraint sale_items_line_total_non_negative check (line_total >= 0)
);
comment on column public.sale_items.cost_per_kg_snapshot is 'Latest published invoice cost at sale time; null if the product was never costed.';
comment on column public.sale_items.created_at is 'Copy of sales.created_at (index-friendly per-product reporting).';

create table if not exists public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  from_shop_id smallint not null references public.shops (id),
  to_shop_id smallint not null references public.shops (id),
  product_id uuid not null references public.products (id),
  crates_requested integer not null,
  grams_amount bigint not null,
  status public.transfer_status not null default 'pending',
  requested_at timestamptz not null default now(),
  resolved_at timestamptz,
  requested_by text,
  resolution_note text,
  notified_at timestamptz,
  notification_channel text,
  notification_message_ref text,
  constraint stock_transfers_distinct_shops check (from_shop_id <> to_shop_id),
  constraint stock_transfers_crates_positive check (crates_requested > 0),
  constraint stock_transfers_grams_positive check (grams_amount > 0),
  constraint stock_transfers_resolution_consistency check ((status = 'pending') = (resolved_at is null))
);
comment on table public.stock_transfers is
  'Inter-shop transfer requests. from_shop_id GIVES the stock, to_shop_id (the requesting shop) RECEIVES it.';

create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  event_date date not null,
  event_name text not null,
  demand_multiplier numeric(4, 2) not null default 1.00,
  affected_categories text[] not null default '{}',
  affected_product_ids uuid[] not null default '{}',
  affected_product_patterns text[] not null default '{}',
  shops_closed boolean not null default false,
  created_at timestamptz not null default now(),
  constraint calendar_events_date_name_key unique (event_date, event_name),
  constraint calendar_events_name_not_blank check (btrim(event_name) <> ''),
  constraint calendar_events_multiplier_positive check (demand_multiplier > 0),
  constraint calendar_events_categories_valid check (
    affected_categories <@ array['Fruta', 'Verdura', 'Hortaliza', 'Frutos Secos', 'Otros']::text[]
    and array_position(affected_categories, null) is null
  ),
  constraint calendar_events_product_ids_not_null check (array_position(affected_product_ids, null) is null),
  constraint calendar_events_product_patterns_valid check (
    array_position(affected_product_patterns, null) is null
    and array_position(affected_product_patterns, '') is null
  )
);
comment on table public.calendar_events is
  'Holidays / fiestas. Read it through v_calendar_events, which resolves affected_product_patterns into '
  'affected_product_ids. Applies to a product if the resolved affected_product_ids contains it, OR affected_categories '
  'contains its category, OR it targets nothing at all (no ids, no patterns, no categories: applies to everything). '
  'Production rows ship in migration 20261216000100_calendar.sql (extend it yearly with a new migration).';
comment on column public.calendar_events.affected_product_patterns is
  'Case-insensitive LIKE patterns on products.name (e.g. ''uva%blanca%''), resolved at read time by v_calendar_events, '
  'so a calendar row can target a product that does not exist yet (production catalogs are built by the first facturas).';

create table if not exists public.purchase_baselines (
  product_id uuid not null references public.products (id) on delete cascade,
  weekday smallint not null,
  baseline_crates integer not null,
  updated_at timestamptz not null default now(),
  primary key (product_id, weekday),
  constraint purchase_baselines_weekday_range check (weekday between 0 and 6),
  constraint purchase_baselines_crates_non_negative check (baseline_crates >= 0)
);
comment on table public.purchase_baselines is 'Owner''s usual order per product and weekday (0 = Sunday, like extract(dow)).';

create table if not exists public.webhook_events (
  source text not null,
  event_id text not null,
  received_at timestamptz not null default now(),
  primary key (source, event_id)
);
comment on table public.webhook_events is 'Bot webhook de-duplication (claim_webhook_event). Rows older than 30 days are pruned.';

create table if not exists public.cron_runs (
  job_name text not null,
  run_date date not null,
  status text not null default 'running',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  details jsonb,
  primary key (job_name, run_date)
);
comment on table public.cron_runs is 'One row per (job, Madrid day): exactly-once claim for cron handlers (try_start_cron_run).';

create table if not exists public.auth_pin_attempts (
  id bigint generated always as identity primary key,
  client_key text not null,
  succeeded boolean not null,
  created_at timestamptz not null default now()
);
comment on table public.auth_pin_attempts is
  'PIN login attempts for the DB-backed lockout. client_key is a keyed hash, never a raw IP. Pruned after 7 days.';


-- -----------------------------------------------------------------------------
-- 3. Indexes (§3.3): every FK column and every range-filtered timestamp.
-- -----------------------------------------------------------------------------

create unique index if not exists suppliers_name_uidx on public.suppliers (lower(btrim(name)));
create unique index if not exists suppliers_tax_id_uidx on public.suppliers (upper(btrim(tax_id))) where tax_id is not null;

create unique index if not exists products_name_uidx on public.products (lower(btrim(name)));

create unique index if not exists invoices_supplier_number_uidx
  on public.invoices (supplier_id, lower(invoice_number))
  where supplier_id is not null and invoice_number is not null;
create index if not exists invoices_supplier_id_idx on public.invoices (supplier_id);
create index if not exists invoices_invoice_date_idx on public.invoices (invoice_date);

create index if not exists invoice_lines_invoice_id_idx on public.invoice_lines (invoice_id);
create index if not exists invoice_lines_supplier_id_idx on public.invoice_lines (supplier_id);
-- Full FK index (the partial index below only covers published rows).
create index if not exists invoice_lines_product_id_idx on public.invoice_lines (product_id);
-- Latest published cost / price of a product (record_sale cost snapshot).
create index if not exists invoice_lines_product_published_idx
  on public.invoice_lines (product_id, published_at desc)
  where status = 'published';
create index if not exists invoice_lines_status_created_idx on public.invoice_lines (status, created_at);

create index if not exists unloading_events_invoice_line_id_idx on public.unloading_events (invoice_line_id);
create index if not exists unloading_events_shop_created_idx on public.unloading_events (shop_id, created_at);

create index if not exists inventory_ledger_shop_product_idx
  on public.inventory_ledger (shop_id, product_id) include (grams_delta);
create index if not exists inventory_ledger_product_id_idx on public.inventory_ledger (product_id);
create index if not exists inventory_ledger_created_at_idx on public.inventory_ledger (created_at);
create index if not exists inventory_ledger_reference_id_idx on public.inventory_ledger (reference_id);
-- Idempotency: each source document can be posted at most once.
create unique index if not exists inventory_ledger_unloading_ref_uidx
  on public.inventory_ledger (reference_id) where movement_type = 'unloading';
create unique index if not exists inventory_ledger_sale_ref_uidx
  on public.inventory_ledger (reference_id) where movement_type = 'sale';
create unique index if not exists inventory_ledger_transfer_ref_uidx
  on public.inventory_ledger (reference_id, movement_type) where movement_type in ('transfer_in', 'transfer_out');
create unique index if not exists inventory_ledger_spoilage_ref_uidx
  on public.inventory_ledger (reference_id) where movement_type = 'spoilage';

create index if not exists sales_shop_created_idx on public.sales (shop_id, created_at);
create index if not exists sales_created_at_idx on public.sales (created_at);

create index if not exists sale_items_sale_id_idx on public.sale_items (sale_id);
create index if not exists sale_items_product_created_idx on public.sale_items (product_id, created_at);

create index if not exists stock_transfers_status_requested_idx on public.stock_transfers (status, requested_at);
create index if not exists stock_transfers_from_shop_id_idx on public.stock_transfers (from_shop_id);
create index if not exists stock_transfers_to_shop_id_idx on public.stock_transfers (to_shop_id);
create index if not exists stock_transfers_product_id_idx on public.stock_transfers (product_id);

-- calendar_events(event_date): served by the leading column of the unique
-- (event_date, event_name) index calendar_events_date_name_key.
-- purchase_baselines(product_id): served by the leading column of its primary key.

create index if not exists webhook_events_received_at_idx on public.webhook_events (received_at);

create index if not exists auth_pin_attempts_client_created_idx on public.auth_pin_attempts (client_key, created_at);
create index if not exists auth_pin_attempts_created_at_idx on public.auth_pin_attempts (created_at);


-- -----------------------------------------------------------------------------
-- 4. Seed rows required by the application (shops 1..3)
-- -----------------------------------------------------------------------------

insert into public.shops (id, name, address)
values (1, 'Shop 1', 'Zaragoza'), (2, 'Shop 2', 'Zaragoza'), (3, 'Shop 3', 'Zaragoza')
on conflict do nothing;


-- -----------------------------------------------------------------------------
-- 5. Private helpers: defensive jsonb validation (raise INVALID_PAYLOAD)
-- -----------------------------------------------------------------------------

create or replace function private.invalid_payload(p_detail text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  raise exception 'INVALID_PAYLOAD' using detail = p_detail, errcode = 'P0001';
end;
$$;

-- Trims every kind of whitespace (btrim() only strips spaces).
create or replace function private.clean_text(p_value text, p_label text, p_max_len integer, p_required boolean default false)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_text text := nullif(regexp_replace(coalesce(p_value, ''), '^\s+|\s+$', '', 'g'), '');
begin
  if v_text is null then
    if p_required then
      perform private.invalid_payload(format('%s es obligatorio', p_label));
    end if;
    return null;
  end if;
  if char_length(v_text) > p_max_len then
    perform private.invalid_payload(format('%s supera el máximo de %s caracteres', p_label, p_max_len));
  end if;
  return v_text;
end;
$$;

create or replace function private.jsonb_require_object(p_value jsonb, p_label text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    perform private.invalid_payload(format('%s debe ser un objeto JSON', p_label));
  end if;
end;
$$;

create or replace function private.jsonb_array_len(p_value jsonb, p_label text, p_min integer, p_max integer)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_len integer;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'array' then
    perform private.invalid_payload(format('%s debe ser una lista JSON', p_label));
  end if;
  v_len := jsonb_array_length(p_value);
  if v_len < p_min or v_len > p_max then
    perform private.invalid_payload(format('%s debe tener entre %s y %s elementos (tiene %s)', p_label, p_min, p_max, v_len));
  end if;
  return v_len;
end;
$$;

create or replace function private.jsonb_text(p_value jsonb, p_label text, p_max_len integer, p_required boolean default true)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return private.clean_text(null, p_label, p_max_len, p_required);
  end if;
  if jsonb_typeof(p_value) <> 'string' then
    perform private.invalid_payload(format('%s debe ser texto', p_label));
  end if;
  return private.clean_text(p_value #>> '{}', p_label, p_max_len, p_required);
end;
$$;

create or replace function private.jsonb_int(p_value jsonb, p_label text, p_min bigint, p_max bigint, p_required boolean default true)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_num numeric;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    if p_required then
      perform private.invalid_payload(format('%s es obligatorio', p_label));
    end if;
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'number' then
    perform private.invalid_payload(format('%s debe ser un número entero', p_label));
  end if;
  v_num := (p_value #>> '{}')::numeric;
  if v_num <> trunc(v_num) or v_num < p_min or v_num > p_max then
    perform private.invalid_payload(format('%s debe ser un entero entre %s y %s', p_label, p_min, p_max));
  end if;
  return v_num::bigint;
end;
$$;

create or replace function private.jsonb_num(
  p_value jsonb,
  p_label text,
  p_min numeric,
  p_max numeric,
  p_scale integer,
  p_required boolean default true
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_num numeric;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    if p_required then
      perform private.invalid_payload(format('%s es obligatorio', p_label));
    end if;
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'number' then
    perform private.invalid_payload(format('%s debe ser un número', p_label));
  end if;
  v_num := (p_value #>> '{}')::numeric;
  if v_num < p_min or v_num > p_max or v_num <> round(v_num, p_scale) then
    perform private.invalid_payload(
      format('%s debe estar entre %s y %s con un máximo de %s decimales', p_label, p_min, p_max, p_scale)
    );
  end if;
  return v_num;
end;
$$;

-- p_default null => the field is required.
create or replace function private.jsonb_bool(p_value jsonb, p_label text, p_default boolean default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    if p_default is null then
      perform private.invalid_payload(format('%s es obligatorio', p_label));
    end if;
    return p_default;
  end if;
  if jsonb_typeof(p_value) <> 'boolean' then
    perform private.invalid_payload(format('%s debe ser true o false', p_label));
  end if;
  return (p_value #>> '{}')::boolean;
end;
$$;

create or replace function private.jsonb_uuid(p_value jsonb, p_label text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_text text := private.jsonb_text(p_value, p_label, 36, true);
begin
  if v_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform private.invalid_payload(format('%s debe ser un UUID', p_label));
  end if;
  return v_text::uuid;
end;
$$;

create or replace function private.jsonb_category(p_value jsonb, p_label text)
returns public.product_category
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_text text := private.jsonb_text(p_value, p_label, 40, true);
  v_labels text[] := enum_range(null::public.product_category)::text[];
begin
  if not (v_text = any (v_labels)) then
    perform private.invalid_payload(format('%s debe ser uno de: %s', p_label, array_to_string(v_labels, ', ')));
  end if;
  return v_text::public.product_category;
end;
$$;

create or replace function private.jsonb_date(p_value jsonb, p_label text, p_required boolean default true)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_text text := private.jsonb_text(p_value, p_label, 10, p_required);
  v_date date;
begin
  if v_text is null then
    return null;
  end if;
  if v_text !~ '^\d{4}-\d{2}-\d{2}$' then
    perform private.invalid_payload(format('%s debe tener el formato AAAA-MM-DD', p_label));
  end if;
  begin
    v_date := v_text::date;
  exception
    when invalid_datetime_format or datetime_field_overflow then
      perform private.invalid_payload(format('%s no es una fecha válida', p_label));
  end;
  if v_date < date '2000-01-01' or v_date > date '2100-12-31' then
    perform private.invalid_payload(format('%s está fuera de rango', p_label));
  end if;
  return v_date;
end;
$$;

-- Absent / null => empty array.
create or replace function private.jsonb_text_array(p_value jsonb, p_label text, p_max_items integer, p_max_len integer)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out text[] := '{}';
  v_elem jsonb;
  v_idx integer;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return v_out;
  end if;
  perform private.jsonb_array_len(p_value, p_label, 0, p_max_items);
  for v_elem, v_idx in select e.value, e.ordinality::integer from jsonb_array_elements(p_value) with ordinality as e (value, ordinality) loop
    v_out := v_out || private.jsonb_text(v_elem, format('%s[%s]', p_label, v_idx - 1), p_max_len, true);
  end loop;
  return v_out;
end;
$$;

-- Collapses internal whitespace so 'Tomate  Daniela' and 'Tomate Daniela' are one product.
create or replace function private.normalize_name(p_value text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select regexp_replace(regexp_replace(p_value, '^\s+|\s+$', '', 'g'), '\s+', ' ', 'g')
$$;

create or replace function private.require_shop(p_shop_id smallint, p_require_active boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_shop_id is null then
    perform private.invalid_payload('shop_id es obligatorio');
  end if;
  if not exists (
    select 1 from public.shops s where s.id = p_shop_id and (s.is_active or not p_require_active)
  ) then
    raise exception 'SHOP_NOT_FOUND' using detail = format('La tienda %s no existe o está inactiva', p_shop_id), errcode = 'P0001';
  end if;
end;
$$;

create or replace function private.shop_product_grams(p_shop_id smallint, p_product_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(l.grams_delta), 0)::bigint
  from public.inventory_ledger l
  where l.shop_id = p_shop_id and l.product_id = p_product_id
$$;


-- -----------------------------------------------------------------------------
-- 6. Trigger functions + triggers
-- -----------------------------------------------------------------------------

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace trigger products_touch_updated_at
  before update on public.products
  for each row execute function private.touch_updated_at();
create or replace trigger invoices_touch_updated_at
  before update on public.invoices
  for each row execute function private.touch_updated_at();
create or replace trigger invoice_lines_touch_updated_at
  before update on public.invoice_lines
  for each row execute function private.touch_updated_at();
create or replace trigger purchase_baselines_touch_updated_at
  before update on public.purchase_baselines
  for each row execute function private.touch_updated_at();

-- A published line has posted grams to the ledger and is the cost source for
-- sales: its quantities, cost and status are frozen, and it cannot be deleted.
create or replace function private.invoice_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'published' then
      raise exception 'INVOICE_LINE_PUBLISHED'
        using detail = format('La línea %s ya está publicada y no se puede borrar', old.id), errcode = 'P0001';
    end if;
    return old;
  end if;

  if old.status = 'published' and (
    new.status is distinct from old.status
    or new.published_at is distinct from old.published_at
    or new.invoice_id is distinct from old.invoice_id
    or new.product_id is distinct from old.product_id
    or new.crates_bought is distinct from old.crates_bought
    or new.total_weight_grams is distinct from old.total_weight_grams
    or new.cost_per_kg is distinct from old.cost_per_kg
  ) then
    raise exception 'INVOICE_LINE_PUBLISHED'
      using detail = format('La línea %s ya está publicada: producto, cajas, peso, coste y estado son definitivos', old.id),
            errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace trigger invoice_lines_guard
  before update or delete on public.invoice_lines
  for each row execute function private.invoice_lines_guard();

-- Keeps invoice_lines.crates_unloaded = sum(confirmed_crates) of its events.
-- The line's CHECK (crates_unloaded between 0 and crates_bought) rejects over-unloading.
create or replace function private.unloading_events_sync_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.invoice_lines
       set crates_unloaded = crates_unloaded + new.confirmed_crates
     where id = new.invoice_line_id;
    return new;
  end if;
  update public.invoice_lines
     set crates_unloaded = crates_unloaded - old.confirmed_crates
   where id = old.invoice_line_id;
  return old;
end;
$$;

create or replace trigger unloading_events_sync_line
  after insert or delete on public.unloading_events
  for each row execute function private.unloading_events_sync_line();

-- Events are immutable except: photo_url, and posted_to_ledger_at going null -> not null.
-- Posted events can never be deleted (their grams are in the ledger).
create or replace function private.unloading_events_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.posted_to_ledger_at is not null then
      raise exception 'UNLOADING_ALREADY_POSTED'
        using detail = format('La descarga %s ya está en el inventario y no se puede deshacer', old.id), errcode = 'P0001';
    end if;
    return old;
  end if;

  if new.id is distinct from old.id
     or new.invoice_line_id is distinct from old.invoice_line_id
     or new.shop_id is distinct from old.shop_id
     or new.ai_detected_crates is distinct from old.ai_detected_crates
     or new.confirmed_crates is distinct from old.confirmed_crates
     or new.created_at is distinct from old.created_at
     or (old.posted_to_ledger_at is not null and new.posted_to_ledger_at is distinct from old.posted_to_ledger_at)
  then
    raise exception 'UNLOADING_EVENT_IMMUTABLE'
      using detail = 'Solo se pueden cambiar photo_url y la marca de contabilización (una vez)', errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace trigger unloading_events_guard
  before update or delete on public.unloading_events
  for each row execute function private.unloading_events_guard();

create or replace function private.inventory_ledger_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'LEDGER_APPEND_ONLY'
    using detail = format('inventory_ledger es de solo inserción (%s rechazado); registra un movimiento compensatorio', tg_op),
          errcode = 'P0001';
end;
$$;

create or replace trigger inventory_ledger_no_update_delete
  before update or delete on public.inventory_ledger
  for each row execute function private.inventory_ledger_append_only();
create or replace trigger inventory_ledger_no_truncate
  before truncate on public.inventory_ledger
  for each statement execute function private.inventory_ledger_append_only();

-- Once approved/rejected, a transfer's ledger effect is final.
create or replace function private.stock_transfers_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status <> 'pending' and (
    new.status is distinct from old.status
    or new.resolved_at is distinct from old.resolved_at
    or new.from_shop_id is distinct from old.from_shop_id
    or new.to_shop_id is distinct from old.to_shop_id
    or new.product_id is distinct from old.product_id
    or new.crates_requested is distinct from old.crates_requested
    or new.grams_amount is distinct from old.grams_amount
  ) then
    raise exception 'TRANSFER_ALREADY_RESOLVED'
      using detail = format('El traspaso %s ya está %s', old.id, old.status), errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace trigger stock_transfers_guard
  before update on public.stock_transfers
  for each row execute function private.stock_transfers_guard();


-- -----------------------------------------------------------------------------
-- 7. Views (§3.4) — security_invoker: callers see only what RLS lets them see.
-- -----------------------------------------------------------------------------

create or replace view public.v_shop_live_inventory
with (security_invoker = true)
as
with balances as (
  select l.shop_id,
         l.product_id,
         sum(l.grams_delta)::bigint as remaining_grams,
         max(l.created_at) as last_movement_at
  from public.inventory_ledger l
  group by l.shop_id, l.product_id
)
select s.id as shop_id,
       s.name as shop_name,
       p.id as product_id,
       p.name as product_name,
       p.category_bracket,
       p.is_active,
       p.is_promo,
       p.default_crate_weight_grams,
       p.current_retail_price_per_kg,
       coalesce(b.remaining_grams, 0)::bigint as remaining_grams,
       round(coalesce(b.remaining_grams, 0)::numeric / 1000, 3)::numeric(12, 3) as remaining_kg,
       round(coalesce(b.remaining_grams, 0)::numeric / p.default_crate_weight_grams, 1)::numeric(10, 1) as remaining_crates,
       b.last_movement_at
from public.shops s
cross join public.products p
left join balances b on b.shop_id = s.id and b.product_id = p.id
where s.is_active
  and (p.is_active or exists (select 1 from public.inventory_ledger x where x.product_id = p.id));

comment on view public.v_shop_live_inventory is
  'Live stock per active shop x product (products that are active or have ledger rows); zero-stock rows included.';

-- §S7 verbatim semantics (Madrid day). gross_margin_eur is null when no line of
-- the group has a cost snapshot (price - null = null, ignored by sum).
create or replace view public.v_daily_shop_sales
with (security_invoker = true)
as
select (s.created_at at time zone 'Europe/Madrid')::date as day,
       s.shop_id,
       count(distinct s.id) as tickets,
       count(si.id) as line_items,
       round(sum(si.line_total), 2) as revenue,
       round(sum(si.line_total) / nullif(count(distinct s.id), 0), 2) as avg_basket,
       round(sum((si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * (si.grams_sold / 1000.0)), 2) as gross_margin_eur
from public.sales s
join public.sale_items si on si.sale_id = s.id
group by 1, 2;

comment on view public.v_daily_shop_sales is 'Daily sales per shop and Europe/Madrid day (spec §S7).';

-- calendar_events with affected_product_patterns resolved: affected_product_ids =
-- DISTINCT (stored ids ∪ products whose lower(name) LIKE any lower(pattern)).
-- A row that targets products (ids or patterns) but currently matches none and has
-- no category is omitted: consumers read "no ids and no categories" as "applies to
-- everything", so e.g. 'Nochevieja – uvas' must not inflate every product before
-- the first factura creates 'Uva Blanca'. Closures (shops_closed) are always kept.
create or replace view public.v_calendar_events
with (security_invoker = true)
as
select ce.id,
       ce.event_date,
       ce.event_name,
       ce.demand_multiplier,
       ce.affected_categories,
       r.product_ids as affected_product_ids,
       ce.affected_product_patterns,
       ce.shops_closed,
       ce.created_at
from public.calendar_events ce
cross join lateral (
  select coalesce(array_agg(distinct t.id order by t.id), '{}'::uuid[]) as product_ids
    from (
      select x.id from unnest(ce.affected_product_ids) as x (id)
      union
      select p.id
        from public.products p
       where exists (
         select 1
           from unnest(ce.affected_product_patterns) as pat (pattern)
          where lower(p.name) like lower(pat.pattern)
       )
    ) t
) r
where cardinality(r.product_ids) > 0
   or cardinality(ce.affected_categories) > 0
   or ce.shops_closed
   or (cardinality(ce.affected_product_ids) = 0 and cardinality(ce.affected_product_patterns) = 0);

comment on view public.v_calendar_events is
  'calendar_events with affected_product_patterns resolved into affected_product_ids (spec §S5.3 d). Targeted rows '
  'that match no product (and no category, not a closure) are omitted, so empty ids + empty categories always means '
  '"applies to everything".';


-- -----------------------------------------------------------------------------
-- 8. Internal posting helpers
-- -----------------------------------------------------------------------------

-- Posts every unposted unloading event of a PUBLISHED line to the ledger, in
-- (created_at, id) order. Exact apportioning: with cumulative crates c, the
-- line has posted floor(c * total / crates_bought) grams, so a fully unloaded
-- line posts exactly total_weight_grams. Caller must hold the line lock.
create or replace function private.post_unloading_events(
  p_invoice_line_id uuid,
  out ledger_rows integer,
  out grams_posted bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_line record;
  v_event record;
  v_cum_before bigint;
  v_cum_after bigint;
  v_grams bigint;
begin
  ledger_rows := 0;
  grams_posted := 0;

  select l.id, l.product_id, l.crates_bought, l.total_weight_grams, l.status
    into v_line
    from public.invoice_lines l
   where l.id = p_invoice_line_id;
  if not found or v_line.status <> 'published' then
    raise exception 'INVOICE_LINE_NOT_PUBLISHED'
      using detail = format('La línea %s no está publicada', p_invoice_line_id), errcode = 'P0001';
  end if;

  select coalesce(sum(e.confirmed_crates), 0)
    into v_cum_after
    from public.unloading_events e
   where e.invoice_line_id = p_invoice_line_id
     and e.posted_to_ledger_at is not null;

  for v_event in
    select e.id, e.shop_id, e.confirmed_crates
      from public.unloading_events e
     where e.invoice_line_id = p_invoice_line_id
       and e.posted_to_ledger_at is null
     order by e.created_at, e.id
       for update
  loop
    v_cum_before := v_cum_after;
    v_cum_after := v_cum_before + v_event.confirmed_crates;
    v_grams := floor(v_cum_after::numeric * v_line.total_weight_grams / v_line.crates_bought)::bigint
             - floor(v_cum_before::numeric * v_line.total_weight_grams / v_line.crates_bought)::bigint;

    -- Zero only for absurd inputs (fewer grams than crates): nothing to post.
    if v_grams > 0 then
      insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, note)
      values (v_event.shop_id, v_line.product_id, v_grams, 'unloading', v_event.id, format('invoice_line:%s', v_line.id));
      ledger_rows := ledger_rows + 1;
      grams_posted := grams_posted + v_grams;
    end if;

    update public.unloading_events set posted_to_ledger_at = now() where id = v_event.id;
  end loop;
end;
$$;

create or replace function private.transfer_result(p_transfer_id uuid, p_already_resolved boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'transfer_id', t.id,
    'status', t.status,
    'from_shop_id', t.from_shop_id,
    'to_shop_id', t.to_shop_id,
    'product_id', t.product_id,
    'product_name', p.name,
    'crates_requested', t.crates_requested,
    'grams_amount', t.grams_amount,
    'already_resolved', p_already_resolved,
    'from_remaining_grams', private.shop_product_grams(t.from_shop_id, t.product_id),
    'to_remaining_grams', private.shop_product_grams(t.to_shop_id, t.product_id)
  )
  from public.stock_transfers t
  join public.products p on p.id = t.product_id
  where t.id = p_transfer_id
$$;

-- Lines in insertion order (created_at is strictly increasing per invoice, see ingest).
create or replace function private.invoice_summary(p_invoice_id uuid, p_duplicate boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'invoice_id', p_invoice_id,
    'duplicate', p_duplicate,
    'lines', coalesce(
      (select jsonb_agg(
                jsonb_build_object(
                  'invoice_line_id', l.id,
                  'product_id', l.product_id,
                  'product_name', p.name,
                  'needs_review', l.needs_review
                )
                order by l.created_at, l.id
              )
         from public.invoice_lines l
         join public.products p on p.id = l.product_id
        where l.invoice_id = p_invoice_id),
      '[]'::jsonb
    )
  )
$$;

-- True for the shared placeholder supplier of unidentified facturas: UNKNOWN_SUPPLIER_NAME in
-- src/lib/ai/invoice-postprocess.ts (tests/sql/invoices.test.ts checks the two match).
create or replace function private.is_placeholder_supplier_name(p_name text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select lower(btrim(coalesce(p_name, ''))) = 'proveedor sin identificar'
$$;

-- Find-or-create a supplier by tax id, else by case-insensitive name.
-- The placeholder supplier of unidentified facturas (src/lib/ai UNKNOWN_SUPPLIER_NAME)
-- is shared by every unreadable header: it never receives a tax id, otherwise the
-- first tax id read without a name would bind all later unidentified documents to it.
create or replace function private.upsert_supplier(p_name text, p_tax_id text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_existing_tax text;
  v_placeholder boolean := private.is_placeholder_supplier_name(p_name);
begin
  if p_tax_id is not null then
    select s.id into v_id from public.suppliers s where upper(btrim(s.tax_id)) = p_tax_id;
    if found then
      return v_id;
    end if;
  end if;

  select s.id, s.tax_id into v_id, v_existing_tax
    from public.suppliers s
   where lower(btrim(s.name)) = lower(p_name);
  if found then
    if v_existing_tax is null and p_tax_id is not null and not v_placeholder then
      update public.suppliers set tax_id = p_tax_id where id = v_id;
    end if;
    return v_id;
  end if;

  insert into public.suppliers (name, tax_id) values (p_name, case when v_placeholder then null else p_tax_id end)
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    -- Lost a race with a concurrent insert of the same supplier.
    select s.id into v_id
      from public.suppliers s
     where (p_tax_id is not null and upper(btrim(s.tax_id)) = p_tax_id)
        or lower(btrim(s.name)) = lower(p_name)
     order by (p_tax_id is not null and upper(btrim(s.tax_id)) = p_tax_id) desc
     limit 1;
  end if;
  return v_id;
end;
$$;

-- Find-or-create a product by case-insensitive name. New products are inactive.
create or replace function private.upsert_product(
  p_name text,
  p_category public.product_category,
  p_crate_weight_grams integer,
  p_price_per_kg numeric
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select p.id into v_id from public.products p where lower(btrim(p.name)) = lower(p_name);
  if found then
    return v_id;
  end if;

  insert into public.products (name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active)
  values (p_name, p_category, p_crate_weight_grams, p_price_per_kg, false)
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    select p.id into v_id from public.products p where lower(btrim(p.name)) = lower(p_name);
  end if;
  return v_id;
end;
$$;

-- Replay of a spoilage event already in the ledger (record_spoilage idempotency).
-- null = not recorded yet. A different shop/product/grams under the same event id
-- is a client bug: SPOILAGE_ID_CONFLICT instead of silently dropping the second merma.
create or replace function private.spoilage_replay(p_event_id uuid, p_shop_id smallint, p_product_id uuid, p_grams integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  select l.id, l.shop_id, l.product_id, l.grams_delta
    into v_row
    from public.inventory_ledger l
   where l.reference_id = p_event_id and l.movement_type = 'spoilage';
  if not found then
    return null;
  end if;
  if v_row.shop_id is distinct from p_shop_id
     or v_row.product_id is distinct from p_product_id
     or -v_row.grams_delta is distinct from p_grams::bigint then
    raise exception 'SPOILAGE_ID_CONFLICT'
      using detail = format('La merma %s ya está registrada con otra tienda, producto o peso', p_event_id), errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'ledger_id', v_row.id,
    'duplicate', true,
    'remaining_grams', private.shop_product_grams(v_row.shop_id, v_row.product_id)
  );
end;
$$;


-- -----------------------------------------------------------------------------
-- 9. RPC functions (§3.5). Creation order = order in database.types.ts.
-- -----------------------------------------------------------------------------

-- record_sale ------------------------------------------------------------------
create or replace function public.record_sale(
  p_shop_id smallint,
  p_payment_method public.payment_method,
  p_items jsonb,
  p_sale_id uuid default gen_random_uuid(),
  p_sold_at timestamptz default now(),
  p_device_id text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_sold_at timestamptz;
  v_device_id text;
  v_existing record;
  v_inserted_id uuid;
  v_item jsonb;
  v_idx integer;
  v_label text;
  v_product_ids uuid[] := '{}';
  v_grams bigint[] := '{}';
  v_prices numeric[] := '{}';
  v_total numeric := 0;
  v_missing text;
begin
  if p_sale_id is null then
    perform private.invalid_payload('p_sale_id es obligatorio');
  end if;
  if p_payment_method is null then
    perform private.invalid_payload('p_payment_method es obligatorio');
  end if;
  -- Any existing shop (even inactive): an offline-queued sale must never be lost.
  perform private.require_shop(p_shop_id, false);

  -- Idempotent replay (offline queue retries): checked before age/payload so an
  -- already-recorded sale is always acknowledged.
  select s.id, s.shop_id, s.total_amount into v_existing from public.sales s where s.id = p_sale_id;
  if found then
    if v_existing.shop_id <> p_shop_id then
      raise exception 'SALE_ID_CONFLICT'
        using detail = format('El ticket %s ya existe en otra tienda', p_sale_id), errcode = 'P0001';
    end if;
    return jsonb_build_object('sale_id', v_existing.id, 'total_amount', v_existing.total_amount, 'duplicate', true);
  end if;

  v_sold_at := least(coalesce(p_sold_at, v_now), v_now);
  if v_sold_at < v_now - interval '30 days' then
    raise exception 'SALE_TOO_OLD'
      using detail = format('La venta es de %s, hace más de 30 días', v_sold_at), errcode = 'P0001';
  end if;
  v_device_id := private.clean_text(p_device_id, 'p_device_id', 128, false);

  perform private.jsonb_array_len(p_items, 'p_items', 1, 200);
  for v_item, v_idx in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_items) with ordinality as e (value, ordinality)
  loop
    v_label := format('p_items[%s]', v_idx - 1);
    perform private.jsonb_require_object(v_item, v_label);
    v_product_ids := v_product_ids || private.jsonb_uuid(v_item -> 'product_id', v_label || '.product_id');
    v_grams := v_grams || private.jsonb_int(v_item -> 'grams_sold', v_label || '.grams_sold', 1, 100000);
    v_prices := v_prices || private.jsonb_num(v_item -> 'price_per_kg', v_label || '.price_per_kg', 0, 999.99, 2);
    -- Server-authoritative line total: round(grams × €/kg / 1000, 2), half away from zero.
    v_total := v_total + round(v_grams[v_idx]::numeric * v_prices[v_idx] / 1000, 2);
  end loop;

  select string_agg(distinct x.id::text, ', ')
    into v_missing
    from unnest(v_product_ids) as x (id)
   where not exists (select 1 from public.products p where p.id = x.id);
  if v_missing is not null then
    raise exception 'UNKNOWN_PRODUCT' using detail = format('Productos desconocidos: %s', v_missing), errcode = 'P0001';
  end if;

  -- A concurrent replay of the same id waits on the PK, then does nothing.
  insert into public.sales (id, shop_id, total_amount, payment_method, device_id, created_at, received_at)
  values (p_sale_id, p_shop_id, v_total, p_payment_method, v_device_id, v_sold_at, v_now)
  on conflict (id) do nothing
  returning id into v_inserted_id;

  if v_inserted_id is null then
    select s.id, s.shop_id, s.total_amount into v_existing from public.sales s where s.id = p_sale_id;
    if v_existing.shop_id <> p_shop_id then
      raise exception 'SALE_ID_CONFLICT'
        using detail = format('El ticket %s ya existe en otra tienda', p_sale_id), errcode = 'P0001';
    end if;
    return jsonb_build_object('sale_id', v_existing.id, 'total_amount', v_existing.total_amount, 'duplicate', true);
  end if;

  with items as (
    insert into public.sale_items (sale_id, product_id, grams_sold, price_per_kg_snapshot, cost_per_kg_snapshot, line_total, created_at)
    select p_sale_id,
           t.product_id,
           t.grams,
           t.price,
           (select il.cost_per_kg
              from public.invoice_lines il
             where il.product_id = t.product_id and il.status = 'published'
             order by il.published_at desc, il.created_at desc, il.id desc
             limit 1),
           round(t.grams::numeric * t.price / 1000, 2),
           v_sold_at
      from unnest(v_product_ids, v_grams, v_prices) with ordinality as t (product_id, grams, price, n)
     order by t.n
    returning id, product_id, grams_sold
  )
  insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id)
  select p_shop_id, items.product_id, -items.grams_sold, 'sale', items.id
    from items;

  return jsonb_build_object('sale_id', p_sale_id, 'total_amount', v_total, 'duplicate', false);
end;
$$;

comment on function public.record_sale(smallint, public.payment_method, jsonb, uuid, timestamptz, text) is
  'Atomic, idempotent checkout (spec §S1/§S4). p_items = [{product_id, grams_sold, price_per_kg}] (1..200). '
  'Recomputes line totals server-side, snapshots the latest published cost and writes one negative ledger row per item. '
  'Never blocks on negative stock. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND, SALE_ID_CONFLICT, SALE_TOO_OLD, UNKNOWN_PRODUCT.';

-- approve_stock_transfer --------------------------------------------------------
create or replace function public.approve_stock_transfer(transfer_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_transfer record;
begin
  if approve_stock_transfer.transfer_id is null then
    perform private.invalid_payload('transfer_id es obligatorio');
  end if;

  select t.id, t.status, t.from_shop_id, t.to_shop_id, t.product_id, t.grams_amount
    into v_transfer
    from public.stock_transfers t
   where t.id = approve_stock_transfer.transfer_id
     for update;
  if not found then
    raise exception 'TRANSFER_NOT_FOUND'
      using detail = format('No existe el traspaso %s', approve_stock_transfer.transfer_id), errcode = 'P0001';
  end if;

  if v_transfer.status = 'rejected' then
    raise exception 'TRANSFER_ALREADY_REJECTED'
      using detail = format('El traspaso %s ya fue rechazado', v_transfer.id), errcode = 'P0001';
  end if;
  if v_transfer.status = 'approved' then
    -- Webhook retry / double tap: no new ledger rows.
    return private.transfer_result(v_transfer.id, true);
  end if;

  update public.stock_transfers
     set status = 'approved', resolved_at = now()
   where id = v_transfer.id;

  insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, note)
  values
    (v_transfer.from_shop_id, v_transfer.product_id, -v_transfer.grams_amount, 'transfer_out', v_transfer.id,
     format('Traspaso a tienda %s', v_transfer.to_shop_id)),
    (v_transfer.to_shop_id, v_transfer.product_id, v_transfer.grams_amount, 'transfer_in', v_transfer.id,
     format('Traspaso desde tienda %s', v_transfer.from_shop_id));

  return private.transfer_result(v_transfer.id, false);
end;
$$;

comment on function public.approve_stock_transfer(uuid) is
  'Approves a pending transfer and writes the paired transfer_out/transfer_in ledger rows (spec §S1). Idempotent: '
  'already approved -> already_resolved:true without new rows. Errors: TRANSFER_NOT_FOUND, TRANSFER_ALREADY_REJECTED.';

-- reject_stock_transfer ---------------------------------------------------------
create or replace function public.reject_stock_transfer(transfer_id uuid, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_transfer record;
  v_reason text;
begin
  if reject_stock_transfer.transfer_id is null then
    perform private.invalid_payload('transfer_id es obligatorio');
  end if;
  v_reason := private.clean_text(p_reason, 'p_reason', 500, false);

  select t.id, t.status
    into v_transfer
    from public.stock_transfers t
   where t.id = reject_stock_transfer.transfer_id
     for update;
  if not found then
    raise exception 'TRANSFER_NOT_FOUND'
      using detail = format('No existe el traspaso %s', reject_stock_transfer.transfer_id), errcode = 'P0001';
  end if;

  if v_transfer.status = 'approved' then
    raise exception 'TRANSFER_ALREADY_APPROVED'
      using detail = format('El traspaso %s ya fue aprobado', v_transfer.id), errcode = 'P0001';
  end if;
  if v_transfer.status = 'rejected' then
    return private.transfer_result(v_transfer.id, true);
  end if;

  update public.stock_transfers
     set status = 'rejected', resolved_at = now(), resolution_note = v_reason
   where id = v_transfer.id;

  return private.transfer_result(v_transfer.id, false);
end;
$$;

comment on function public.reject_stock_transfer(uuid, text) is
  'Rejects a pending transfer (no ledger rows). Idempotent for already rejected. '
  'Errors: TRANSFER_NOT_FOUND, TRANSFER_ALREADY_APPROVED.';

-- request_stock_transfer --------------------------------------------------------
create or replace function public.request_stock_transfer(
  p_from_shop_id smallint,
  p_to_shop_id smallint,
  p_product_id uuid,
  p_crates_requested integer,
  p_requested_by text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_crate_weight integer;
  v_requested_by text;
  v_transfer public.stock_transfers;
begin
  perform private.require_shop(p_from_shop_id, true);
  perform private.require_shop(p_to_shop_id, true);
  if p_from_shop_id = p_to_shop_id then
    perform private.invalid_payload('La tienda que da y la que recibe deben ser distintas');
  end if;
  if p_product_id is null then
    perform private.invalid_payload('p_product_id es obligatorio');
  end if;
  if p_crates_requested is null or p_crates_requested < 1 or p_crates_requested > 1000 then
    perform private.invalid_payload('p_crates_requested debe ser un entero entre 1 y 1000');
  end if;
  v_requested_by := private.clean_text(p_requested_by, 'p_requested_by', 120, false);

  select p.default_crate_weight_grams into v_crate_weight from public.products p where p.id = p_product_id;
  if not found then
    raise exception 'UNKNOWN_PRODUCT' using detail = format('No existe el producto %s', p_product_id), errcode = 'P0001';
  end if;

  -- Serialises concurrent double taps for the same route so the dedupe below is exact.
  perform pg_advisory_xact_lock(hashtextextended(format('stock_transfer:%s:%s:%s', p_from_shop_id, p_to_shop_id, p_product_id), 0));

  select t.* into v_transfer
    from public.stock_transfers t
   where t.status = 'pending'
     and t.from_shop_id = p_from_shop_id
     and t.to_shop_id = p_to_shop_id
     and t.product_id = p_product_id
     and t.crates_requested = p_crates_requested
     and t.requested_at > now() - interval '2 minutes'
   order by t.requested_at desc
   limit 1;
  if found then
    return jsonb_build_object('transfer', to_jsonb(v_transfer), 'duplicate', true);
  end if;

  insert into public.stock_transfers (from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, requested_by)
  values (p_from_shop_id, p_to_shop_id, p_product_id, p_crates_requested,
          p_crates_requested::bigint * v_crate_weight, v_requested_by)
  returning * into v_transfer;

  return jsonb_build_object('transfer', to_jsonb(v_transfer), 'duplicate', false);
end;
$$;

comment on function public.request_stock_transfer(smallint, smallint, uuid, integer, text) is
  'Creates a pending transfer (grams = crates x default crate weight). An identical pending request from the last '
  '2 minutes is returned with duplicate:true. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND, UNKNOWN_PRODUCT.';

-- ingest_parsed_invoice ---------------------------------------------------------
create or replace function public.ingest_parsed_invoice(p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_supplier_name text;
  v_tax_id text;
  v_invoice_number text;
  v_invoice_date date;
  v_paths text[];
  v_line jsonb;
  v_idx integer;
  v_label text;
  v_raw text[] := '{}';
  v_names text[] := '{}';
  v_categories public.product_category[] := '{}';
  v_brands text[] := '{}';
  v_crates integer[] := '{}';
  v_weights bigint[] := '{}';
  v_costs numeric[] := '{}';
  v_markups numeric[] := '{}';
  v_prices numeric[] := '{}';
  v_reviews boolean[] := '{}';
  v_supplier_id uuid;
  v_invoice_id uuid;
  v_product_id uuid;
  v_ts timestamptz := '-infinity';
begin
  -- 1. Validate the whole payload before writing anything.
  perform private.jsonb_require_object(p_payload, 'p_payload');
  v_supplier_name := private.normalize_name(private.jsonb_text(p_payload -> 'supplier_name', 'supplier_name', 120, true));
  v_tax_id := nullif(upper(regexp_replace(
    coalesce(private.jsonb_text(p_payload -> 'supplier_tax_id', 'supplier_tax_id', 20, false), ''),
    '[^0-9A-Za-z]', '', 'g')), '');
  v_invoice_number := private.jsonb_text(p_payload -> 'invoice_number', 'invoice_number', 60, false);
  v_invoice_date := private.jsonb_date(p_payload -> 'invoice_date', 'invoice_date', false);
  v_paths := private.jsonb_text_array(p_payload -> 'source_image_paths', 'source_image_paths', 16, 512);
  perform private.jsonb_array_len(p_payload -> 'lines', 'lines', 1, 200);

  for v_line, v_idx in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_payload -> 'lines') with ordinality as e (value, ordinality)
  loop
    v_label := format('lines[%s]', v_idx - 1);
    perform private.jsonb_require_object(v_line, v_label);
    v_raw := v_raw || coalesce(private.jsonb_text(v_line -> 'raw_product_name', v_label || '.raw_product_name', 200, false), '');
    v_names := v_names || private.normalize_name(
      private.jsonb_text(v_line -> 'normalized_product_name', v_label || '.normalized_product_name', 120, true));
    v_categories := v_categories || private.jsonb_category(v_line -> 'category_bracket', v_label || '.category_bracket');
    v_brands := array_append(v_brands, private.jsonb_text(v_line -> 'brand_on_invoice', v_label || '.brand_on_invoice', 120, false));
    v_crates := v_crates || private.jsonb_int(v_line -> 'crates_bought', v_label || '.crates_bought', 1, 10000)::integer;
    v_weights := v_weights || private.jsonb_int(v_line -> 'total_weight_grams', v_label || '.total_weight_grams', 1, 100000000);
    v_costs := v_costs || private.jsonb_num(v_line -> 'cost_per_kg', v_label || '.cost_per_kg', 0, 999.9999, 4);
    v_markups := v_markups || coalesce(
      private.jsonb_num(v_line -> 'markup_percent', v_label || '.markup_percent', -99.99, 999.99, 2, false), 35.00);
    v_prices := v_prices || private.jsonb_num(
      v_line -> 'final_retail_price_per_kg', v_label || '.final_retail_price_per_kg', 0, 999.99, 2);
    v_reviews := v_reviews || private.jsonb_bool(v_line -> 'needs_review', v_label || '.needs_review', false);
    if v_weights[v_idx] < v_crates[v_idx] then
      perform private.invalid_payload(format('%s.total_weight_grams no puede ser menor que crates_bought', v_label));
    end if;
  end loop;

  -- 2. Supplier, then re-scan detection on (supplier, invoice_number).
  v_supplier_id := private.upsert_supplier(v_supplier_name, v_tax_id);

  -- Unidentified facturas all share the placeholder supplier, so their numbers say nothing
  -- about re-scans (two unrelated tickets can both be "125"). A CIF that resolved to a real
  -- supplier keeps its number, and with it the duplicate check.
  if exists (select 1 from public.suppliers s
              where s.id = v_supplier_id and private.is_placeholder_supplier_name(s.name)) then
    v_invoice_number := null;
  end if;

  if v_invoice_number is not null then
    select i.id into v_invoice_id
      from public.invoices i
     where i.supplier_id = v_supplier_id and lower(i.invoice_number) = lower(v_invoice_number);
    if found then
      return private.invoice_summary(v_invoice_id, true);
    end if;
  end if;

  insert into public.invoices (supplier_id, invoice_number, invoice_date, source, source_image_paths)
  values (v_supplier_id, v_invoice_number, coalesce(v_invoice_date, (now() at time zone 'Europe/Madrid')::date), 'ai', v_paths)
  on conflict do nothing
  returning id into v_invoice_id;

  if v_invoice_id is null then
    -- A concurrent request ingested the same factura first.
    select i.id into v_invoice_id
      from public.invoices i
     where i.supplier_id = v_supplier_id and lower(i.invoice_number) = lower(v_invoice_number);
    return private.invoice_summary(v_invoice_id, true);
  end if;

  -- 3. Products + draft lines. created_at strictly increases so payload order is preserved.
  for v_idx in 1 .. coalesce(array_length(v_names, 1), 0) loop
    v_product_id := private.upsert_product(
      v_names[v_idx],
      v_categories[v_idx],
      round(v_weights[v_idx]::numeric / v_crates[v_idx])::integer,
      v_prices[v_idx]
    );
    v_ts := greatest(clock_timestamp(), v_ts + interval '1 microsecond');
    insert into public.invoice_lines (
      invoice_id, supplier_id, product_id, raw_product_name, brand_name, crates_bought, total_weight_grams,
      cost_per_kg, markup_percent, final_retail_price_per_kg, needs_review, created_at, updated_at
    )
    values (
      v_invoice_id, v_supplier_id, v_product_id, v_raw[v_idx], v_brands[v_idx], v_crates[v_idx], v_weights[v_idx],
      v_costs[v_idx], v_markups[v_idx], v_prices[v_idx], v_reviews[v_idx], v_ts, v_ts
    );
  end loop;

  return private.invoice_summary(v_invoice_id, false);
end;
$$;

comment on function public.ingest_parsed_invoice(jsonb) is
  'Stores an AI-parsed factura as a draft invoice (spec §S2). Upserts the supplier (tax id, else name) and products '
  '(by name; new ones inactive). Re-scanning the same (supplier, invoice_number) returns the existing invoice with '
  'duplicate:true and writes nothing. Errors: INVALID_PAYLOAD.';

-- record_unloading_event --------------------------------------------------------
create or replace function public.record_unloading_event(
  p_invoice_line_id uuid,
  p_shop_id smallint,
  p_confirmed_crates integer,
  p_ai_detected_crates integer default null,
  p_photo_url text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_line record;
  v_remaining integer;
  v_photo_url text;
  v_event_id uuid;
  v_created_at timestamptz;
  v_posted boolean := false;
begin
  if p_invoice_line_id is null then
    perform private.invalid_payload('p_invoice_line_id es obligatorio');
  end if;
  if p_confirmed_crates is null or p_confirmed_crates < 1 or p_confirmed_crates > 10000 then
    perform private.invalid_payload('p_confirmed_crates debe ser un entero entre 1 y 10000');
  end if;
  if p_ai_detected_crates is not null and (p_ai_detected_crates < 0 or p_ai_detected_crates > 10000) then
    perform private.invalid_payload('p_ai_detected_crates debe ser un entero entre 0 y 10000');
  end if;
  v_photo_url := private.clean_text(p_photo_url, 'p_photo_url', 1024, false);
  perform private.require_shop(p_shop_id, true);

  select l.id, l.crates_bought, l.crates_unloaded, l.status
    into v_line
    from public.invoice_lines l
   where l.id = p_invoice_line_id
     for update;
  if not found then
    raise exception 'INVOICE_LINE_NOT_FOUND'
      using detail = format('No existe la línea de factura %s', p_invoice_line_id), errcode = 'P0001';
  end if;

  v_remaining := v_line.crates_bought - v_line.crates_unloaded;
  if p_confirmed_crates > v_remaining then
    raise exception 'CRATES_EXCEED_REMAINING'
      using detail = format('Quedan %s cajas sin descargar en la factura; se intentaron registrar %s',
                            v_remaining, p_confirmed_crates),
            errcode = 'P0001';
  end if;

  -- Strictly increasing per line, so ledger posting order = recording order.
  select greatest(clock_timestamp(), coalesce(max(e.created_at), '-infinity') + interval '1 microsecond')
    into v_created_at
    from public.unloading_events e
   where e.invoice_line_id = v_line.id;

  insert into public.unloading_events (invoice_line_id, shop_id, ai_detected_crates, confirmed_crates, photo_url, created_at)
  values (v_line.id, p_shop_id, p_ai_detected_crates, p_confirmed_crates, v_photo_url, v_created_at)
  returning id into v_event_id;

  if v_line.status = 'published' then
    perform private.post_unloading_events(v_line.id);
    v_posted := true;
  end if;

  return jsonb_build_object(
    'unloading_event_id', v_event_id,
    'invoice_line_id', v_line.id,
    'shop_id', p_shop_id,
    'crates_bought', v_line.crates_bought,
    'crates_unloaded', v_line.crates_unloaded + p_confirmed_crates,
    'remaining_unallocated_crates', v_remaining - p_confirmed_crates,
    'posted_to_ledger', v_posted
  );
end;
$$;

comment on function public.record_unloading_event(uuid, smallint, integer, integer, text) is
  'Records crates of an invoice line unloaded at a shop (spec §S3). Posts to the ledger at once if the line is already '
  'published. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND, INVOICE_LINE_NOT_FOUND, CRATES_EXCEED_REMAINING.';

-- delete_unloading_event --------------------------------------------------------
create or replace function public.delete_unloading_event(p_event_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_line_id uuid;
  v_event record;
  v_crates_unloaded integer;
begin
  if p_event_id is null then
    perform private.invalid_payload('p_event_id es obligatorio');
  end if;

  select e.invoice_line_id into v_line_id from public.unloading_events e where e.id = p_event_id;
  if not found then
    raise exception 'UNLOADING_EVENT_NOT_FOUND'
      using detail = format('No existe la descarga %s', p_event_id), errcode = 'P0001';
  end if;

  -- Same lock order as publish / record: line first, then its events.
  perform 1 from public.invoice_lines l where l.id = v_line_id for update;
  select e.id, e.posted_to_ledger_at into v_event from public.unloading_events e where e.id = p_event_id for update;
  if not found then
    raise exception 'UNLOADING_EVENT_NOT_FOUND'
      using detail = format('No existe la descarga %s', p_event_id), errcode = 'P0001';
  end if;
  if v_event.posted_to_ledger_at is not null then
    raise exception 'UNLOADING_ALREADY_POSTED'
      using detail = format('La descarga %s ya está en el inventario y no se puede deshacer', p_event_id),
            errcode = 'P0001';
  end if;

  delete from public.unloading_events where id = p_event_id;
  select l.crates_unloaded into v_crates_unloaded from public.invoice_lines l where l.id = v_line_id;

  return jsonb_build_object('deleted', true, 'invoice_line_id', v_line_id, 'crates_unloaded', v_crates_unloaded);
end;
$$;

comment on function public.delete_unloading_event(uuid) is
  'Undoes a mistaken unloading while it is not yet posted to the ledger. '
  'Errors: INVALID_PAYLOAD, UNLOADING_EVENT_NOT_FOUND, UNLOADING_ALREADY_POSTED.';

-- publish_invoice_lines ---------------------------------------------------------
create or replace function public.publish_invoice_lines(p_items jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_item jsonb;
  v_idx integer;
  v_label text;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_markups numeric[] := '{}';
  v_prices numeric[] := '{}';
  v_promos boolean[] := '{}';
  v_line record;
  v_pos integer;
  v_post record;
  v_published jsonb := '[]';
  v_skipped jsonb := '[]';
  v_published_ids uuid[] := '{}';
begin
  perform private.jsonb_array_len(p_items, 'p_items', 1, 500);
  for v_item, v_idx in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_items) with ordinality as e (value, ordinality)
  loop
    v_label := format('p_items[%s]', v_idx - 1);
    perform private.jsonb_require_object(v_item, v_label);
    v_id := private.jsonb_uuid(v_item -> 'invoice_line_id', v_label || '.invoice_line_id');
    if v_id = any (v_ids) then
      perform private.invalid_payload(format('%s.invoice_line_id está repetido', v_label));
    end if;
    v_ids := v_ids || v_id;
    v_markups := v_markups || private.jsonb_num(v_item -> 'markup_percent', v_label || '.markup_percent', -99.99, 999.99, 2);
    v_prices := v_prices || private.jsonb_num(
      v_item -> 'final_retail_price_per_kg', v_label || '.final_retail_price_per_kg', 0, 999.99, 2);
    v_promos := v_promos || private.jsonb_bool(v_item -> 'is_promo', v_label || '.is_promo');
  end loop;

  -- Lock every requested line in a deterministic order (by id) to avoid deadlocks
  -- with concurrent publishes / unloadings.
  perform 1 from public.invoice_lines l where l.id = any (v_ids) order by l.id for update;

  select coalesce(jsonb_agg(jsonb_build_object('invoice_line_id', x.id, 'reason', 'NOT_FOUND') order by x.n), '[]'::jsonb)
    into v_skipped
    from unnest(v_ids) with ordinality as x (id, n)
   where not exists (select 1 from public.invoice_lines l where l.id = x.id);

  for v_line in
    select l.id, l.product_id, l.status from public.invoice_lines l where l.id = any (v_ids) order by l.id
  loop
    if v_line.status <> 'draft' then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'ALREADY_PUBLISHED');
      continue;
    end if;

    v_pos := array_position(v_ids, v_line.id);
    update public.invoice_lines
       set markup_percent = v_markups[v_pos],
           final_retail_price_per_kg = v_prices[v_pos],
           is_promo = v_promos[v_pos],
           status = 'published',
           published_at = v_now
     where id = v_line.id;

    select * into v_post from private.post_unloading_events(v_line.id);

    v_published := v_published || jsonb_build_object(
      'invoice_line_id', v_line.id,
      'product_id', v_line.product_id,
      'ledger_rows', v_post.ledger_rows,
      'grams_posted', v_post.grams_posted
    );
    v_published_ids := v_published_ids || v_line.id;
  end loop;

  if cardinality(v_published_ids) > 0 then
    -- Product rows locked in id order as well; FOR NO KEY UPDATE does not block
    -- concurrent sales (their FK checks take FOR KEY SHARE).
    perform 1
       from public.products p
      where p.id in (select l.product_id from public.invoice_lines l where l.id = any (v_published_ids))
      order by p.id
        for no key update;

    -- If a product appears on several lines, the most recently created line sets
    -- price and promo. The photo comes from the most recently created line that HAS
    -- one (the crate crop may have been confirmed against an older line).
    update public.products p
       set current_retail_price_per_kg = w.final_retail_price_per_kg,
           is_promo = w.is_promo,
           image_url = coalesce(
             (select l2.proposed_image_url
                from public.invoice_lines l2
               where l2.id = any (v_published_ids)
                 and l2.product_id = w.product_id
                 and l2.proposed_image_url is not null
               order by l2.created_at desc, l2.id desc
               limit 1),
             p.image_url),
           is_active = true
      from (
        select distinct on (l.product_id) l.product_id, l.final_retail_price_per_kg, l.is_promo
          from public.invoice_lines l
         where l.id = any (v_published_ids)
         order by l.product_id, l.created_at desc, l.id desc
      ) w
     where p.id = w.product_id;

    update public.invoices i
       set status = 'published'
     where i.status = 'draft'
       and i.id in (select l.invoice_id from public.invoice_lines l where l.id = any (v_published_ids))
       and not exists (select 1 from public.invoice_lines l2 where l2.invoice_id = i.id and l2.status <> 'published');
  end if;

  return jsonb_build_object('published', v_published, 'skipped', v_skipped);
end;
$$;

comment on function public.publish_invoice_lines(jsonb) is
  '"Approve & Push to All 3 Cajas" (spec §S3). p_items = [{invoice_line_id, markup_percent, final_retail_price_per_kg, '
  'is_promo}]. Publishes draft lines, updates product prices/promo/image/active and posts unloaded crates to the ledger. '
  'Per product: price/promo from the newest published line, image from the newest published line with a '
  'proposed_image_url. Non-draft or unknown lines are skipped. Errors: INVALID_PAYLOAD.';

-- create_manual_item ------------------------------------------------------------
create or replace function public.create_manual_item(p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_category public.product_category;
  v_cost numeric;
  v_total_weight bigint;
  v_crate_weight bigint;
  v_markup numeric;
  v_price numeric;
  v_is_promo boolean;
  v_supplier_name text;
  v_key text;
  v_value jsonb;
  v_shop_id smallint;
  v_shop_ids smallint[] := '{}';
  v_shop_crates integer[] := '{}';
  v_total_crates integer := 0;
  v_supplier_id uuid;
  v_product_id uuid;
  v_invoice_id uuid;
  v_line_id uuid;
  v_ts timestamptz := '-infinity';
  v_crates integer;
begin
  perform private.jsonb_require_object(p_payload, 'p_payload');
  v_name :=private.normalize_name(private.jsonb_text(p_payload -> 'product_name', 'product_name', 120, true));
  v_category := private.jsonb_category(p_payload -> 'category_bracket', 'category_bracket');
  v_cost := private.jsonb_num(p_payload -> 'cost_per_kg', 'cost_per_kg', 0, 999.9999, 4);
  v_total_weight := private.jsonb_int(p_payload -> 'total_weight_grams', 'total_weight_grams', 1, 100000000);
  v_crate_weight := private.jsonb_int(p_payload -> 'crate_weight_grams', 'crate_weight_grams', 1, 1000000, false);
  v_markup := private.jsonb_num(p_payload -> 'markup_percent', 'markup_percent', -99.99, 999.99, 2);
  v_price := private.jsonb_num(p_payload -> 'final_retail_price_per_kg', 'final_retail_price_per_kg', 0, 999.99, 2);
  v_is_promo := private.jsonb_bool(p_payload -> 'is_promo', 'is_promo');
  v_supplier_name := private.normalize_name(private.jsonb_text(p_payload -> 'supplier_name', 'supplier_name', 120, false));

  perform private.jsonb_require_object(p_payload -> 'crates_by_shop', 'crates_by_shop');
  for v_key, v_value in
    select e.key, e.value from jsonb_each(p_payload -> 'crates_by_shop') as e (key, value) order by e.key
  loop
    if v_key !~ '^[0-9]{1,4}$' then
      perform private.invalid_payload(format('crates_by_shop: "%s" no es un id de tienda', v_key));
    end if;
    v_shop_id := v_key::smallint;
    v_crates := private.jsonb_int(v_value, format('crates_by_shop.%s', v_key), 0, 10000)::integer;
    if v_crates > 0 then
      perform private.require_shop(v_shop_id, true);
      v_shop_ids := v_shop_ids || v_shop_id;
      v_shop_crates := v_shop_crates || v_crates;
      v_total_crates := v_total_crates + v_crates;
    end if;
  end loop;
  if v_total_crates < 1 then
    perform private.invalid_payload('Indica al menos 1 caja en alguna tienda');
  end if;
  if v_total_weight < v_total_crates then
    perform private.invalid_payload('total_weight_grams no puede ser menor que el total de cajas');
  end if;
  v_crate_weight := coalesce(v_crate_weight, round(v_total_weight::numeric / v_total_crates)::bigint);

  if v_supplier_name is not null then
    v_supplier_id := private.upsert_supplier(v_supplier_name, null);
  end if;

  v_product_id := private.upsert_product(v_name, v_category, v_crate_weight::integer, v_price);
  -- The owner typed these explicitly: they override what the catalog had.
  update public.products
     set default_crate_weight_grams = v_crate_weight::integer,
         category_bracket = v_category
   where id = v_product_id
     and (default_crate_weight_grams <> v_crate_weight or category_bracket <> v_category);

  insert into public.invoices (supplier_id, source, invoice_date)
  values (v_supplier_id, 'manual', (now() at time zone 'Europe/Madrid')::date)
  returning id into v_invoice_id;

  insert into public.invoice_lines (
    invoice_id, supplier_id, product_id, raw_product_name, crates_bought, total_weight_grams,
    cost_per_kg, markup_percent, final_retail_price_per_kg, is_promo
  )
  values (
    v_invoice_id, v_supplier_id, v_product_id, v_name, v_total_crates, v_total_weight,
    v_cost, v_markup, v_price, v_is_promo
  )
  returning id into v_line_id;

  -- One event per shop, created_at strictly increasing (deterministic posting order).
  for v_n in 1 .. cardinality(v_shop_ids) loop
    v_ts := greatest(clock_timestamp(), v_ts + interval '1 microsecond');
    insert into public.unloading_events (invoice_line_id, shop_id, ai_detected_crates, confirmed_crates, created_at)
    values (v_line_id, v_shop_ids[v_n], null, v_shop_crates[v_n], v_ts);
  end loop;

  return jsonb_build_object('invoice_id', v_invoice_id, 'invoice_line_id', v_line_id, 'product_id', v_product_id);
end;
$$;

comment on function public.create_manual_item(jsonb) is
  '"+ Add Manual Item" (spec §S3): manual invoice + one draft line + one unloading event per shop with crates. '
  'Publish it like any other draft. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND.';

-- record_spoilage ---------------------------------------------------------------
create or replace function public.record_spoilage(
  p_event_id uuid,
  p_shop_id smallint,
  p_product_id uuid,
  p_grams integer,
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_note text;
  v_ledger_id bigint;
begin
  if p_event_id is null then
    perform private.invalid_payload('p_event_id es obligatorio');
  end if;

  -- Idempotent replay (retries, double taps): acknowledged before the other
  -- checks, so a recorded merma is always confirmed (even if the shop was closed since).
  v_replay := private.spoilage_replay(p_event_id, p_shop_id, p_product_id, p_grams);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_grams is null or p_grams < 1 or p_grams > 100000 then
    perform private.invalid_payload('p_grams debe ser un entero entre 1 y 100000');
  end if;
  v_note := private.clean_text(p_note, 'p_note', 200, false);
  perform private.require_shop(p_shop_id, true);
  if p_product_id is null then
    perform private.invalid_payload('p_product_id es obligatorio');
  end if;
  if not exists (select 1 from public.products p where p.id = p_product_id) then
    raise exception 'UNKNOWN_PRODUCT' using detail = format('No existe el producto %s', p_product_id), errcode = 'P0001';
  end if;

  -- A concurrent replay of the same event waits on the partial unique index, then does nothing.
  insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, note)
  values (p_shop_id, p_product_id, -p_grams::bigint, 'spoilage', p_event_id, v_note)
  on conflict do nothing
  returning id into v_ledger_id;

  if v_ledger_id is null then
    return private.spoilage_replay(p_event_id, p_shop_id, p_product_id, p_grams);
  end if;

  return jsonb_build_object(
    'ledger_id', v_ledger_id,
    'duplicate', false,
    'remaining_grams', private.shop_product_grams(p_shop_id, p_product_id)
  );
end;
$$;

comment on function public.record_spoilage(uuid, smallint, uuid, integer, text) is
  'Merma (spec §S1 movement_type spoilage): writes -p_grams for (shop, product) with reference_id = p_event_id. '
  'Idempotent on p_event_id (replay -> duplicate:true with the original ledger_id). Returns {ledger_id, duplicate, '
  'remaining_grams} (balance of that shop/product after the movement). Errors: INVALID_PAYLOAD (grams 1..100000, '
  'note <= 200), SHOP_NOT_FOUND (missing/inactive shop), UNKNOWN_PRODUCT, SPOILAGE_ID_CONFLICT (event id reused '
  'with another shop/product/grams).';

-- inventory_snapshot ------------------------------------------------------------
create or replace function public.inventory_snapshot()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_result jsonb;
begin
  -- Identity ids are assigned at INSERT time, not commit time: without this lock a
  -- writer holding id N could commit after a reader saw N+1, and the POS (which
  -- applies realtime rows only when id > max_ledger_id) would skip row N. SHARE
  -- mode waits for in-flight ledger writers and blocks new ones for the duration
  -- of this short transaction. Call it with POST (read-write transaction).
  lock table public.inventory_ledger in share mode;

  select jsonb_build_object(
    'max_ledger_id', coalesce((select max(l.id) from public.inventory_ledger l), 0),
    'rows', coalesce(
      (select jsonb_agg(
                jsonb_build_object(
                  'shop_id', v.shop_id,
                  'product_id', v.product_id,
                  'remaining_grams', v.remaining_grams,
                  'remaining_crates', v.remaining_crates
                )
                order by v.shop_id, v.product_name, v.product_id
              )
         from public.v_shop_live_inventory v
        where v.is_active),
      '[]'::jsonb
    )
  )
  into v_result;

  return v_result;
end;
$$;

comment on function public.inventory_snapshot() is
  'Consistent POS reconciliation snapshot: {max_ledger_id, rows:[{shop_id, product_id, remaining_grams, remaining_crates}]} '
  'for active products, read in one statement after all in-flight ledger writers committed.';

-- daily_shop_sales --------------------------------------------------------------
create or replace function public.daily_shop_sales(p_from date, p_to date)
returns table (
  day date,
  shop_id smallint,
  tickets bigint,
  line_items bigint,
  revenue numeric,
  avg_basket numeric,
  gross_margin_eur numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_from is null or p_to is null or p_from > p_to then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to)');
  end if;

  return query
  select (s.created_at at time zone 'Europe/Madrid')::date as day,
         s.shop_id,
         count(distinct s.id) as tickets,
         count(si.id) as line_items,
         round(sum(si.line_total), 2) as revenue,
         round(sum(si.line_total) / nullif(count(distinct s.id), 0), 2) as avg_basket,
         round(sum((si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * (si.grams_sold / 1000.0)), 2) as gross_margin_eur
    from public.sales s
    join public.sale_items si on si.sale_id = s.id
   where s.created_at >= (p_from::timestamp at time zone 'Europe/Madrid')
     and s.created_at < ((p_to + 1)::timestamp at time zone 'Europe/Madrid')
   group by 1, 2
   order by 1, 2;
end;
$$;

comment on function public.daily_shop_sales(date, date) is
  'v_daily_shop_sales (spec §S7) for Madrid days p_from..p_to inclusive, range-filtered on sales.created_at. '
  'gross_margin_eur is null for groups without any cost snapshot. Errors: INVALID_PAYLOAD.';

-- report_sales_by_product_shop --------------------------------------------------
create or replace function public.report_sales_by_product_shop(p_day date)
returns table (
  product_id uuid,
  product_name text,
  category_bracket public.product_category,
  shop_id smallint,
  grams_sold bigint,
  revenue numeric,
  cost_eur numeric,
  gross_margin_eur numeric,
  lines_without_cost integer,
  cost_known_revenue numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;

  return query
  select p.id,
         p.name,
         p.category_bracket,
         s.shop_id,
         sum(si.grams_sold)::bigint,
         round(sum(si.line_total), 2),
         coalesce(round(sum(si.cost_per_kg_snapshot * (si.grams_sold / 1000.0)), 2), 0),
         coalesce(round(sum((si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * (si.grams_sold / 1000.0)), 2), 0),
         (count(*) filter (where si.cost_per_kg_snapshot is null))::integer,
         coalesce(round(sum(si.line_total) filter (where si.cost_per_kg_snapshot is not null), 2), 0)
    from public.sales s
    join public.sale_items si on si.sale_id = s.id
    join public.products p on p.id = si.product_id
   where s.created_at >= (p_day::timestamp at time zone 'Europe/Madrid')
     and s.created_at < ((p_day + 1)::timestamp at time zone 'Europe/Madrid')
   group by p.id, p.name, p.category_bracket, s.shop_id
   order by p.category_bracket, p.name, s.shop_id;
end;
$$;

comment on function public.report_sales_by_product_shop(date) is
  'Nightly report rows (spec §S5): one Madrid day grouped by product x shop. Lines without a cost snapshot are counted '
  'in lines_without_cost and excluded from cost_eur / gross_margin_eur (0 when no line has a cost). '
  'cost_known_revenue = round(sum(line_total) of the costed lines, 2) (0 when none): the margin-percent denominator. '
  'Errors: INVALID_PAYLOAD.';

-- daily_spoilage ----------------------------------------------------------------
create or replace function public.daily_spoilage(p_day date)
returns table (
  shop_id smallint,
  product_id uuid,
  product_name text,
  grams bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;

  return query
  select l.shop_id,
         p.id,
         p.name,
         (-sum(l.grams_delta))::bigint
    from public.inventory_ledger l
    join public.products p on p.id = l.product_id
   where l.movement_type = 'spoilage'
     and l.created_at >= (p_day::timestamp at time zone 'Europe/Madrid')
     and l.created_at < ((p_day + 1)::timestamp at time zone 'Europe/Madrid')
   group by l.shop_id, p.id, p.name
   order by l.shop_id, p.name;
end;
$$;

comment on function public.daily_spoilage(date) is
  'Merma of one Madrid day (nightly report, spec §S5.2): grams written off per shop x product, as a positive number. '
  'Errors: INVALID_PAYLOAD.';

-- forecast_inputs ---------------------------------------------------------------
create or replace function public.forecast_inputs(p_day date)
returns table (
  product_id uuid,
  product_name text,
  category_bracket public.product_category,
  default_crate_weight_grams integer,
  grams_sold_7d bigint,
  open_days_7d integer,
  current_stock_grams bigint,
  configured_baseline_crates integer,
  historical_baseline_crates numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_window_start timestamptz;
  v_window_end timestamptz;
  v_open_days integer;
  v_weekday smallint;
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;

  v_window_start := (p_day - 7)::timestamp at time zone 'Europe/Madrid';
  v_window_end := p_day::timestamp at time zone 'Europe/Madrid';
  v_weekday := extract(dow from p_day)::smallint;

  select greatest(1, 7 - count(distinct ce.event_date))::integer
    into v_open_days
    from public.calendar_events ce
   where ce.shops_closed
     and ce.event_date between p_day - 7 and p_day - 1;

  return query
  with sold as (
    select si.product_id, sum(si.grams_sold)::bigint as grams
      from public.sales s
      join public.sale_items si on si.sale_id = s.id
     where s.created_at >= v_window_start and s.created_at < v_window_end
     group by si.product_id
  ),
  per_shop as (
    select l.product_id, l.shop_id, sum(l.grams_delta) as grams
      from public.inventory_ledger l
      join public.shops sh on sh.id = l.shop_id and sh.is_active
     group by l.product_id, l.shop_id
  ),
  stock as (
    -- A negative balance in one shop (sold before unloading was posted) must not
    -- hide real stock in another.
    select ps.product_id, sum(greatest(ps.grams, 0))::bigint as grams
      from per_shop ps
     group by ps.product_id
  ),
  historical as (
    select d.product_id, round(avg(d.crates), 2) as crates
      from (
        select il.product_id, i.invoice_date, sum(il.crates_bought) as crates
          from public.invoice_lines il
          join public.invoices i on i.id = il.invoice_id
         where il.status = 'published'
           and i.invoice_date between p_day - 28 and p_day - 1
           and extract(dow from i.invoice_date) = v_weekday
         group by il.product_id, i.invoice_date
      ) d
     group by d.product_id
  )
  select p.id,
         p.name,
         p.category_bracket,
         p.default_crate_weight_grams,
         coalesce(so.grams, 0)::bigint,
         v_open_days,
         coalesce(st.grams, 0)::bigint,
         pb.baseline_crates,
         h.crates
    from public.products p
    left join sold so on so.product_id = p.id
    left join stock st on st.product_id = p.id
    left join public.purchase_baselines pb on pb.product_id = p.id and pb.weekday = v_weekday
    left join historical h on h.product_id = p.id
   where p.is_active
   order by p.category_bracket, p.name;
end;
$$;

-- `@nullable` is read by scripts/gen-db-types.mjs (pg_catalog cannot express
-- nullability of RETURNS TABLE columns).
comment on function public.forecast_inputs(date) is
  'Morning buying advisor inputs (spec §S5) for active products: grams sold in the 7 Madrid days before p_day, open days '
  'in that window, stock (negative shop balances count as 0), configured baseline for the weekday and historical '
  'baseline (avg crates per published invoice day on that weekday over 28 days). Errors: INVALID_PAYLOAD. '
  '@nullable configured_baseline_crates, historical_baseline_crates';

-- try_start_cron_run ------------------------------------------------------------
create or replace function public.try_start_cron_run(p_job_name text, p_run_date date)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_job text := private.clean_text(p_job_name, 'p_job_name', 64, true);
  v_claimed boolean;
begin
  if p_run_date is null then
    perform private.invalid_payload('p_run_date es obligatorio');
  end if;

  -- First caller of the day wins. A run that finished as 'failed'/'error', or that
  -- has been 'running' for 30 minutes (crashed handler), can be claimed again.
  insert into public.cron_runs as c (job_name, run_date)
  values (v_job, p_run_date)
  on conflict (job_name, run_date) do update
     set status = 'running', started_at = now(), finished_at = null, details = null
   where c.status in ('failed', 'error')
      or (c.status = 'running' and c.started_at < now() - interval '30 minutes')
  returning true into v_claimed;

  return coalesce(v_claimed, false);
end;
$$;

comment on function public.try_start_cron_run(text, date) is
  'Exactly-once claim of a cron job for a Madrid day: true = this caller owns the run.';

-- finish_cron_run ---------------------------------------------------------------
create or replace function public.finish_cron_run(p_job_name text, p_run_date date, p_status text, p_details jsonb default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_job text := private.clean_text(p_job_name, 'p_job_name', 64, true);
  v_status text := private.clean_text(p_status, 'p_status', 32, true);
begin
  if p_run_date is null then
    perform private.invalid_payload('p_run_date es obligatorio');
  end if;
  if v_status = 'running' then
    perform private.invalid_payload('p_status debe ser un estado final (p. ej. succeeded, failed, skipped)');
  end if;
  if p_details is not null and pg_column_size(p_details) > 262144 then
    perform private.invalid_payload('p_details supera 256 KB');
  end if;

  insert into public.cron_runs (job_name, run_date, status, finished_at, details)
  values (v_job, p_run_date, v_status, now(), p_details)
  on conflict (job_name, run_date) do update
     set status = excluded.status, finished_at = excluded.finished_at, details = excluded.details;
end;
$$;

comment on function public.finish_cron_run(text, date, text, jsonb) is
  'Marks a cron run as finished. Use p_status ''failed'' (or ''error'') to allow a same-day retry.';

-- claim_webhook_event -----------------------------------------------------------
create or replace function public.claim_webhook_event(p_source text, p_event_id text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_source text := private.clean_text(p_source, 'p_source', 32, true);
  v_event_id text := private.clean_text(p_event_id, 'p_event_id', 200, true);
  v_rows integer;
begin
  insert into public.webhook_events (source, event_id)
  values (v_source, v_event_id)
  on conflict do nothing;
  get diagnostics v_rows = row_count;

  -- Providers retry for minutes/hours, never weeks.
  delete from public.webhook_events where received_at < now() - interval '30 days';

  return v_rows = 1;
end;
$$;

comment on function public.claim_webhook_event(text, text) is 'true the first time (source, event_id) is seen (webhook de-duplication).';

-- begin_pin_attempt -------------------------------------------------------------
-- Atomic check-and-reserve for the PIN lockout (ARCHITECTURE.md §5: 5 failures /
-- 15 min per client, 50 / 60 min globally). Every attempt is recorded as a FAILURE
-- up front, under one advisory lock, before the PIN is compared; the caller flips it
-- with mark_pin_attempt_succeeded only when the PIN was right. Parallel bursts are
-- therefore serialised and each one sees the provisional rows of the previous ones.
create or replace function public.begin_pin_attempt(p_client_key text, p_trusted boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_key text := private.clean_text(p_client_key, 'p_client_key', 128, true);
  v_client_failures integer;
  v_global_failures integer;
  v_attempt_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('auth_pin_attempts'));

  -- Provisional (not yet succeeded) rows count as failures.
  select (count(*) filter (where a.client_key = v_key and a.created_at > now() - interval '15 minutes'))::integer,
         count(*)::integer
    into v_client_failures, v_global_failures
    from public.auth_pin_attempts a
   where not a.succeeded
     and a.created_at > now() - interval '60 minutes';

  if v_client_failures >= 5 then
    return jsonb_build_object('attempt_id', null, 'locked', 'client');
  end if;
  -- A trusted device (valid device cookie checked by the server) skips only the global cap.
  if not coalesce(p_trusted, false) and v_global_failures >= 50 then
    return jsonb_build_object('attempt_id', null, 'locked', 'global');
  end if;

  insert into public.auth_pin_attempts (client_key, succeeded)
  values (v_key, false)
  returning id into v_attempt_id;
  delete from public.auth_pin_attempts where created_at < now() - interval '7 days';

  return jsonb_build_object('attempt_id', v_attempt_id, 'locked', null);
end;
$$;

comment on function public.begin_pin_attempt(text, boolean) is
  'Race-free PIN lockout: under pg_advisory_xact_lock counts failures (client 15 min >= 5 -> locked "client"; '
  'global 60 min >= 50 -> locked "global", skipped when p_trusted) and otherwise inserts a provisional FAILED attempt. '
  'Returns {attempt_id: bigint | null, locked: "client" | "global" | null}. Errors: INVALID_PAYLOAD.';

-- mark_pin_attempt_succeeded ----------------------------------------------------
create or replace function public.mark_pin_attempt_succeeded(p_attempt_id bigint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_attempt_id is null then
    perform private.invalid_payload('p_attempt_id es obligatorio');
  end if;

  update public.auth_pin_attempts set succeeded = true where id = p_attempt_id;
  if not found then
    raise exception 'PIN_ATTEMPT_NOT_FOUND'
      using detail = format('No existe el intento de PIN %s', p_attempt_id), errcode = 'P0001';
  end if;
end;
$$;

comment on function public.mark_pin_attempt_succeeded(bigint) is
  'Turns the provisional failure written by begin_pin_attempt into a success (correct PIN). Idempotent. '
  'Errors: INVALID_PAYLOAD, PIN_ATTEMPT_NOT_FOUND.';


-- -----------------------------------------------------------------------------
-- 10. Row Level Security (§3.8): enabled everywhere, SELECT-only policies for
--     the PIN-derived realtime JWT. No write policies: writes go through RPCs.
-- -----------------------------------------------------------------------------

alter table public.shops enable row level security;
alter table public.suppliers enable row level security;
alter table public.products enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_lines enable row level security;
alter table public.unloading_events enable row level security;
alter table public.inventory_ledger enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.stock_transfers enable row level security;
alter table public.calendar_events enable row level security;
alter table public.purchase_baselines enable row level security;
alter table public.webhook_events enable row level security;
alter table public.cron_runs enable row level security;
alter table public.auth_pin_attempts enable row level security;

drop policy if exists shops_select_app_users on public.shops;
create policy shops_select_app_users on public.shops
  for select to authenticated
  using (((select auth.jwt()) ->> 'app_role') in ('owner', 'staff'));

drop policy if exists products_select_app_users on public.products;
create policy products_select_app_users on public.products
  for select to authenticated
  using (((select auth.jwt()) ->> 'app_role') in ('owner', 'staff'));

drop policy if exists inventory_ledger_select_app_users on public.inventory_ledger;
create policy inventory_ledger_select_app_users on public.inventory_ledger
  for select to authenticated
  using (((select auth.jwt()) ->> 'app_role') in ('owner', 'staff'));

drop policy if exists stock_transfers_select_app_users on public.stock_transfers;
create policy stock_transfers_select_app_users on public.stock_transfers
  for select to authenticated
  using (((select auth.jwt()) ->> 'app_role') in ('owner', 'staff'));

drop policy if exists calendar_events_select_app_users on public.calendar_events;
create policy calendar_events_select_app_users on public.calendar_events
  for select to authenticated
  using (((select auth.jwt()) ->> 'app_role') in ('owner', 'staff'));


-- -----------------------------------------------------------------------------
-- 11. Grants. Supabase default privileges give anon/authenticated ALL on new
--     tables (TRUNCATE ignores RLS!) and EXECUTE on new functions: undo both.
-- -----------------------------------------------------------------------------

grant usage on schema public to anon, authenticated, service_role;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.shops, public.products, public.inventory_ledger, public.stock_transfers, public.calendar_events
  to authenticated;
grant select on public.v_shop_live_inventory, public.v_daily_shop_sales, public.v_calendar_events to authenticated;

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select on public.v_calendar_events to service_role;
-- The ledger is append-only for everyone (the triggers enforce it even for owners).
revoke update, delete, truncate on public.inventory_ledger from public, anon, authenticated, service_role;

-- RPCs: service_role only (the Next.js server authorises the caller first).
revoke all on function public.record_sale(smallint, public.payment_method, jsonb, uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function public.approve_stock_transfer(uuid) from public, anon, authenticated;
revoke all on function public.reject_stock_transfer(uuid, text) from public, anon, authenticated;
revoke all on function public.request_stock_transfer(smallint, smallint, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.ingest_parsed_invoice(jsonb) from public, anon, authenticated;
revoke all on function public.record_unloading_event(uuid, smallint, integer, integer, text) from public, anon, authenticated;
revoke all on function public.delete_unloading_event(uuid) from public, anon, authenticated;
revoke all on function public.publish_invoice_lines(jsonb) from public, anon, authenticated;
revoke all on function public.create_manual_item(jsonb) from public, anon, authenticated;
revoke all on function public.record_spoilage(uuid, smallint, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.inventory_snapshot() from public, anon, authenticated;
revoke all on function public.daily_shop_sales(date, date) from public, anon, authenticated;
revoke all on function public.report_sales_by_product_shop(date) from public, anon, authenticated;
revoke all on function public.daily_spoilage(date) from public, anon, authenticated;
revoke all on function public.forecast_inputs(date) from public, anon, authenticated;
revoke all on function public.try_start_cron_run(text, date) from public, anon, authenticated;
revoke all on function public.finish_cron_run(text, date, text, jsonb) from public, anon, authenticated;
revoke all on function public.claim_webhook_event(text, text) from public, anon, authenticated;
revoke all on function public.begin_pin_attempt(text, boolean) from public, anon, authenticated;
revoke all on function public.mark_pin_attempt_succeeded(bigint) from public, anon, authenticated;

grant execute on function public.record_sale(smallint, public.payment_method, jsonb, uuid, timestamptz, text) to service_role;
grant execute on function public.approve_stock_transfer(uuid) to service_role;
grant execute on function public.reject_stock_transfer(uuid, text) to service_role;
grant execute on function public.request_stock_transfer(smallint, smallint, uuid, integer, text) to service_role;
grant execute on function public.ingest_parsed_invoice(jsonb) to service_role;
grant execute on function public.record_unloading_event(uuid, smallint, integer, integer, text) to service_role;
grant execute on function public.delete_unloading_event(uuid) to service_role;
grant execute on function public.publish_invoice_lines(jsonb) to service_role;
grant execute on function public.create_manual_item(jsonb) to service_role;
grant execute on function public.record_spoilage(uuid, smallint, uuid, integer, text) to service_role;
grant execute on function public.inventory_snapshot() to service_role;
grant execute on function public.daily_shop_sales(date, date) to service_role;
grant execute on function public.report_sales_by_product_shop(date) to service_role;
grant execute on function public.daily_spoilage(date) to service_role;
grant execute on function public.forecast_inputs(date) to service_role;
grant execute on function public.try_start_cron_run(text, date) to service_role;
grant execute on function public.finish_cron_run(text, date, text, jsonb) to service_role;
grant execute on function public.claim_webhook_event(text, text) to service_role;
grant execute on function public.begin_pin_attempt(text, boolean) to service_role;
grant execute on function public.mark_pin_attempt_succeeded(bigint) to service_role;

-- Private helpers: callable only by their owner (the SECURITY DEFINER RPCs above).
-- Trigger functions need no EXECUTE grant to fire.
revoke all on all functions in schema private from public;


-- -----------------------------------------------------------------------------
-- 12. Realtime (§3.7): products, inventory_ledger, stock_transfers.
-- -----------------------------------------------------------------------------

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    foreach v_table in array array['products', 'inventory_ledger', 'stock_transfers'] loop
      if not exists (
        select 1 from pg_catalog.pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;


-- -----------------------------------------------------------------------------
-- 13. Storage buckets (§3.7). All uploads are server-side with the service role.
-- -----------------------------------------------------------------------------

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values
      ('product-images', 'product-images', true, 5242880,
       array['image/webp', 'image/jpeg', 'image/png']),
      ('invoice-scans', 'invoice-scans', false, 10485760,
       array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']),
      ('unloading-photos', 'unloading-photos', false, 10485760,
       array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
    on conflict (id) do nothing;
  end if;
end;
$$;

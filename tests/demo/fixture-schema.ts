import type { SqlScript } from "@/lib/demo/db";

/**
 * Self-contained fixture schema shaped like the app's (FKs in both directions, an
 * ambiguous pair of FKs to shops, enums, numeric/bigint/date/timestamptz/text[]/jsonb columns,
 * a generated column, RPCs returning jsonb / setof / boolean / void / table rows / bigint, and
 * an RPC raising CRATES_EXCEED_REMAINING). Independent of the real migration on purpose.
 */

export const IDS = {
  supplierEbro: "a1000000-0000-4000-8000-000000000001",
  supplierMoncayo: "a1000000-0000-4000-8000-000000000002",
  naranja: "b1000000-0000-4000-8000-000000000001",
  manzana: "b1000000-0000-4000-8000-000000000002",
  lechuga: "b1000000-0000-4000-8000-000000000003",
  tomate: "b1000000-0000-4000-8000-000000000004",
  nuez: "b1000000-0000-4000-8000-000000000005",
  invoice1: "c1000000-0000-4000-8000-000000000001",
  invoice2: "c1000000-0000-4000-8000-000000000002",
  line1: "d1000000-0000-4000-8000-000000000001",
  line2: "d1000000-0000-4000-8000-000000000002",
  line3: "d1000000-0000-4000-8000-000000000003",
  line4: "d1000000-0000-4000-8000-000000000004",
  transfer1: "e1000000-0000-4000-8000-000000000001",
  transfer2: "e1000000-0000-4000-8000-000000000002",
  transfer3: "e1000000-0000-4000-8000-000000000003",
} as const;

const SQL = `
create type public.product_category as enum ('Fruta', 'Verdura', 'Hortaliza', 'Frutos Secos', 'Otros');
create type public.invoice_status as enum ('draft', 'published');

create table public.shops (
  id smallint primary key check (id > 0),
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tax_id text null
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category_bracket public.product_category not null default 'Otros',
  current_retail_price_per_kg numeric(10,2) not null default 0 check (current_retail_price_per_kg >= 0),
  default_crate_weight_grams int not null default 10000,
  is_active boolean not null default false,
  image_url text null,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);
create unique index products_name_key on public.products (lower(btrim(name)));

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid null references public.suppliers (id),
  invoice_number text null,
  invoice_date date not null default current_date,
  source text not null default 'ai'
);

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  supplier_id uuid null references public.suppliers (id),
  product_id uuid not null references public.products (id),
  raw_product_name text not null default '',
  brand_name text null,
  crates_bought int not null check (crates_bought > 0),
  crates_unloaded int not null default 0,
  total_weight_grams bigint not null check (total_weight_grams > 0),
  weight_per_crate_grams bigint generated always as (total_weight_grams / crates_bought) stored,
  cost_per_kg numeric(10,4) not null,
  status public.invoice_status not null default 'draft',
  proposed_image_url text null,
  created_at timestamptz not null default now(),
  check (crates_unloaded between 0 and crates_bought)
);

create table public.unloading_events (
  id uuid primary key default gen_random_uuid(),
  invoice_line_id uuid not null references public.invoice_lines (id),
  shop_id smallint not null references public.shops (id),
  confirmed_crates int not null check (confirmed_crates > 0),
  created_at timestamptz not null default now()
);

create table public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  from_shop_id smallint not null references public.shops (id),
  to_shop_id smallint not null references public.shops (id),
  product_id uuid not null references public.products (id),
  crates_requested int not null check (crates_requested > 0),
  status text not null default 'pending',
  requested_at timestamptz not null default now(),
  resolved_at timestamptz null
);

create table public.ledger (
  id bigint generated always as identity primary key,
  shop_id smallint not null references public.shops (id),
  product_id uuid not null references public.products (id),
  grams_delta bigint not null,
  created_at timestamptz not null default now()
);

create table public.settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  note text null default 'default-note',
  updated_at timestamptz not null default now()
);

create function public.record_unloading(p_invoice_line_id uuid, p_shop_id smallint, p_confirmed_crates int, p_note text default null)
returns jsonb
language plpgsql
as $$
declare
  v_line public.invoice_lines;
  v_id uuid;
begin
  select * into v_line from public.invoice_lines where id = p_invoice_line_id for update;
  if not found then
    raise exception 'LINE_NOT_FOUND' using errcode = 'P0001';
  end if;
  if p_confirmed_crates > v_line.crates_bought - v_line.crates_unloaded then
    raise exception 'CRATES_EXCEED_REMAINING'
      using detail = 'Quedan ' || (v_line.crates_bought - v_line.crates_unloaded) || ' cajas', errcode = 'P0001';
  end if;
  insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates)
  values (p_invoice_line_id, p_shop_id, p_confirmed_crates)
  returning id into v_id;
  update public.invoice_lines set crates_unloaded = crates_unloaded + p_confirmed_crates where id = p_invoice_line_id;
  return jsonb_build_object(
    'unloading_event_id', v_id,
    'crates_unloaded', v_line.crates_unloaded + p_confirmed_crates,
    'remaining', v_line.crates_bought - v_line.crates_unloaded - p_confirmed_crates,
    'cost_per_kg', v_line.cost_per_kg,
    'note', p_note
  );
end;
$$;

create function public.sales_by_shop(p_from date, p_to date)
returns table (shop_id smallint, day date, revenue numeric, tickets bigint)
language sql
stable
as $$
  select s.id, d::date, round(s.id * 10.5, 2), s.id::bigint
    from public.shops s
   cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d
   order by 2, 1
$$;

create function public.claim_event(p_source text, p_event_id text)
returns boolean
language plpgsql
as $$
begin
  insert into public.settings (key, value) values (p_source || ':' || p_event_id, '{}'::jsonb) on conflict do nothing;
  return found;
end;
$$;

create function public.touch_setting(p_key text)
returns void
language sql
as $$
  insert into public.settings (key, value) values (p_key, '{"touched": true}'::jsonb)
  on conflict (key) do update set value = '{"touched": true}'::jsonb, updated_at = now()
$$;

create function public.active_products()
returns setof public.products
language sql
stable
as $$
  select * from public.products where is_active order by name
$$;

create function public.max_ledger_id()
returns bigint
language sql
stable
as $$
  select coalesce(max(id), 0) from public.ledger
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-images', 'product-images', true, 1048576, array['image/webp', 'image/jpeg', 'image/png']),
  ('invoice-scans', 'invoice-scans', false, 10485760, array['image/jpeg', 'image/png', 'application/pdf']);

insert into public.shops (id, name, is_active) values (1, 'Shop 1', true), (2, 'Shop 2', true), (3, 'Shop 3', false);

insert into public.suppliers (id, name, tax_id) values
  ('${IDS.supplierEbro}', 'Frutas Demo del Ebro S.L.', 'B00000001'),
  ('${IDS.supplierMoncayo}', 'Frutas, Moncayo (Demo)', null);

insert into public.products (id, name, category_bracket, current_retail_price_per_kg, default_crate_weight_grams, is_active, image_url, tags) values
  ('${IDS.naranja}', 'Naranja', 'Fruta', 1.79, 15000, true, 'https://example.test/naranja.jpg', '{citrico,invierno}'),
  ('${IDS.manzana}', 'Manzana Golden', 'Fruta', 2.29, 13000, true, null, '{invierno}'),
  ('${IDS.lechuga}', 'Lechuga', 'Verdura', 1.99, 8000, true, null, '{}'),
  ('${IDS.tomate}', 'Tomate, Rosa', 'Hortaliza', 4.50, 5000, false, null, '{verano}'),
  ('${IDS.nuez}', 'Nuez', 'Frutos Secos', 7.90, 5000, true, 'https://example.test/nuez.jpg', '{}');

insert into public.invoices (id, supplier_id, invoice_number, invoice_date, source) values
  ('${IDS.invoice1}', '${IDS.supplierEbro}', 'F-001', '2026-12-14', 'ai'),
  ('${IDS.invoice2}', '${IDS.supplierMoncayo}', 'F-002', '2026-12-15', 'manual');

insert into public.invoice_lines (id, invoice_id, supplier_id, product_id, raw_product_name, brand_name, crates_bought, crates_unloaded, total_weight_grams, cost_per_kg, status, created_at) values
  ('${IDS.line1}', '${IDS.invoice1}', '${IDS.supplierEbro}', '${IDS.naranja}', 'NARANJA NAVEL', 'Ebro Fresh', 10, 4, 150000, 0.95, 'draft', '2026-12-14T08:00:00Z'),
  ('${IDS.line2}', '${IDS.invoice1}', '${IDS.supplierEbro}', '${IDS.manzana}', 'MANZANA GOLDEN', null, 5, 0, 65000, 1.2, 'draft', '2026-12-14T08:01:00Z'),
  ('${IDS.line3}', '${IDS.invoice2}', '${IDS.supplierMoncayo}', '${IDS.lechuga}', 'LECHUGA ROMANA', 'Moncayo', 3, 3, 24000, 1.05, 'published', '2026-12-15T07:00:00Z'),
  ('${IDS.line4}', '${IDS.invoice2}', null, '${IDS.nuez}', 'NUEZ', null, 2, 0, 10000, 4.9, 'draft', '2026-12-15T07:30:00Z');

insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates, created_at) values
  ('${IDS.line1}', 1, 3, '2026-12-14T09:00:00Z'),
  ('${IDS.line1}', 2, 1, '2026-12-14T09:05:00Z'),
  ('${IDS.line3}', 3, 3, '2026-12-15T08:00:00Z');

insert into public.stock_transfers (id, from_shop_id, to_shop_id, product_id, crates_requested, status, requested_at, resolved_at) values
  ('${IDS.transfer1}', 2, 1, '${IDS.naranja}', 2, 'pending', '2026-12-16T09:00:00Z', null),
  ('${IDS.transfer2}', 1, 3, '${IDS.manzana}', 1, 'approved', '2026-12-15T09:00:00Z', '2026-12-15T10:00:00Z'),
  ('${IDS.transfer3}', 3, 2, '${IDS.lechuga}', 4, 'rejected', '2026-12-10T09:00:00Z', '2026-12-10T10:00:00Z');

insert into public.ledger (shop_id, product_id, grams_delta) values
  (1, '${IDS.naranja}', 45000),
  (2, '${IDS.naranja}', 9007199254740000),
  (1, '${IDS.naranja}', -1250);

insert into public.settings (key, value) values ('existing', '{"v": 1}');
`;

export function fixtureScripts(): SqlScript[] {
  return [{ name: "tests/demo/fixture-schema", sql: SQL }];
}

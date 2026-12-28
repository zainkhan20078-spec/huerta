-- =============================================================================
-- Huerta — PUBLIC DEMO setup. Run BY HAND, only on the demo's own empty project.
--
-- NEVER run this on the real shop's database. It is NOT a migration: it lives
-- outside supabase/migrations so `supabase db push` never sees it.
--
-- It is the database half of the two-key switch (docs/PUBLIC_DEMO.md). It writes
-- no products, stock or sales: the app loads them on its first visit, and only
-- with PUBLIC_DEMO=1. It refuses to run until you edit the line marked below,
-- and on a database that already has products, invoices, sales or stock.
--
-- Order: migrations -> this file.
-- =============================================================================

begin;

-- >>> EDIT THIS LINE, only in the DEMO project: replace NO with THIS IS THE DEMO PROJECT
select set_config('huerta.demo_confirmation', 'NO', true);

do $$
begin
  if current_setting('huerta.demo_confirmation', true) is distinct from 'THIS IS THE DEMO PROJECT' then
    raise exception 'DEMO_SETUP_REFUSED: edit the line marked "EDIT THIS LINE" near the top, only in the demo project.';
  end if;
  if to_regclass('public.sales') is null then
    raise exception 'DEMO_SETUP_REFUSED: apply the migrations first (supabase/migrations).';
  end if;
  if exists (select 1 from public.products)
     or exists (select 1 from public.suppliers)
     or exists (select 1 from public.invoices)
     or exists (select 1 from public.sales)
     or exists (select 1 from public.inventory_ledger)
  then
    raise exception 'DEMO_SETUP_REFUSED: this database already has data. The demo needs its own empty project.';
  end if;
end;
$$;

-- The marker (one row) and the simulator's bookkeeping.
create table if not exists public.public_demo_state (
  id boolean primary key default true check (id),
  created_at timestamptz not null default now(),
  -- Secret part of the simulated ticket ids, so that no visitor can take one first.
  id_salt uuid not null default gen_random_uuid(),
  simulated_until timestamptz,
  last_tick_at timestamptz,
  -- Last call by the app in demo mode, and the last reset: no call in between, no reset.
  app_seen_at timestamptz,
  last_reset_at timestamptz,
  -- Set once the database holds something the demo did not create. From then on
  -- nothing is simulated or wiped, and the demo PINs stop working.
  reset_blocked_at timestamptz
);
insert into public.public_demo_state (id) values (true) on conflict do nothing;

-- Recent visitor writes, for the abuse limit. client_key is a keyed hash, never an IP.
create table if not exists public.public_demo_writes (
  id bigint generated always as identity primary key,
  client_key text not null,
  created_at timestamptz not null default now()
);
create index if not exists public_demo_writes_created_at on public.public_demo_writes (created_at);

-- The products and suppliers the seed created (public_demo_seed fills it).
create table if not exists public.public_demo_own (id uuid primary key);

alter table public.public_demo_state enable row level security;
alter table public.public_demo_writes enable row level security;
alter table public.public_demo_own enable row level security;
revoke all on public.public_demo_state, public.public_demo_writes, public.public_demo_own
  from public, anon, authenticated, service_role;

-- public_demo_foreign_data -----------------------------------------------------
-- The one question behind every guard: does this database hold anything the demo
-- did not create? The demo signs all it writes: its till id on sales, a supplier
-- it seeded on every invoice, "Demo" on waste notes and transfer requests.
create or replace function public.public_demo_foreign_data()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.sales s
                  where s.device_id is null
                     or (s.device_id not in ('public-demo-sim', 'public-demo-till') and s.device_id not like 'demo-tablet-%'))
      or exists (select 1 from public.products p
                  where not exists (select 1 from public.public_demo_own o where o.id = p.id)
                    -- The one product a canned scan adds (src/lib/demo/ai-fixtures.ts).
                    and not (lower(p.name) = 'granada mollar' and exists (select 1 from public.public_demo_own)))
      or exists (select 1 from public.suppliers x where not exists (select 1 from public.public_demo_own o where o.id = x.id))
      or exists (select 1 from public.invoices i where i.supplier_id is null)
      or exists (select 1 from public.inventory_ledger l where l.movement_type = 'spoilage' and coalesce(l.note, '') not like 'Demo:%')
      or exists (select 1 from public.stock_transfers t where coalesce(t.requested_by, '') not like 'Demo%')
$$;

-- public_demo_marker -----------------------------------------------------------
-- The database's key. False for good once there is foreign data.
create or replace function public.public_demo_marker()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_blocked timestamptz;
begin
  select s.reset_blocked_at into v_blocked from public.public_demo_state s;
  if not found or v_blocked is not null then
    return false;
  end if;
  if public.public_demo_foreign_data() then
    update public.public_demo_state set reset_blocked_at = now() where id;
    return false;
  end if;
  return true;
end;
$$;

-- public_demo_installed --------------------------------------------------------
-- Was setup.sql ever run here? A shop whose app has the demo switched off asks
-- this when it starts, and refuses to run on a demo database.
create or replace function public.public_demo_installed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.public_demo_state)
$$;

-- public_demo_allow_write ------------------------------------------------------
-- One visitor write. Counted here, so the limit holds across serverless instances.
--   'ok'        allowed (and counted)
--   'rate'      120 writes an hour per visitor, or 6000 for everybody, used up
--   'full'      the database holds too many rows; the daily reset empties it
--   'transfers' that shop already has 5 transfer requests pending
--   'starting'  the demo data is not loaded yet
--   'drafts'    (p_drafts) 100 invoice lines already wait to be published
create or replace function public.public_demo_allow_write(
  p_client_key text,
  p_transfer_to smallint default null,
  p_drafts boolean default false,
  p_max_rows integer default 400000
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_mine integer;
  v_all integer;
begin
  if p_client_key is null or length(p_client_key) > 128 or not exists (select 1 from public.public_demo_state) then
    return 'rate';
  end if;
  -- A write before the first load would leave the database "not empty" for good.
  if not exists (select 1 from public.sales) then
    return 'starting';
  end if;
  perform pg_advisory_xact_lock(hashtext('public_demo_writes'));
  delete from public.public_demo_writes where created_at < now() - interval '1 hour';
  select (count(*) filter (where w.client_key = p_client_key))::integer, count(*)::integer
    into v_mine, v_all
    from public.public_demo_writes w;
  if v_mine >= 120 or v_all >= 6000 then
    return 'rate';
  end if;
  if (select count(*) from public.sales)
     + (select count(*) from public.sale_items)
     + (select count(*) from public.inventory_ledger)
     + (select count(*) from public.invoices)
     + (select count(*) from public.invoice_lines)
     + (select count(*) from public.unloading_events)
     + (select count(*) from public.stock_transfers) >= p_max_rows
  then
    return 'full';
  end if;
  if p_transfer_to is not null
     and (select count(*) from public.stock_transfers t where t.status = 'pending' and t.to_shop_id = p_transfer_to) >= 5
  then
    return 'transfers';
  end if;
  if p_drafts and (select count(*) from public.invoice_lines l where l.status = 'draft') >= 100 then
    return 'drafts';
  end if;
  insert into public.public_demo_writes (client_key) values (p_client_key);
  return 'ok';
end;
$$;

-- Hard limits -------------------------------------------------------------------
-- Checked by the write itself, under a lock, so that requests arriving together
-- cannot pass them. The app answers INVALID_PAYLOAD; public_demo_allow_write
-- gives the friendly message first. Without the mark, or once blocked, they do
-- nothing: a real shop that ran this file by mistake is not held back by them.
create or replace function public.public_demo_cap_transfers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.public_demo_state s where s.reset_blocked_at is null) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('public_demo_transfers'));
  if (select count(*) from public.stock_transfers t where t.status = 'pending' and t.to_shop_id = new.to_shop_id) >= 5 then
    raise exception 'INVALID_PAYLOAD' using detail = 'Demo: 5 solicitudes pendientes', errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- "Approve & Push" sends every draft at once and takes at most 500.
create or replace function public.public_demo_cap_drafts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.public_demo_state s where s.reset_blocked_at is null) then
    return new;
  end if;
  -- The seed and the simulator set huerta.demo_own_write; no request can.
  if new.status = 'draft' and current_setting('huerta.demo_own_write', true) is distinct from 'on' then
    perform pg_advisory_xact_lock(hashtext('public_demo_drafts'));
    if (select count(*) from public.invoice_lines l where l.status = 'draft') >= 150 then
      raise exception 'INVALID_PAYLOAD' using detail = 'Demo: demasiadas líneas sin publicar', errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

-- Correct PINs are published and never locked out: keep only the newest 1000.
create or replace function public.public_demo_trim_logins()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.public_demo_state s where s.reset_blocked_at is null) then
    return null;
  end if;
  delete from public.auth_pin_attempts a
   where a.succeeded
     and a.id <= (select b.id from public.auth_pin_attempts b where b.succeeded order by b.id desc offset 1000 limit 1);
  return null;
end;
$$;

create or replace trigger public_demo_cap_transfers
  before insert on public.stock_transfers
  for each row execute function public.public_demo_cap_transfers();
create or replace trigger public_demo_cap_drafts
  before insert on public.invoice_lines
  for each row execute function public.public_demo_cap_drafts();
create or replace trigger public_demo_trim_logins
  after update of succeeded on public.auth_pin_attempts
  for each row when (new.succeeded) execute function public.public_demo_trim_logins();

-- public_demo_simulate ---------------------------------------------------------
-- One batch of fake trade up to now: at most p_max_sales tickets and 7 days back.
-- Every day, 09:00-14:00 and 17:00-20:30. A ticket's id comes from the secret
-- salt, the shop and the time slot, and a slot already recorded is skipped.
-- Everything goes through the same RPCs as the app, so the ledger rules hold.
-- Internal: the app calls public_demo_tick, the reset calls this.
create or replace function public.public_demo_simulate(p_max_sales integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_slot_seconds constant integer := 240;          -- one possible ticket per shop every 4 minutes
  v_state record;
  v_now timestamptz := now();
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  v_max_sales integer := least(greatest(coalesce(p_max_sales, 150), 1), 300);
  v_from timestamptz;
  v_slot timestamptz;
  v_local timestamp;
  v_ids uuid[];
  v_prices numeric[];
  v_n integer;
  v_shop record;
  v_hash bigint;
  v_items jsonb;
  v_line integer;
  v_pick integer;
  v_sales integer := 0;
  v_deliveries integer := 0;
  v_caught_up boolean;
  v_product record;
  v_crates_by_shop jsonb;
  v_total_crates integer;
  v_cost numeric;
  v_markup numeric;
  v_result jsonb;
  v_publish jsonb := '[]';
  v_target bigint;
  v_stock bigint;
  v_crates integer;
  v_count integer;
  v_transfer record;
  v_sale_id uuid;
begin
  perform set_config('huerta.demo_own_write', 'on', true);
  select * into strict v_state from public.public_demo_state;

  select array_agg(p.id order by p.name, p.id), array_agg(p.current_retail_price_per_kg order by p.name, p.id)
    into v_ids, v_prices
    from public.products p
   where p.is_active and p.current_retail_price_per_kg > 0;
  v_n := coalesce(cardinality(v_ids), 0);
  -- Nothing to sell: leave the cursor alone, so the history is still backfilled later.
  if v_n = 0 then
    return jsonb_build_object('status', 'empty');
  end if;

  -- 1. Restock, before selling so that every sale finds a cost: a manual delivery, published at once, for whatever is running low.
  for v_product in
    select p.id, p.name, p.category_bracket, p.default_crate_weight_grams as crate, p.current_retail_price_per_kg as price, p.is_promo
      from public.products p
     where p.is_active and p.current_retail_price_per_kg > 0
     order by p.name, p.id
  loop
    v_crates_by_shop := '{}';
    v_total_crates := 0;
    v_target := greatest(6::bigint * v_product.crate, 40000);
    for v_shop in select s.id from public.shops s where s.is_active order by s.id loop
      select coalesce(sum(l.grams_delta), 0) into v_stock
        from public.inventory_ledger l
       where l.shop_id = v_shop.id and l.product_id = v_product.id;
      if v_stock < greatest(2::bigint * v_product.crate, 15000) then
        v_crates := least(ceil((v_target - v_stock)::numeric / v_product.crate)::integer, 500);
        v_crates_by_shop := v_crates_by_shop || jsonb_build_object(v_shop.id::text, v_crates);
        v_total_crates := v_total_crates + v_crates;
      end if;
    end loop;
    continue when v_total_crates = 0;

    select l.cost_per_kg into v_cost
      from public.invoice_lines l
     where l.product_id = v_product.id and l.status = 'published'
     order by l.published_at desc, l.created_at desc, l.id desc
     limit 1;
    -- A cost a visitor typed must not stick: keep it between 30 % and 75 % of the price.
    v_cost := round(least(greatest(coalesce(v_cost, v_product.price * 0.6), v_product.price * 0.3), v_product.price * 0.75), 4);

    v_markup := least(greatest(round((v_product.price / private.true_cost_per_kg(v_cost) - 1) * 100, 2), -99.99), 999.99);

    v_result := public.create_manual_item(jsonb_build_object(
      'product_name', v_product.name,
      'category_bracket', v_product.category_bracket,
      'cost_per_kg', v_cost,
      'total_weight_grams', v_total_crates::bigint * v_product.crate,
      'crate_weight_grams', v_product.crate,
      'crates_by_shop', v_crates_by_shop,
      'markup_percent', v_markup,
      'final_retail_price_per_kg', v_product.price,
      'is_promo', v_product.is_promo,
      'supplier_name', 'Frutas Demo del Ebro S.L.'
    ));
    v_publish := v_publish || jsonb_build_object(
      'invoice_line_id', v_result ->> 'invoice_line_id',
      'markup_percent', v_markup,
      'final_retail_price_per_kg', v_product.price,
      'is_promo', v_product.is_promo
    );
    v_deliveries := v_deliveries + 1;
  end loop;

  if v_deliveries > 0 then
    perform public.publish_invoice_lines(v_publish);
  end if;

  -- 2. Sales: every day, Sundays and holidays included, so the demo never looks closed.
  v_from := greatest(coalesce(v_state.simulated_until, v_now - interval '7 days'), v_now - interval '7 days');
  v_slot := to_timestamp(ceil(extract(epoch from v_from) / c_slot_seconds) * c_slot_seconds);
  while v_slot <= v_now and v_sales < v_max_sales loop
    v_local := v_slot at time zone 'Europe/Madrid';
    if (v_local::time >= '09:00' and v_local::time < '14:00') or (v_local::time >= '17:00' and v_local::time < '20:30') then
      for v_shop in select s.id from public.shops s where s.is_active order by s.id loop
        v_hash := hashtextextended(format('%s:%s', v_shop.id, extract(epoch from v_slot)::bigint), 0) & 9223372036854775807;
        -- About 7 slots in 10 bring a customer.
        continue when v_hash % 100 >= 70;
        v_sale_id := md5(format('%s:%s:%s', v_state.id_salt, v_shop.id, extract(epoch from v_slot)::bigint))::uuid;
        continue when exists (select 1 from public.sales s where s.id = v_sale_id);
        v_items := '[]';
        for v_line in 1 .. 1 + ((v_hash / 100) % 4)::integer loop
          v_pick := 1 + ((v_hash / (1000 * v_line) + v_line * 7) % v_n)::integer;
          v_items := v_items || jsonb_build_object(
            'product_id', v_ids[v_pick],
            'grams_sold', 150 + ((v_hash / (37 * v_line)) % 320) * 5,
            'price_per_kg', v_prices[v_pick]
          );
        end loop;
        perform public.record_sale(
          p_shop_id => v_shop.id,
          p_payment_method => (array['cash', 'cash', 'card', 'card', 'bizum'])[1 + (v_hash / 13) % 5]::public.payment_method,
          p_items => v_items,
          p_sale_id => v_sale_id,
          p_sold_at => v_slot,
          p_device_id => 'public-demo-sim'
        );
        v_sales := v_sales + 1;
      end loop;
    end if;
    v_slot := v_slot + make_interval(secs => c_slot_seconds);
  end loop;
  v_caught_up := v_slot > v_now;

  -- The rest is about "now": only once the history is up to date.
  if v_caught_up then
    -- 3. A delivery waiting on the unloading screen.
    if not exists (select 1 from public.invoice_lines l where l.status = 'draft') then
      perform public.ingest_parsed_invoice(jsonb_build_object(
        'supplier_name', 'Frutas Ficticias del Moncayo S.L.',
        'supplier_tax_id', 'B00000002',
        'invoice_number', 'DEMO-SIM-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
        'lines', (
          select jsonb_agg(jsonb_build_object(
                   'raw_product_name', upper(x.name), 'normalized_product_name', x.name,
                   'category_bracket', x.category_bracket, 'crates_bought', 6,
                   'total_weight_grams', 6 * x.default_crate_weight_grams,
                   'cost_per_kg', round(x.current_retail_price_per_kg * 0.6, 4),
                   'markup_percent', round((x.current_retail_price_per_kg
                     / private.true_cost_per_kg(round(x.current_retail_price_per_kg * 0.6, 4)) - 1) * 100, 2),
                   'final_retail_price_per_kg', x.current_retail_price_per_kg))
            from (select p.name, p.category_bracket, p.default_crate_weight_grams, p.current_retail_price_per_kg
                    from public.products p
                   where p.is_active and p.current_retail_price_per_kg > 0 and p.category_bracket <> 'Frutos Secos'
                   order by random()
                   limit 4) x
        )
      ));
    end if;

    -- 4. Waste: up to 5 entries a day, one per tick.
    select count(*) into v_count
      from public.inventory_ledger l
     where l.movement_type = 'spoilage' and l.note = 'Demo: merma simulada'
       and (l.created_at at time zone 'Europe/Madrid')::date = v_today;
    if v_count < 5 then
      select s.id into v_shop from public.shops s where s.is_active order by random() limit 1;
      perform public.record_spoilage(
        gen_random_uuid(), v_shop.id, v_ids[1 + floor(random() * v_n)::integer],
        150 + floor(random() * 150)::integer * 5, 'Demo: merma simulada');
    end if;

    -- 5. Keep 2 transfer requests waiting for the owner.
    select count(*) into v_count from public.stock_transfers t where t.status = 'pending';
    for v_line in 1 .. greatest(2 - v_count, 0) loop
      v_pick := 1 + floor(random() * v_n)::integer;
      select array_agg(s.id order by random()) as ids into v_transfer from public.shops s where s.is_active;
      if cardinality(v_transfer.ids) >= 2 then
        perform public.request_stock_transfer(v_transfer.ids[1], v_transfer.ids[2], v_ids[v_pick], 1 + v_line,
          (select 'Demo · Caja ' || s.name from public.shops s where s.id = v_transfer.ids[2]));
      end if;
    end loop;
  end if;

  update public.public_demo_state
     set simulated_until = v_slot,
         last_tick_at = v_now
   where id;

  return jsonb_build_object('status', 'ok', 'sales', v_sales, 'deliveries', v_deliveries, 'caught_up', v_caught_up);
end;
$$;

-- public_demo_tick -------------------------------------------------------------
-- The app's call when a page is visited, only in demo mode. Safe at any rate:
--   * one at a time (advisory lock; the others return 'busy');
--   * once caught up, at most one batch a minute ('throttled');
--   * the very first one, on an empty database, loads the invented catalogue.
create or replace function public.public_demo_tick(p_max_sales integer default 150)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_state record;
begin
  if not pg_try_advisory_xact_lock(hashtext('public_demo_tick')) then
    return jsonb_build_object('status', 'busy');
  end if;
  select * into v_state from public.public_demo_state for update;
  if not found or not public.public_demo_marker() then
    return jsonb_build_object('status', 'not_demo');
  end if;
  update public.public_demo_state set app_seen_at = clock_timestamp() where id;
  if not exists (select 1 from public.products)
     and not exists (select 1 from public.suppliers)
     and not exists (select 1 from public.invoices)
     and not exists (select 1 from public.sales)
     and not exists (select 1 from public.inventory_ledger)
  then
    perform public.public_demo_seed();
  end if;
  if v_state.last_tick_at > now() - interval '60 seconds'
     and v_state.simulated_until >= now() - interval '15 minutes' then
    return jsonb_build_object('status', 'throttled');
  end if;
  return public.public_demo_simulate(p_max_sales);
end;
$$;

-- public_demo_seed -------------------------------------------------------------
-- supabase/seed.sql, kept word for word (tests/public-demo compares them). Run by
-- the first tick on an empty database, and by the reset.
create or replace function public.public_demo_seed()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $seed$
begin
perform set_config('huerta.demo_own_write', 'on', true);
-- seed.sql: start
-- -----------------------------------------------------------------------------
-- Suppliers (fictional)
-- -----------------------------------------------------------------------------
insert into public.suppliers (id, name, tax_id) values
  ('a1000000-0000-4000-8000-000000000001', 'Frutas Demo del Ebro S.L.', 'B00000001'),
  ('a1000000-0000-4000-8000-000000000002', 'Frutas Ficticias del Moncayo S.L.', 'B00000002'),
  ('a1000000-0000-4000-8000-000000000003', 'Secos Demo de Aragón S.A.', 'A00000003')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Products: name, category, crate weight (g), retail €/kg
-- -----------------------------------------------------------------------------
insert into public.products (id, name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active)
values
  ('b1000000-0000-4000-8000-000000000001', 'Naranja',                  'Fruta',        15000,  1.79, true),
  ('b1000000-0000-4000-8000-000000000002', 'Mandarina',                'Fruta',        10000,  2.49, true),
  ('b1000000-0000-4000-8000-000000000003', 'Manzana Golden',           'Fruta',        13000,  2.29, true),
  ('b1000000-0000-4000-8000-000000000004', 'Pera Conferencia',         'Fruta',        12000,  2.49, true),
  ('b1000000-0000-4000-8000-000000000005', 'Plátano de Canarias',      'Fruta',        18000,  2.79, true),
  ('b1000000-0000-4000-8000-000000000006', 'Uva Blanca',               'Fruta',         5000,  3.49, true),
  ('b1000000-0000-4000-8000-000000000007', 'Kiwi',                     'Fruta',        10000,  3.99, true),
  ('b1000000-0000-4000-8000-000000000008', 'Fresa',                    'Fruta',         2000,  4.99, true),
  ('b1000000-0000-4000-8000-000000000009', 'Limón',                    'Fruta',        15000,  2.19, true),
  ('b1000000-0000-4000-8000-000000000010', 'Lechuga',                  'Verdura',       8000,  1.99, true),
  ('b1000000-0000-4000-8000-000000000011', 'Espinaca',                 'Verdura',       4000,  3.49, true),
  ('b1000000-0000-4000-8000-000000000012', 'Acelga',                   'Verdura',       8000,  1.89, true),
  ('b1000000-0000-4000-8000-000000000013', 'Brócoli',                  'Verdura',       6000,  2.99, true),
  ('b1000000-0000-4000-8000-000000000014', 'Tomate Daniela',           'Hortaliza',     6000,  2.39, true),
  -- Summer tomato from Huesca: out of season in winter, hence inactive.
  ('b1000000-0000-4000-8000-000000000015', 'Tomate Rosa de Barbastro', 'Hortaliza',     5000,  4.50, false),
  ('b1000000-0000-4000-8000-000000000016', 'Pimiento Rojo',            'Hortaliza',     5000,  2.99, true),
  ('b1000000-0000-4000-8000-000000000017', 'Cebolla',                  'Hortaliza',    20000,  1.29, true),
  ('b1000000-0000-4000-8000-000000000018', 'Patata',                   'Hortaliza',    25000,  0.99, true),
  ('b1000000-0000-4000-8000-000000000019', 'Calabacín',                'Hortaliza',     8000,  1.79, true),
  ('b1000000-0000-4000-8000-000000000020', 'Zanahoria',                'Hortaliza',    10000,  1.19, true),
  ('b1000000-0000-4000-8000-000000000021', 'Almendra Marcona',         'Frutos Secos',  5000, 14.90, true),
  ('b1000000-0000-4000-8000-000000000022', 'Nuez',                     'Frutos Secos',  5000,  7.90, true),
  ('b1000000-0000-4000-8000-000000000023', 'Aceituna Empeltre',        'Otros',         5000,  6.50, true),
  -- New product of the draft factura: stays inactive until the owner publishes it.
  ('b1000000-0000-4000-8000-000000000024', 'Caqui Persimon',           'Fruta',         5000,  2.03, false)
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- PUBLISHED factura (8 days ago), unloaded across the 3 shops, then published.
-- -----------------------------------------------------------------------------
create temp table demo_published_lines (
  product text primary key,
  raw_name text not null,
  brand text,
  crates integer not null,
  total_grams bigint not null,
  cost numeric not null,
  price numeric not null,
  promo boolean not null,
  shop1 integer not null,
  shop2 integer not null,
  shop3 integer not null
) on commit drop;

insert into demo_published_lines values
  ('Naranja',             'NARANJA NAVELINA CAL.4 CAT.I', 'Cítricos Demo',     12, 180240,  1.10,  1.79, false, 5, 4, 3),
  ('Mandarina',           'MANDARINA CLEMENULES CAT.I',   'Cítricos Demo',     10, 100000,  1.45,  1.99, true,  4, 3, 3),
  ('Manzana Golden',      'MANZANA GOLDEN 75/80',         null,                 8, 104000,  1.30,  2.29, false, 3, 3, 2),
  ('Pera Conferencia',    'PERA CONFERENCIA 60+',         null,                 6,  72000,  1.40,  2.49, false, 2, 2, 2),
  ('Plátano de Canarias', 'PLATANO CANARIAS EXTRA',       'Plátano Demo IGP',   8, 143850,  1.75,  2.79, false, 3, 3, 2),
  ('Uva Blanca',          'UVA BLANCA ALEDO',             null,                 6,  30000,  2.10,  3.49, false, 2, 2, 2),
  ('Kiwi',                'KIWI HAYWARD 27',              null,                 5,  50000,  2.30,  3.99, false, 2, 2, 1),
  ('Limón',               'LIMON FINO PRIMOFIORI',        'Cítricos Demo',      4,  60000,  1.20,  2.19, false, 2, 1, 1),
  ('Tomate Daniela',      'TOMATE DANIELA G',             null,                10,  60000,  1.35,  2.39, false, 3, 3, 4),
  ('Pimiento Rojo',       'PIMIENTO ROJO CALIFORNIA',     null,                 6,  30000,  1.70,  2.99, false, 2, 2, 2),
  ('Cebolla',             'CEBOLLA SACO 20KG',            null,                 4,  80000,  0.65,  1.29, false, 2, 1, 1),
  ('Patata',              'PATATA AGRIA LAVADA',          null,                 6, 150300,  0.48,  0.99, false, 2, 2, 2),
  ('Zanahoria',           'ZANAHORIA CAJA 10KG',          null,                 3,  30000,  0.62,  1.19, false, 1, 1, 1),
  ('Brócoli',             'BROCOLI CAT.I',                null,                 4,  24000,  1.60,  2.99, false, 2, 1, 1),
  ('Espinaca',            'ESPINACA HOJA',                null,                 6,  24000,  1.90,  3.49, false, 2, 2, 2),
  ('Almendra Marcona',    'ALMENDRA MARCONA PELADA',      'Secos Demo',         3,  15000,  9.50, 14.90, false, 1, 1, 1);

do $$
declare
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  v_result jsonb;
  v_line jsonb;
  v_demo record;
  v_publish jsonb := '[]';
begin
  v_result := public.ingest_parsed_invoice(jsonb_build_object(
    'supplier_name', 'Frutas Demo del Ebro S.L.',
    'supplier_tax_id', 'B-00000001',
    'invoice_number', 'DEMO-2026-0001',
    'invoice_date', to_char(v_today - 8, 'YYYY-MM-DD'),
    'lines', (
      select jsonb_agg(jsonb_build_object(
               'raw_product_name', d.raw_name,
               'normalized_product_name', d.product,
               'category_bracket', p.category_bracket,
               'brand_on_invoice', d.brand,
               'crates_bought', d.crates,
               'total_weight_grams', d.total_grams,
               'cost_per_kg', d.cost,
               'final_retail_price_per_kg', round(d.cost * 1.35, 2)
             ) order by p.category_bracket, d.product)
        from demo_published_lines d
        join public.products p on lower(p.name) = lower(d.product)
    )
  ));

  if (v_result ->> 'duplicate')::boolean then
    raise notice 'Demo: la factura DEMO-2026-0001 ya existe, se omite.';
    return;
  end if;

  for v_line in select value from jsonb_array_elements(v_result -> 'lines') loop
    select * into strict v_demo from demo_published_lines d where lower(d.product) = lower(v_line ->> 'product_name');

    if v_demo.shop1 > 0 then
      perform public.record_unloading_event((v_line ->> 'invoice_line_id')::uuid, 1::smallint, v_demo.shop1, v_demo.shop1);
    end if;
    if v_demo.shop2 > 0 then
      perform public.record_unloading_event((v_line ->> 'invoice_line_id')::uuid, 2::smallint, v_demo.shop2, v_demo.shop2);
    end if;
    if v_demo.shop3 > 0 then
      perform public.record_unloading_event((v_line ->> 'invoice_line_id')::uuid, 3::smallint, v_demo.shop3, v_demo.shop3);
    end if;

    v_publish := v_publish || jsonb_build_object(
      'invoice_line_id', v_line ->> 'invoice_line_id',
      'markup_percent', round((v_demo.price / private.true_cost_per_kg(v_demo.cost) - 1) * 100, 2),
      'final_retail_price_per_kg', v_demo.price,
      'is_promo', v_demo.promo
    );
  end loop;

  perform public.publish_invoice_lines(v_publish);
end;
$$;

-- -----------------------------------------------------------------------------
-- DRAFT factura (today) for the unloading / price review demo, partly unloaded.
-- -----------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
  v_line jsonb;
begin
  v_result := public.ingest_parsed_invoice(jsonb_build_object(
    'supplier_name', 'Frutas Ficticias del Moncayo S.L.',
    'supplier_tax_id', 'B00000002',
    'invoice_number', 'DEMO-2026-0002',
    'lines', jsonb_build_array(
      jsonb_build_object('raw_product_name', 'UVA BLANCA ALEDO EMBOLSADA', 'normalized_product_name', 'Uva Blanca',
        'category_bracket', 'Fruta', 'brand_on_invoice', 'Uvas Demo', 'crates_bought', 20,
        'total_weight_grams', 100000, 'cost_per_kg', 2.20, 'final_retail_price_per_kg', 3.10),
      jsonb_build_object('raw_product_name', 'LECHUGA ROMANA', 'normalized_product_name', 'Lechuga',
        'category_bracket', 'Verdura', 'crates_bought', 10,
        'total_weight_grams', 80000, 'cost_per_kg', 0.95, 'final_retail_price_per_kg', 1.34),
      jsonb_build_object('raw_product_name', 'ACELGA MANOJO', 'normalized_product_name', 'Acelga',
        'category_bracket', 'Verdura', 'crates_bought', 5,
        'total_weight_grams', 40000, 'cost_per_kg', 0.80, 'final_retail_price_per_kg', 1.13),
      jsonb_build_object('raw_product_name', 'CALABACIN VERDE', 'normalized_product_name', 'Calabacín',
        'category_bracket', 'Hortaliza', 'crates_bought', 8,
        'total_weight_grams', 64000, 'cost_per_kg', 0.90, 'final_retail_price_per_kg', 1.27),
      jsonb_build_object('raw_product_name', 'CAQUI PERSIMON RIBERA', 'normalized_product_name', 'Caqui Persimon',
        'category_bracket', 'Fruta', 'crates_bought', 6,
        'total_weight_grams', 30000, 'cost_per_kg', 1.50, 'final_retail_price_per_kg', 2.12, 'needs_review', true)
    )
  ));

  if (v_result ->> 'duplicate')::boolean then
    raise notice 'Demo: la factura DEMO-2026-0002 ya existe, se omite.';
    return;
  end if;

  -- 8 of the 20 crates of grapes already left at Shop 1.
  select value into v_line from jsonb_array_elements(v_result -> 'lines') where value ->> 'product_name' = 'Uva Blanca';
  perform public.record_unloading_event((v_line ->> 'invoice_line_id')::uuid, 1::smallint, 8, 8);
end;
$$;

-- -----------------------------------------------------------------------------
-- Sales: 2 tickets per shop per day over the previous 7 days (fixed sale ids).
-- -----------------------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  v_products uuid[];
  v_prices numeric[];
  v_items jsonb;
  v_day integer;
  v_shop integer;
  v_ticket integer;
  v_item integer;
  v_pick integer;
begin
  select array_agg(p.id order by p.name), array_agg(p.current_retail_price_per_kg order by p.name)
    into v_products, v_prices
    from public.products p
   where p.name in (select product from demo_published_lines);

  for v_day in 1 .. 7 loop
    for v_shop in 1 .. 3 loop
      for v_ticket in 1 .. 2 loop
        v_items := '[]';
        for v_item in 1 .. 1 + (v_day + v_shop + v_ticket) % 3 loop
          v_pick := 1 + (v_day * 7 + v_shop * 5 + v_ticket * 3 + v_item * 11) % cardinality(v_products);
          v_items := v_items || jsonb_build_object(
            'product_id', v_products[v_pick],
            'grams_sold', 250 + (v_day * 137 + v_shop * 61 + v_ticket * 29 + v_item * 47) % 1250,
            'price_per_kg', v_prices[v_pick]
          );
        end loop;

        perform public.record_sale(
          p_shop_id => v_shop::smallint,
          p_payment_method => (array['cash', 'card', 'bizum'])[1 + (v_day + v_shop + v_ticket) % 3]::public.payment_method,
          p_items => v_items,
          p_sale_id => format('c1%s%s%s000-0000-4000-8000-000000000000', v_day, v_shop, v_ticket)::uuid,
          p_sold_at => ((v_today - v_day)::timestamp
                        + make_interval(hours => 9 + (v_ticket - 1) * 6 + v_shop, mins => (v_day * 13 + v_shop * 7) % 60))
                       at time zone 'Europe/Madrid',
          p_device_id => format('demo-tablet-%s', v_shop)
        );
      end loop;
    end loop;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Pending transfer: Shop 1 asks Shop 3 for 2 crates of Tomate Daniela.
-- -----------------------------------------------------------------------------
insert into public.stock_transfers (id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, requested_at, requested_by)
select 'e1000000-0000-4000-8000-000000000001', 3, 1, p.id, 2, 2 * p.default_crate_weight_grams::bigint,
       now() - interval '20 minutes', 'Demo · Caja Shop 1'
  from public.products p
 where p.id = 'b1000000-0000-4000-8000-000000000014'
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Owner's usual order (crates) per weekday, Monday (1) .. Saturday (6).
-- -----------------------------------------------------------------------------
insert into public.purchase_baselines (product_id, weekday, baseline_crates)
select b.product_id::uuid, w.weekday, b.crates[w.weekday]
  from (values
          ('b1000000-0000-4000-8000-000000000001', array[8, 8, 9, 10, 13, 14]),  -- Naranja
          ('b1000000-0000-4000-8000-000000000005', array[6, 6, 7, 7, 9, 10]),    -- Plátano de Canarias
          ('b1000000-0000-4000-8000-000000000006', array[3, 3, 3, 4, 6, 7]),     -- Uva Blanca
          ('b1000000-0000-4000-8000-000000000014', array[7, 7, 8, 9, 11, 12]),   -- Tomate Daniela
          ('b1000000-0000-4000-8000-000000000018', array[4, 4, 4, 5, 6, 6])      -- Patata
       ) as b (product_id, crates)
 cross join generate_series(1, 6) as w (weekday)
on conflict do nothing;

-- The holiday calendar is NOT demo data: it ships in the production migration
-- supabase/migrations/20261216000100_calendar.sql (applied before this seed). Its
-- 'Nochevieja – uvas' rows target 'uva%blanca%', i.e. the demo 'Uva Blanca' above.
-- seed.sql: end
insert into public.public_demo_own (id)
select p.id from public.products p union all select x.id from public.suppliers x
on conflict do nothing;
end;
$seed$;

-- public_demo_reset ------------------------------------------------------------
-- Back to the seed with a full week of history, in one transaction. Keeps the
-- shops, the holiday calendar and the demo marker. Run by pg_cron every night, or
-- by hand: select public.public_demo_reset();
--   'reset'    done
--   'idle'     nothing touched: the app has not called since the last reset
--   'blocked'  nothing touched, now or ever: there is data the demo did not create
create or replace function public.public_demo_reset()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_state record;
  v_result jsonb;
begin
  if not exists (select 1 from public.public_demo_state) then
    raise exception 'DEMO_RESET_REFUSED: this database is not marked as a demo.';
  end if;
  perform pg_advisory_xact_lock(hashtext('public_demo_tick'));
  select * into strict v_state from public.public_demo_state for update;
  -- No sale may slip in between the check and the wipe. The strongest lock at once:
  -- upgrading a weaker one later could deadlock with a sale in progress.
  lock table public.sales in access exclusive mode;

  if not public.public_demo_marker() then
    -- pg_cron records a return value as success: say it in the log too.
    raise warning 'public demo: reset blocked, this database holds data the demo did not create';
    return 'blocked';
  end if;
  if v_state.app_seen_at is null or v_state.app_seen_at <= coalesce(v_state.last_reset_at, '-infinity') then
    return 'idle';
  end if;

  -- The ledger rejects TRUNCATE by trigger: off for this transaction only.
  -- Every table is named: a new one is wiped only once someone adds it here
  -- (tests/public-demo fails until it is listed here or as kept).
  alter table public.inventory_ledger disable trigger inventory_ledger_no_truncate;
  truncate table
    public.inventory_ledger,
    public.sale_items,
    public.sales,
    public.unloading_events,
    public.invoice_lines,
    public.invoices,
    public.stock_transfers,
    public.purchase_baselines,
    public.products,
    public.suppliers,
    public.webhook_events,
    public.cron_runs,
    public.auth_pin_attempts,
    public.public_demo_writes,
    public.public_demo_own
  restart identity;
  alter table public.inventory_ledger enable trigger inventory_ledger_no_truncate;

  update public.public_demo_state
     set simulated_until = null, last_tick_at = null, last_reset_at = clock_timestamp()
   where id;
  perform public.public_demo_seed();
  -- Fill the whole week now, so the first visitor of the morning sees it all.
  for i in 1 .. 100 loop
    v_result := public.public_demo_simulate(300);
    exit when v_result ->> 'status' <> 'ok' or (v_result ->> 'caught_up')::boolean;
  end loop;
  return 'reset';
end;
$$;

-- Supabase grants EXECUTE on new functions to the API roles: undo it. The app
-- may mark, limit and simulate; only the database owner may seed or reset.
revoke all on function public.public_demo_foreign_data() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_cap_transfers() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_cap_drafts() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_trim_logins() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_marker() from public, anon, authenticated;
revoke all on function public.public_demo_installed() from public, anon, authenticated;
revoke all on function public.public_demo_allow_write(text, smallint, boolean, integer) from public, anon, authenticated;
revoke all on function public.public_demo_tick(integer) from public, anon, authenticated;
revoke all on function public.public_demo_simulate(integer) from public, anon, authenticated, service_role;
revoke all on function public.public_demo_seed() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_reset() from public, anon, authenticated, service_role;
grant execute on function public.public_demo_marker() to service_role;
grant execute on function public.public_demo_installed() to service_role;
grant execute on function public.public_demo_allow_write(text, smallint, boolean, integer) to service_role;
grant execute on function public.public_demo_tick(integer) to service_role;

-- Daily reset at 02:00 UTC, the night in Zaragoza.
do $$
begin
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    -- Scheduling the same job name again replaces it.
    perform cron.schedule('huerta-public-demo-reset', '0 2 * * *', 'select public.public_demo_reset()');
  else
    raise warning 'pg_cron is not available: the demo will not reset by itself.';
  end if;
end;
$$;

-- Tell the REST API about the new functions.
notify pgrst, 'reload schema';

commit;

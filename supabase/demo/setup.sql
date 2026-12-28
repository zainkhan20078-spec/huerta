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
     or exists (select 1 from public.feature_setting_changes)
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
  reset_blocked_at timestamptz,
  -- Picture files the website has (public/demo/products), so a nightly reset keeps them.
  images text[] not null default '{}'
);
insert into public.public_demo_state (id) values (true) on conflict do nothing;

-- The screens are in Spanish: "Tienda 1", as in supabase/seed.sql (the migration says "Shop 1").
-- Open every weekday, as the simulator trades: otherwise two screens ask for the closing days.
update public.shops set name = 'Tienda ' || id where name like 'Shop %';
update public.shops set closed_weekdays = '{}';

-- Recent visitor writes, for the abuse limit. client_key is a keyed hash, never an IP.
create table if not exists public.public_demo_writes (
  id bigint generated always as identity primary key,
  client_key text not null,
  created_at timestamptz not null default now()
);
create index if not exists public_demo_writes_created_at on public.public_demo_writes (created_at);

-- The products and suppliers the seed created (public_demo_seed fills it).
create table if not exists public.public_demo_own (id uuid primary key);

-- What the simulator knows about each product: invented cost, how much a shop sells
-- on an ordinary day, what a customer takes, and its season (null = all year).
create table if not exists public.public_demo_products (
  product_id uuid primary key references public.products (id) on delete cascade,
  cost_per_kg numeric(10, 4) not null,
  daily_grams integer not null,
  basket_grams integer not null,
  months integer[]
);

alter table public.public_demo_state enable row level security;
alter table public.public_demo_writes enable row level security;
alter table public.public_demo_own enable row level security;
alter table public.public_demo_products enable row level security;
revoke all on public.public_demo_state, public.public_demo_writes, public.public_demo_own, public.public_demo_products
  from public, anon, authenticated, service_role;

-- public_demo_foreign_data -----------------------------------------------------
-- The one question behind every guard: does this database hold anything the demo
-- did not create? The demo signs all it writes: its till id on sales, a supplier
-- it seeded on every invoice, "Demo" on waste notes and transfer requests. It never
-- stores a switch of "Funciones": what a visitor switches stays in their browser.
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
      or exists (select 1 from public.feature_setting_changes)
      or exists (select 1 from public.feature_settings f where not f.baseline)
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

-- The simulated clock ------------------------------------------------------------
-- record_sale and friends stamp "now". While the simulator fills in past days it
-- sets huerta.demo_clock, so that the ledger, the deliveries, the transfers and the
-- tickets' arrival carry the simulated time and every day adds up. The day close
-- compares them with each other (tests/public-demo/day-close.test.ts). No request can set it.
create or replace function public.public_demo_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clock timestamptz := nullif(current_setting('huerta.demo_clock', true), '')::timestamptz;
begin
  if v_clock is null then
    return new;
  end if;
  if tg_table_name = 'inventory_ledger' then
    new.created_at := v_clock;
  elsif tg_table_name = 'unloading_events' then
    if tg_op = 'INSERT' then
      new.created_at := v_clock;
    end if;
    if new.posted_to_ledger_at is not null then
      new.posted_to_ledger_at := v_clock;
    end if;
  elsif tg_table_name = 'sales' then
    new.received_at := v_clock;
  elsif tg_table_name = 'invoices' then
    new.invoice_date := (v_clock at time zone 'Europe/Madrid')::date;
  elsif tg_op = 'INSERT' then
    new.requested_at := v_clock;
  else
    new.resolved_at := v_clock;
  end if;
  return new;
end;
$$;

create or replace trigger public_demo_stamp
  before insert on public.inventory_ledger
  for each row execute function public.public_demo_stamp();
create or replace trigger public_demo_stamp
  before insert on public.invoices
  for each row execute function public.public_demo_stamp();
create or replace trigger public_demo_stamp
  before insert or update of posted_to_ledger_at on public.unloading_events
  for each row execute function public.public_demo_stamp();
create or replace trigger public_demo_stamp
  before insert on public.sales
  for each row execute function public.public_demo_stamp();
create or replace trigger public_demo_stamp
  before insert or update of resolved_at on public.stock_transfers
  for each row execute function public.public_demo_stamp();

-- How busy a day is for a product, the way the buying advisor expects it: Friday
-- and Saturday +30 %, Monday and Tuesday -15 %, and the strongest fiesta of the next
-- 4 days, felt more the closer it is.
create or replace function public.public_demo_day_factor(p_day date, p_product uuid, p_category public.product_category)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case extract(dow from p_day)::integer when 5 then 1.3 when 6 then 1.3 when 1 then 0.85 when 2 then 0.85 else 1.0 end
         * greatest(1.0, coalesce((
             select max(1 + (e.demand_multiplier - 1) * (1 - 0.12 * (e.event_date - p_day)))
               from public.v_calendar_events e
              where e.event_date between p_day and p_day + 4
                and (p_product = any (e.affected_product_ids)
                     or p_category::text = any (e.affected_categories)
                     or (cardinality(e.affected_product_ids) = 0 and cardinality(e.affected_categories) = 0))
           ), 1.0))
$$;

-- A repeatable "random" number from 0 to p_below - 1.
create or replace function public.public_demo_dice(p_key text, p_below integer)
returns integer
language sql
immutable
security definer
set search_path = ''
as $$
  select ((hashtextextended(p_key, 0) & 9223372036854775807) % p_below)::integer
$$;

-- The same text gives the same id, in the shape the app's validation expects.
create or replace function public.public_demo_uuid(p_key text)
returns uuid
language sql
immutable
security definer
set search_path = ''
as $$
  select (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-4' || substr(h, 14, 3) || '-8' || substr(h, 18, 3) || '-' || substr(h, 21, 12))::uuid
    from md5(p_key) as h
$$;

-- public_demo_simulate ---------------------------------------------------------
-- One batch of fake trade up to now: at most about p_max_sales tickets, from 7 days
-- back. Trade follows the real calendar (closed days have nothing), 09:00-14:00 and
-- 17:00-20:30. Each open morning the shops restock; at midday and at closing there
-- is waste, a sell-out or two, one count below zero and a sale at an old price, so
-- that there is something to look at when closing the day. Everything goes through
-- the same RPCs as the app, and weights are multiples of 5 g.
-- Internal: the app calls public_demo_tick, the reset calls this.
create or replace function public.public_demo_simulate(p_max_sales integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_slot_seconds constant integer := 240;
  c_slots_per_day constant integer := 127;         -- 4-minute slots in the opening hours
  v_state record;
  v_now timestamptz := now();
  v_max_sales integer := least(greatest(coalesce(p_max_sales, 200), 1), 300);
  v_from timestamptz;
  v_slot timestamptz;
  v_local timestamp;
  v_time time;
  v_date date;
  v_closed boolean;
  v_key text;
  v_shops smallint[];
  v_ns integer;
  -- The catalogue on sale, one entry per product.
  v_ids uuid[];
  v_prices numeric[];
  v_crates integer[];
  v_daily integer[];
  v_baskets integer[];
  v_n integer;
  -- Grams in each shop: index (shop - 1) * v_n + product.
  v_stock bigint[];
  -- Today's expected grams per product and shop, and the running weight of its tickets.
  v_demand numeric[];
  v_cum numeric[];
  v_tickets numeric;
  -- Today's problem cases: 1 sells out at midday, 2 goes below zero, 3 and 4 sell out at closing.
  v_pick_at integer[];
  v_pick_shop integer[];
  v_sales integer := 0;
  v_deliveries integer := 0;
  v_shop integer;
  v_i integer;
  v_k integer;
  v_ticket integer;
  v_line integer;
  v_items jsonb;
  v_grams bigint;
  v_at integer;
  v_price numeric;
  v_need integer;
  v_order jsonb;
  v_total integer;
  v_cost numeric;
  v_markup numeric;
  v_result jsonb;
  v_publish jsonb;
  v_base bigint;
  v_sale_id uuid;
  v_other integer;
begin
  perform set_config('huerta.demo_own_write', 'on', true);
  select * into strict v_state from public.public_demo_state;
  select array_agg(s.id order by s.id) into v_shops from public.shops s where s.is_active;
  v_ns := cardinality(v_shops);

  select array_agg(p.id order by p.id), array_agg(p.current_retail_price_per_kg order by p.id),
         array_agg(p.default_crate_weight_grams order by p.id), array_agg(d.daily_grams order by p.id),
         array_agg(d.basket_grams order by p.id)
    into v_ids, v_prices, v_crates, v_daily, v_baskets
    from public.products p
    join public.public_demo_products d on d.product_id = p.id
   where p.is_active and p.current_retail_price_per_kg > 0;
  v_n := coalesce(cardinality(v_ids), 0);
  -- Nothing to sell: leave the cursor alone, so the history is still backfilled later.
  if v_n = 0 or v_ns is null then
    return jsonb_build_object('status', 'empty');
  end if;

  select array_agg(coalesce(l.grams, 0) order by s.ord, c.ord)
    into v_stock
    from unnest(v_shops) with ordinality as s (id, ord)
   cross join unnest(v_ids) with ordinality as c (id, ord)
    left join (select shop_id, product_id, sum(grams_delta)::bigint as grams from public.inventory_ledger group by 1, 2) l
      on l.shop_id = s.id and l.product_id = c.id;

  -- From 00:00, 7 days ago.
  v_from := ((v_now at time zone 'Europe/Madrid')::date - 7)::timestamp at time zone 'Europe/Madrid';
  v_from := greatest(coalesce(v_state.simulated_until, v_from), v_from);
  v_slot := to_timestamp(ceil(extract(epoch from v_from) / c_slot_seconds) * c_slot_seconds);

  while v_slot <= v_now and v_sales < v_max_sales loop
    v_local := v_slot at time zone 'Europe/Madrid';
    v_time := v_local::time;
    if not ((v_time >= '09:00' and v_time < '14:00') or (v_time >= '17:00' and v_time < '20:30')) then
      v_slot := v_slot + make_interval(secs => c_slot_seconds);
      continue;
    end if;

    if v_date is distinct from v_local::date then
      v_date := v_local::date;
      v_key := v_state.id_salt::text || v_date::text;
      v_closed := exists (select 1 from public.calendar_events e where e.event_date = v_date and e.shops_closed);
      select array_agg(x.demand order by x.ord), array_agg(x.cum order by x.ord)
        into v_demand, v_cum
        from (select y.ord, y.demand,
                     sum(y.demand / y.basket * (70 + public.public_demo_dice(v_key || y.id::text, 61)) / 100.0) over (order by y.ord) as cum
                from (select c.ord, c.id, c.basket,
                             c.daily * public.public_demo_day_factor(v_date, c.id, p.category_bracket) as demand
                        from unnest(v_ids, v_daily, v_baskets) with ordinality as c (id, daily, basket, ord)
                        join public.products p on p.id = c.id) y) x;
      v_tickets := v_cum[v_n] / 3;
      for v_k in 1 .. 4 loop
        v_pick_at[v_k] := 1 + public.public_demo_dice(v_key || 'pick' || v_k, v_n);
        v_pick_shop[v_k] := 1 + public.public_demo_dice(v_key || 'shop' || v_k, v_ns);
      end loop;
    end if;
    if v_closed then
      v_slot := v_slot + make_interval(secs => c_slot_seconds);
      continue;
    end if;

    -- 1. The morning: deliveries for what is short, and crates moved between shops.
    if v_time = '09:00' then
      perform set_config('huerta.demo_clock', (v_slot - interval '30 minutes')::text, true);
      v_publish := '[]';
      for v_i in 1 .. v_n loop
        v_order := '{}';
        v_total := 0;
        for v_shop in 1 .. v_ns loop
          v_at := (v_shop - 1) * v_n + v_i;
          -- Today's problem cases get no delivery.
          continue when exists (select 1 from generate_series(1, 4) k where v_pick_at[k] = v_i and v_pick_shop[k] = v_shop);
          if v_stock[v_at] < v_demand[v_i] * 1.45 then
            -- Now and then the order falls short, and the product runs out.
            v_need := ceil((v_demand[v_i] * case when public.public_demo_dice(v_key || 'short' || v_at, 100) < 1 then 0.5 else 1.65 end
                            - v_stock[v_at]) / v_crates[v_i]);
            v_need := least(greatest(v_need, 1), 100);
            v_order := v_order || jsonb_build_object(v_shops[v_shop]::text, v_need);
            v_total := v_total + v_need;
            v_stock[v_at] := v_stock[v_at] + v_need::bigint * v_crates[v_i];
          end if;
        end loop;
        continue when v_total = 0;

        select d.cost_per_kg into strict v_cost from public.public_demo_products d where d.product_id = v_ids[v_i];
        v_markup := least(greatest(round((v_prices[v_i] / private.true_cost_per_kg(v_cost) - 1) * 100, 2), -99.99), 999.99);
        v_result := public.create_manual_item(jsonb_build_object(
          'product_name', (select p.name from public.products p where p.id = v_ids[v_i]),
          'category_bracket', (select p.category_bracket from public.products p where p.id = v_ids[v_i]),
          'cost_per_kg', v_cost,
          'total_weight_grams', v_total::bigint * v_crates[v_i],
          'crate_weight_grams', v_crates[v_i],
          'crates_by_shop', v_order,
          'markup_percent', v_markup,
          'final_retail_price_per_kg', v_prices[v_i],
          'is_promo', (select p.is_promo from public.products p where p.id = v_ids[v_i]),
          'supplier_name', 'Hortofrutícola El Cierzo Imaginario S.L.'
        ));
        v_publish := v_publish || jsonb_build_object(
          'invoice_line_id', v_result ->> 'invoice_line_id',
          'markup_percent', v_markup,
          'final_retail_price_per_kg', v_prices[v_i],
          'is_promo', (select p.is_promo from public.products p where p.id = v_ids[v_i])
        );
        v_deliveries := v_deliveries + 1;
        -- publish_invoice_lines takes at most 500 lines.
        if jsonb_array_length(v_publish) >= 500 then
          perform public.publish_invoice_lines(v_publish);
          v_publish := '[]';
        end if;
      end loop;
      if jsonb_array_length(v_publish) > 0 then
        perform public.publish_invoice_lines(v_publish);
      end if;

      -- What the problem cases have over goes to another shop, in whole crates.
      for v_k in 1 .. 4 loop
        v_at := (v_pick_shop[v_k] - 1) * v_n + v_pick_at[v_k];
        v_need := floor((v_stock[v_at] - v_demand[v_pick_at[v_k]] * 0.6) / v_crates[v_pick_at[v_k]]);
        continue when v_need < 1 or v_ns < 2;
        v_other := 1 + (v_pick_shop[v_k] + public.public_demo_dice(v_key || 'to' || v_k, v_ns - 1)) % v_ns;
        continue when exists (select 1 from public.stock_transfers t
                               where t.requested_at = v_slot - interval '30 minutes'
                                 and t.from_shop_id = v_shops[v_pick_shop[v_k]] and t.product_id = v_ids[v_pick_at[v_k]]);
        v_result := public.request_stock_transfer(v_shops[v_pick_shop[v_k]], v_shops[v_other], v_ids[v_pick_at[v_k]],
          least(v_need, 1000), 'Demo · Caja ' || v_shops[v_other]);
        perform public.approve_stock_transfer((v_result -> 'transfer' ->> 'id')::uuid);
        v_stock[v_at] := v_stock[v_at] - least(v_need, 1000)::bigint * v_crates[v_pick_at[v_k]];
        v_at := (v_other - 1) * v_n + v_pick_at[v_k];
        v_stock[v_at] := v_stock[v_at] + least(v_need, 1000)::bigint * v_crates[v_pick_at[v_k]];
      end loop;
    end if;

    -- 2. Customers.
    perform set_config('huerta.demo_clock', v_slot::text, true);
    for v_shop in 1 .. v_ns loop
      v_k := floor(v_tickets / c_slots_per_day)
             + case when public.public_demo_dice(v_key || 'n' || v_shop || v_time::text, 1000)
                         < (v_tickets / c_slots_per_day % 1) * 1000 then 1 else 0 end;
      for v_ticket in 1 .. v_k loop
        v_sale_id := public.public_demo_uuid(format('%s:%s:%s:%s', v_state.id_salt, v_shops[v_shop], extract(epoch from v_slot)::bigint, v_ticket));
        continue when exists (select 1 from public.sales s where s.id = v_sale_id);
        v_items := '[]';
        for v_line in 1 .. 1 + public.public_demo_dice(v_sale_id::text, 5) loop
          -- A product, drawn in proportion to how often it is bought today.
          v_i := least(v_n, 1 + width_bucket(
            (public.public_demo_dice(v_sale_id::text || v_line, 1000000) / 1000000.0 * v_cum[v_n])::numeric, v_cum));
          v_at := (v_shop - 1) * v_n + v_i;
          v_grams := 5 * round(v_baskets[v_i] * (50 + public.public_demo_dice(v_sale_id::text || 'g' || v_line, 111)) / 500.0);
          v_grams := least(greatest(v_grams, 5), v_stock[v_at]);
          continue when v_grams < 5;
          v_price := v_prices[v_i];
          v_items := v_items || jsonb_build_object('product_id', v_ids[v_i], 'grams_sold', v_grams, 'price_per_kg', v_price);
          v_stock[v_at] := v_stock[v_at] - v_grams;
        end loop;
        continue when jsonb_array_length(v_items) = 0;
        perform public.record_sale(
          p_shop_id => v_shops[v_shop],
          p_payment_method => (array['cash', 'cash', 'card', 'card', 'bizum'])[1 + public.public_demo_dice(v_sale_id::text || 'pay', 5)]::public.payment_method,
          p_items => v_items,
          p_sale_id => v_sale_id,
          p_sold_at => v_slot,
          p_device_id => 'public-demo-sim'
        );
        v_sales := v_sales + 1;
      end loop;
    end loop;

    -- 3. Midday and closing. Skipped if this slot was already closed once.
    if v_time in ('13:56', '20:24')
       and not exists (select 1 from public.inventory_ledger l where l.movement_type = 'spoilage' and l.created_at = v_slot)
    then
      -- Sell-outs leave 0 to 95 g; the second case is sold 200 g or more past zero.
      for v_k in 1 .. 4 loop
        continue when (v_time = '13:56') <> (v_k <= 2);
        v_at := (v_pick_shop[v_k] - 1) * v_n + v_pick_at[v_k];
        if v_k = 2 then
          v_grams := greatest(v_stock[v_at], 0) + 200 + 5 * public.public_demo_dice(v_key || 'over', 140);
        else
          v_grams := v_stock[v_at] - 5 * public.public_demo_dice(v_key || 'left' || v_k, 20);
        end if;
        continue when v_grams < 5 or v_grams > 100000;
        perform public.record_sale(
          p_shop_id => v_shops[v_pick_shop[v_k]],
          p_payment_method => 'card',
          p_items => jsonb_build_array(jsonb_build_object('product_id', v_ids[v_pick_at[v_k]], 'grams_sold', v_grams, 'price_per_kg', v_prices[v_pick_at[v_k]])),
          p_sale_id => public.public_demo_uuid(v_key || 'case' || v_k),
          p_sold_at => v_slot,
          p_device_id => 'public-demo-sim'
        );
        v_stock[v_at] := v_stock[v_at] - v_grams;
        v_sales := v_sales + 1;
      end loop;

      -- A till that still has yesterday's price.
      v_i := 1 + public.public_demo_dice(v_key || 'old' || v_time::text, v_n);
      v_shop := 1 + public.public_demo_dice(v_key || 'oldshop' || v_time::text, v_ns);
      v_at := (v_shop - 1) * v_n + v_i;
      for v_k in 0 .. v_n - 1 loop
        v_i := 1 + (v_i + v_k) % v_n;
        v_at := (v_shop - 1) * v_n + v_i;
        exit when v_stock[v_at] >= v_baskets[v_i];
      end loop;
      if v_stock[v_at] >= v_baskets[v_i] then
        v_grams := 5 * (v_baskets[v_i] / 5);
        perform public.record_sale(
          p_shop_id => v_shops[v_shop],
          p_payment_method => 'cash',
          p_items => jsonb_build_array(jsonb_build_object('product_id', v_ids[v_i], 'grams_sold', v_grams, 'price_per_kg', v_prices[v_i] + 0.10)),
          p_sale_id => public.public_demo_uuid(v_key || 'oldprice' || v_time::text),
          p_sold_at => v_slot,
          p_device_id => 'public-demo-sim'
        );
        v_stock[v_at] := v_stock[v_at] - v_grams;
        v_sales := v_sales + 1;
      end if;

      -- Waste: a little of a few things in every shop (always under 500 g), and one bad case.
      for v_shop in 1 .. v_ns loop
        for v_k in 1 .. 3 loop
          v_i := 1 + public.public_demo_dice(v_key || v_time::text || 'w' || v_shop || v_k, v_n);
          v_at := (v_shop - 1) * v_n + v_i;
          v_grams := 50 + 5 * public.public_demo_dice(v_key || v_time::text || 'wg' || v_shop || v_k, 70);
          continue when v_stock[v_at] < v_grams + 100;
          perform public.record_spoilage(public.public_demo_uuid(v_key || v_time::text || 'w' || v_shop || v_k), v_shops[v_shop], v_ids[v_i], v_grams::integer, 'Demo: merma simulada');
          v_stock[v_at] := v_stock[v_at] - v_grams;
        end loop;
      end loop;
      v_shop := 1 + public.public_demo_dice(v_key || v_time::text || 'bad', v_ns);
      v_other := public.public_demo_dice(v_key || v_time::text || 'badp', v_n);
      for v_k in 0 .. v_n - 1 loop
        v_i := 1 + (v_other + v_k) % v_n;
        v_at := (v_shop - 1) * v_n + v_i;
        continue when v_stock[v_at] < 500 or exists (select 1 from generate_series(1, 4) k where v_pick_at[k] = v_i and v_pick_shop[k] = v_shop);
        -- Opening + received + transfers in of the day = what is left plus what went out.
        select v_stock[v_at] - coalesce(sum(l.grams_delta) filter (where l.grams_delta < 0), 0)
          into v_base
          from public.inventory_ledger l
         where l.shop_id = v_shops[v_shop] and l.product_id = v_ids[v_i]
           and l.created_at >= (v_date::timestamp at time zone 'Europe/Madrid');
        v_grams := 5 * ceil(greatest(500, v_base * (6 + public.public_demo_dice(v_key || 'badg' || v_time::text, 5)) / 100.0) / 5);
        continue when v_stock[v_at] < v_grams or v_grams > 100000;
        perform public.record_spoilage(public.public_demo_uuid(v_key || v_time::text || 'bad'), v_shops[v_shop], v_ids[v_i], v_grams::integer, 'Demo: merma simulada');
        v_stock[v_at] := v_stock[v_at] - v_grams;
        exit;
      end loop;
    end if;
    v_slot := v_slot + make_interval(secs => c_slot_seconds);
  end loop;
  perform set_config('huerta.demo_clock', '', true);

  -- The rest is about "now": only once the history is up to date.
  if v_slot > v_now then
    -- 4. A delivery waiting on the unloading screen.
    if not exists (select 1 from public.invoice_lines l where l.status = 'draft') then
      perform public.ingest_parsed_invoice(jsonb_build_object(
        'supplier_name', 'Mayorista La Huerta Inventada S.A.',
        'invoice_number', 'DEMO-SIM-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
        'lines', (
          select jsonb_agg(jsonb_build_object(
                   'raw_product_name', upper(x.name), 'normalized_product_name', x.name,
                   'category_bracket', x.category_bracket, 'crates_bought', 6,
                   'total_weight_grams', 6 * x.default_crate_weight_grams,
                   'cost_per_kg', x.cost_per_kg,
                   'markup_percent', round((x.current_retail_price_per_kg / private.true_cost_per_kg(x.cost_per_kg) - 1) * 100, 2),
                   'final_retail_price_per_kg', x.current_retail_price_per_kg))
            from (select p.name, p.category_bracket, p.default_crate_weight_grams, p.current_retail_price_per_kg, d.cost_per_kg
                    from public.products p
                    join public.public_demo_products d on d.product_id = p.id
                   where p.is_active and p.current_retail_price_per_kg > 0 and p.category_bracket <> 'Frutos Secos'
                   order by random()
                   limit 4) x
        )
      ));
    end if;

    -- 5. Keep 2 transfer requests waiting for the owner.
    for v_k in 1 .. greatest(2 - (select count(*)::integer from public.stock_transfers t where t.status = 'pending'), 0) loop
      continue when v_ns < 2;
      v_i := 1 + floor(random() * v_n)::integer;
      v_shop := 1 + floor(random() * v_ns)::integer;
      v_other := 1 + (v_shop + floor(random() * (v_ns - 1))::integer) % v_ns;
      perform public.request_stock_transfer(v_shops[v_shop], v_shops[v_other], v_ids[v_i], 1 + v_k,
        'Demo · Caja ' || v_shops[v_other]);
    end loop;
  end if;

  update public.public_demo_state
     set simulated_until = v_slot,
         last_tick_at = v_now
   where id;

  return jsonb_build_object('status', 'ok', 'sales', v_sales, 'deliveries', v_deliveries, 'caught_up', v_slot > v_now);
end;
$$;

-- public_demo_apply_images -------------------------------------------------------
-- image_url = /demo/products/<name>.webp for the products whose file exists, and
-- nothing for the others. "Plátano de Canarias" -> platano-de-canarias.
create or replace function public.public_demo_apply_images()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.products p
     set image_url = x.url
    from (select q.id,
                 case when q.slug = any (s.images) then '/demo/products/' || q.slug || '.webp' end as url
            from (select p2.id, trim(both '-' from regexp_replace(translate(lower(p2.name), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', '-', 'g')) as slug
                    from public.products p2
                    join public.public_demo_own o on o.id = p2.id) q
           cross join public.public_demo_state s) x
   where p.id = x.id and p.image_url is distinct from x.url
$$;

-- public_demo_tick -------------------------------------------------------------
-- The app's call when a page is visited, only in demo mode. Safe at any rate:
--   * one at a time (advisory lock; the others return 'busy');
--   * once caught up, at most one batch a minute ('throttled');
--   * the very first one, on an empty database, loads the invented catalogue.
create or replace function public.public_demo_tick(p_max_sales integer default 200, p_images text[] default null)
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
  -- Nobody came for longer than the history the simulator fills in: the days between would
  -- stay without sales, and the day close would call every stock unknown. Start again; this
  -- visit and the next fill in the week, as on the very first one. Compared with the start of
  -- the simulator's first day, not with 7 x 24 hours ago: one visit fills in only part of it.
  if v_state.simulated_until < ((now() at time zone 'Europe/Madrid')::date - 7)::timestamp at time zone 'Europe/Madrid' then
    if not public.public_demo_wipe() then
      return jsonb_build_object('status', 'not_demo');
    end if;
    select * into v_state from public.public_demo_state for update;
  end if;
  if not exists (select 1 from public.products)
     and not exists (select 1 from public.suppliers)
     and not exists (select 1 from public.invoices)
     and not exists (select 1 from public.sales)
     and not exists (select 1 from public.inventory_ledger)
  then
    perform public.public_demo_seed();
  end if;
  if p_images is not null then
    update public.public_demo_state set images = p_images where id;
    perform public.public_demo_apply_images();
  end if;
  if v_state.last_tick_at > now() - interval '60 seconds'
     and v_state.simulated_until >= now() - interval '15 minutes' then
    return jsonb_build_object('status', 'throttled');
  end if;
  return public.public_demo_simulate(p_max_sales);
end;
$$;

-- public_demo_seed -------------------------------------------------------------
-- The demo's catalogue: every product sold by weight, every price and cost invented.
-- Run by the first tick on an empty database, and by the reset.
create or replace function public.public_demo_seed()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $seed$
declare
  v_month integer := extract(month from now() at time zone 'Europe/Madrid');
  v_result jsonb;
  v_line jsonb;
begin
  perform set_config('huerta.demo_own_write', 'on', true);

  insert into public.suppliers (name, tax_id) values
    ('Hortofrutícola El Cierzo Imaginario S.L.', 'B00000011'),
    ('Mayorista La Huerta Inventada S.A.', 'A00000012'),
    ('Secos y Legumbres Ficticios del Jalón S.L.', 'B00000013')
  on conflict do nothing;

  create temp table demo_catalogue (
    name text, category public.product_category, crate_grams integer, price numeric,
    cost numeric, daily_grams integer, basket_grams integer, months integer[]
  ) on commit drop;
  insert into demo_catalogue values
    ('Naranja', 'Fruta', 15000, 1.45, 0.83, 19000, 2000, null),
    ('Naranja de zumo', 'Fruta', 15000, 1.15, 0.63, 12000, 3000, '{10,11,12,1,2,3,4,5}'),
    ('Mandarina', 'Fruta', 10000, 2.25, 1.37, 13000, 1200, '{10,11,12,1,2,3}'),
    ('Manzana Golden', 'Fruta', 13000, 1.95, 1.13, 8000, 1000, null),
    ('Manzana Fuji', 'Fruta', 13000, 2.35, 1.43, 4000, 1000, null),
    ('Manzana Reineta', 'Fruta', 13000, 2.85, 1.73, 1500, 800, '{9,10,11,12,1,2,3}'),
    ('Manzana Granny Smith', 'Fruta', 13000, 2.15, 1.27, 2000, 800, null),
    ('Manzana Royal Gala', 'Fruta', 13000, 2.05, 1.23, 3500, 1000, null),
    ('Pera Conferencia', 'Fruta', 12000, 2.15, 1.33, 5000, 900, null),
    ('Pera Blanquilla', 'Fruta', 10000, 2.45, 1.47, 1200, 700, '{7,8,9,10,11,12}'),
    ('Pera Ercolina', 'Fruta', 10000, 2.65, 1.57, 900, 600, '{7,8,9}'),
    ('Pera Rocha', 'Fruta', 12000, 2.25, 1.37, 500, 700, null),
    ('Plátano de Canarias', 'Fruta', 18000, 2.55, 1.63, 17000, 900, null),
    ('Banana', 'Fruta', 18000, 1.55, 0.97, 5000, 900, null),
    ('Plátano macho', 'Fruta', 18000, 2.35, 1.37, 900, 700, null),
    ('Uva Blanca', 'Fruta', 5000, 3.25, 1.93, 3500, 600, '{8,9,10,11,12,1}'),
    ('Uva Negra', 'Fruta', 5000, 3.35, 2.03, 1500, 600, '{8,9,10,11,12}'),
    ('Kiwi', 'Fruta', 10000, 3.65, 2.17, 4500, 600, null),
    ('Kiwi amarillo', 'Fruta', 6000, 5.45, 3.33, 900, 500, null),
    ('Fresa', 'Fruta', 2000, 4.65, 2.87, 3000, 500, '{1,2,3,4,5,6}'),
    ('Frambuesa', 'Fruta', 2000, 11.45, 7.23, 250, 200, null),
    ('Arándano', 'Fruta', 2000, 9.85, 6.13, 500, 250, null),
    ('Mora', 'Fruta', 2000, 10.25, 6.47, 150, 200, null),
    ('Limón', 'Fruta', 15000, 1.85, 1.07, 3500, 500, null),
    ('Lima', 'Fruta', 5000, 4.25, 2.53, 500, 250, null),
    ('Pomelo', 'Fruta', 12000, 1.75, 1.03, 600, 700, null),
    ('Granada', 'Fruta', 8000, 2.75, 1.63, 900, 700, '{9,10,11,12,1}'),
    ('Caqui', 'Fruta', 8000, 2.45, 1.43, 1800, 800, '{10,11,12}'),
    ('Caqui Persimon', 'Fruta', 6000, 2.25, 1.33, 2200, 900, '{10,11,12,1}'),
    ('Chirimoya', 'Fruta', 6000, 3.85, 2.33, 900, 600, '{10,11,12,1,2}'),
    ('Níspero', 'Fruta', 6000, 3.95, 2.37, 1500, 600, '{4,5,6}'),
    ('Cereza', 'Fruta', 5000, 6.45, 4.13, 3500, 500, '{5,6,7}'),
    ('Picota', 'Fruta', 5000, 7.25, 4.57, 1500, 500, '{6,7}'),
    ('Albaricoque', 'Fruta', 7000, 3.45, 2.07, 2500, 700, '{5,6,7,8}'),
    ('Melocotón', 'Fruta', 10000, 2.85, 1.73, 7000, 1000, '{6,7,8,9}'),
    ('Nectarina', 'Fruta', 10000, 2.95, 1.77, 4000, 900, '{6,7,8,9}'),
    ('Paraguayo', 'Fruta', 8000, 3.15, 1.87, 4000, 800, '{6,7,8,9}'),
    ('Ciruela', 'Fruta', 8000, 2.65, 1.57, 2500, 700, '{6,7,8,9}'),
    ('Higo', 'Fruta', 3000, 5.25, 3.23, 900, 400, '{7,8,9,10}'),
    ('Breva', 'Fruta', 3000, 5.65, 3.47, 500, 400, '{6,7}'),
    ('Melón Piel de Sapo', 'Fruta', 18000, 1.35, 0.73, 16000, 2800, '{6,7,8,9,10}'),
    ('Melón Cantalupo', 'Fruta', 12000, 1.95, 1.13, 1500, 1200, '{6,7,8}'),
    ('Sandía', 'Fruta', 20000, 1.05, 0.57, 20000, 3500, '{6,7,8,9}'),
    ('Membrillo', 'Fruta', 10000, 2.05, 1.17, 500, 900, '{9,10,11,12}'),
    ('Piña', 'Fruta', 12000, 1.95, 1.17, 3000, 1600, null),
    ('Mango', 'Fruta', 6000, 3.45, 2.13, 1800, 600, null),
    ('Aguacate', 'Fruta', 6000, 4.85, 3.07, 4000, 500, null),
    ('Papaya', 'Fruta', 8000, 3.65, 2.23, 700, 900, null),
    ('Maracuyá', 'Fruta', 3000, 7.85, 4.93, 250, 250, null),
    ('Pitahaya', 'Fruta', 3000, 8.45, 5.33, 150, 350, null),
    ('Guayaba', 'Fruta', 5000, 5.95, 3.67, 200, 400, null),
    ('Coco', 'Fruta', 12000, 2.35, 1.37, 400, 800, null),
    ('Tomate Daniela', 'Hortaliza', 6000, 2.15, 1.27, 14000, 1000, null),
    ('Tomate Rama', 'Hortaliza', 6000, 2.45, 1.47, 5000, 800, null),
    ('Tomate Pera', 'Hortaliza', 8000, 1.95, 1.13, 4500, 1000, null),
    ('Tomate Cherry', 'Hortaliza', 3000, 4.35, 2.63, 1200, 350, null),
    ('Tomate Rosa de Barbastro', 'Hortaliza', 5000, 4.15, 2.57, 3000, 800, '{7,8,9,10}'),
    ('Tomate Raf', 'Hortaliza', 5000, 5.85, 3.63, 900, 600, '{12,1,2,3,4}'),
    ('Pimiento Rojo', 'Hortaliza', 5000, 2.75, 1.67, 4000, 600, null),
    ('Pimiento Verde', 'Hortaliza', 5000, 2.45, 1.47, 3500, 500, null),
    ('Pimiento de Padrón', 'Hortaliza', 3000, 6.25, 3.93, 500, 250, '{5,6,7,8,9}'),
    ('Pimiento Choricero', 'Hortaliza', 3000, 7.45, 4.67, 100, 200, null),
    ('Ají amarillo', 'Hortaliza', 3000, 8.95, 5.57, 200, 200, null),
    ('Jalapeño', 'Hortaliza', 3000, 6.85, 4.23, 150, 200, null),
    ('Guindilla', 'Hortaliza', 2000, 7.65, 4.77, 150, 150, null),
    ('Cebolla', 'Hortaliza', 20000, 1.15, 0.57, 10000, 1200, null),
    ('Cebolla morada', 'Hortaliza', 10000, 1.85, 1.07, 2000, 700, null),
    ('Cebolla dulce de Fuentes', 'Hortaliza', 10000, 2.35, 1.43, 2500, 1000, '{7,8,9,10,11,12}'),
    ('Cebolleta', 'Hortaliza', 5000, 2.65, 1.57, 900, 400, null),
    ('Ajo', 'Hortaliza', 5000, 5.75, 3.57, 700, 150, null),
    ('Chalota', 'Hortaliza', 3000, 5.35, 3.27, 150, 200, null),
    ('Patata', 'Hortaliza', 25000, 0.95, 0.47, 24000, 3000, null),
    ('Patata roja', 'Hortaliza', 25000, 1.25, 0.67, 5000, 2500, null),
    ('Patata agria', 'Hortaliza', 25000, 1.35, 0.77, 4000, 2500, null),
    ('Boniato', 'Hortaliza', 10000, 2.05, 1.23, 2500, 900, null),
    ('Yuca', 'Hortaliza', 10000, 2.65, 1.53, 800, 900, null),
    ('Ñame', 'Hortaliza', 10000, 3.45, 2.07, 200, 800, null),
    ('Jengibre', 'Hortaliza', 5000, 4.95, 3.03, 300, 120, null),
    ('Cúrcuma fresca', 'Hortaliza', 3000, 6.95, 4.33, 100, 100, null),
    ('Zanahoria', 'Hortaliza', 10000, 1.05, 0.57, 6000, 800, null),
    ('Remolacha', 'Hortaliza', 8000, 1.85, 1.07, 500, 600, null),
    ('Nabo', 'Hortaliza', 10000, 1.65, 0.97, 600, 500, '{10,11,12,1,2,3}'),
    ('Chirivía', 'Hortaliza', 6000, 3.25, 1.93, 300, 400, '{10,11,12,1,2,3}'),
    ('Rábano', 'Hortaliza', 4000, 2.95, 1.73, 250, 300, null),
    ('Calabacín', 'Hortaliza', 8000, 1.65, 0.93, 5000, 700, null),
    ('Calabaza', 'Hortaliza', 20000, 1.45, 0.83, 4000, 1500, '{9,10,11,12,1,2,3}'),
    ('Berenjena', 'Hortaliza', 6000, 2.05, 1.23, 2500, 700, null),
    ('Pepino', 'Hortaliza', 8000, 1.75, 1.03, 3500, 600, null),
    ('Chayote', 'Hortaliza', 8000, 3.15, 1.87, 150, 500, null),
    ('Champiñón', 'Hortaliza', 3000, 3.85, 2.33, 2500, 350, null),
    ('Seta de ostra', 'Hortaliza', 3000, 6.65, 4.17, 500, 250, null),
    ('Níscalo', 'Hortaliza', 3000, 14.45, 9.23, 250, 300, '{10,11}'),
    ('Alcachofa', 'Verdura', 8000, 3.25, 1.97, 3500, 800, '{11,12,1,2,3,4}'),
    ('Borraja', 'Verdura', 8000, 2.45, 1.47, 2000, 1000, '{10,11,12,1,2,3,4}'),
    ('Cardo', 'Verdura', 10000, 2.25, 1.33, 1800, 1300, '{11,12,1}'),
    ('Acelga', 'Verdura', 8000, 1.75, 1.03, 3000, 800, null),
    ('Espinaca', 'Verdura', 4000, 3.35, 2.03, 1200, 350, null),
    ('Lechuga', 'Verdura', 8000, 2.15, 1.27, 5000, 450, null),
    ('Escarola', 'Verdura', 8000, 2.55, 1.53, 900, 450, '{10,11,12,1,2,3}'),
    ('Endibia', 'Verdura', 5000, 3.95, 2.37, 500, 300, null),
    ('Rúcula', 'Verdura', 2000, 8.25, 5.17, 200, 150, null),
    ('Canónigos', 'Verdura', 2000, 9.45, 5.93, 150, 150, null),
    ('Col', 'Verdura', 12000, 1.25, 0.67, 2500, 1300, null),
    ('Col lombarda', 'Verdura', 12000, 1.45, 0.83, 900, 1100, null),
    ('Coles de Bruselas', 'Verdura', 5000, 3.55, 2.17, 500, 500, '{10,11,12,1,2}'),
    ('Coliflor', 'Verdura', 10000, 2.15, 1.27, 3000, 1100, null),
    ('Brócoli', 'Verdura', 6000, 2.75, 1.67, 2500, 600, null),
    ('Romanesco', 'Verdura', 6000, 3.15, 1.93, 300, 700, '{10,11,12,1,2}'),
    ('Puerro', 'Verdura', 8000, 2.55, 1.53, 2000, 600, null),
    ('Apio', 'Verdura', 8000, 1.95, 1.17, 900, 600, null),
    ('Hinojo', 'Verdura', 6000, 3.45, 2.07, 200, 400, null),
    ('Judía verde', 'Verdura', 5000, 4.45, 2.73, 2500, 500, null),
    ('Judía perona', 'Verdura', 5000, 5.15, 3.17, 1000, 500, '{5,6,7,8,9,10}'),
    ('Haba', 'Verdura', 8000, 3.05, 1.83, 1200, 900, '{3,4,5}'),
    ('Guisante en vaina', 'Verdura', 5000, 5.45, 3.33, 500, 500, '{3,4,5,6}'),
    ('Espárrago verde', 'Verdura', 4000, 6.15, 3.83, 1200, 400, '{3,4,5,6}'),
    ('Perejil', 'Verdura', 2000, 6.05, 3.57, 200, 60, null),
    ('Cilantro', 'Verdura', 2000, 7.15, 4.43, 200, 70, null),
    ('Albahaca', 'Verdura', 2000, 12.45, 7.83, 100, 60, '{5,6,7,8,9}'),
    ('Almendra Marcona', 'Frutos Secos', 5000, 15.45, 10.23, 900, 250, null),
    ('Almendra largueta tostada', 'Frutos Secos', 5000, 12.85, 8.37, 600, 250, null),
    ('Nuez', 'Frutos Secos', 5000, 7.45, 4.73, 2000, 400, null),
    ('Nuez pelada', 'Frutos Secos', 5000, 13.95, 9.17, 500, 200, null),
    ('Avellana tostada', 'Frutos Secos', 5000, 11.65, 7.43, 300, 200, null),
    ('Pistacho tostado', 'Frutos Secos', 5000, 16.25, 10.93, 600, 200, null),
    ('Anacardo', 'Frutos Secos', 5000, 14.35, 9.57, 400, 200, null),
    ('Cacahuete', 'Frutos Secos', 5000, 5.25, 3.17, 600, 300, null),
    ('Pipa de calabaza', 'Frutos Secos', 5000, 10.45, 6.73, 200, 150, null),
    ('Castaña', 'Frutos Secos', 10000, 5.95, 3.77, 2500, 800, '{10,11,12,1}'),
    ('Higo seco', 'Frutos Secos', 5000, 8.65, 5.43, 300, 300, '{10,11,12,1,2}'),
    ('Dátil Medjool', 'Frutos Secos', 5000, 12.25, 7.93, 500, 300, null),
    ('Orejón', 'Frutos Secos', 5000, 11.25, 7.17, 250, 200, null),
    ('Uva pasa', 'Frutos Secos', 5000, 7.85, 4.93, 250, 200, null),
    ('Ciruela pasa', 'Frutos Secos', 5000, 8.15, 5.17, 200, 250, null),
    ('Aceituna Empeltre', 'Otros', 5000, 6.15, 3.87, 900, 300, null),
    ('Aceituna gordal', 'Otros', 5000, 6.85, 4.33, 600, 300, null),
    ('Aceituna aliñada', 'Otros', 5000, 5.45, 3.37, 700, 300, null),
    ('Garbanzo', 'Otros', 10000, 3.75, 2.23, 900, 800, null),
    ('Lenteja pardina', 'Otros', 10000, 3.95, 2.37, 900, 800, null),
    ('Alubia blanca', 'Otros', 10000, 4.65, 2.83, 500, 700, null),
    ('Judía pinta', 'Otros', 10000, 4.35, 2.63, 300, 700, null),
    ('Judía de Embún', 'Otros', 10000, 8.45, 5.37, 300, 500, '{9,10,11,12,1,2,3}');

  insert into public.products (id, name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_promo, is_active)
  select public.public_demo_uuid('huerta-demo:' || c.name), c.name, c.category, c.crate_grams, c.price,
         c.name in ('Mandarina', 'Borraja', 'Aguacate', 'Calabaza', 'Castaña'),
         c.months is null or v_month = any (c.months)
    from demo_catalogue c;
  insert into public.public_demo_products (product_id, cost_per_kg, daily_grams, basket_grams, months)
  select public.public_demo_uuid('huerta-demo:' || c.name), c.cost, c.daily_grams, c.basket_grams, c.months
    from demo_catalogue c;

  -- The usual order (crates, all shops) for 9 products in 10, deliberately a bit off.
  insert into public.purchase_baselines (product_id, weekday, baseline_crates)
  select public.public_demo_uuid('huerta-demo:' || c.name), w.day,
         greatest(1, round(c.daily_grams * 3 * case w.day when 5 then 1.3 when 6 then 1.3 when 1 then 0.85 when 2 then 0.85 else 1.0 end
                           * (70 + public.public_demo_dice(c.name || w.day, 71)) / 100.0 / c.crate_grams))
    from demo_catalogue c
   cross join generate_series(0, 6) as w (day)
   where public.public_demo_dice(c.name, 10) < 9;

  -- A delivery waiting to be unloaded and priced, with one product that is new.
  v_result := public.ingest_parsed_invoice(jsonb_build_object(
    'supplier_name', 'Mayorista La Huerta Inventada S.A.',
    'invoice_number', 'DEMO-ALBARAN-7',
    'lines', (
      select jsonb_agg(jsonb_build_object(
               'raw_product_name', upper(x.name), 'normalized_product_name', x.name,
               'category_bracket', x.category, 'crates_bought', x.crates,
               'total_weight_grams', x.crates * x.crate_grams, 'cost_per_kg', x.cost,
               'markup_percent', round((x.price / private.true_cost_per_kg(x.cost) - 1) * 100, 2),
               'final_retail_price_per_kg', x.price, 'needs_review', x.is_new))
        from (select c.name, c.category, c.crate_grams, c.price, c.cost, 8 as crates, false as is_new
                from demo_catalogue c
               where c.name in ('Lechuga', 'Acelga', 'Calabacín', 'Uva Blanca')
              union all
              select 'Kumquat', 'Fruta', 3000, 6.35, 3.93, 5, true) x
    )
  ));
  select value into v_line from jsonb_array_elements(v_result -> 'lines') where value ->> 'product_name' = 'Uva Blanca';
  perform public.record_unloading_event((v_line ->> 'invoice_line_id')::uuid, 1::smallint, 3, 3);

  insert into public.public_demo_own (id)
  select p.id from public.products p union all select x.id from public.suppliers x
  on conflict do nothing;
  perform public.public_demo_apply_images();
end;
$seed$;

-- public_demo_wipe -------------------------------------------------------------
-- Back to the seed, with no history yet. Keeps the shops (not their closing days), the
-- holiday calendar and the demo marker. false, and nothing touched, when the database
-- holds anything the demo did not create.
create or replace function public.public_demo_wipe()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  -- No sale may slip in between the check and the wipe. The strongest lock at once:
  -- upgrading a weaker one later could deadlock with a sale in progress.
  lock table public.sales in access exclusive mode;
  if not public.public_demo_marker() then
    return false;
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
    public.feature_settings,
    public.feature_setting_changes,
    public.public_demo_writes,
    public.public_demo_own,
    public.public_demo_products
  restart identity;
  alter table public.inventory_ledger enable trigger inventory_ledger_no_truncate;
  update public.shops set closed_weekdays = '{}' where closed_weekdays is distinct from '{}';

  update public.public_demo_state
     set simulated_until = null, last_tick_at = null, last_reset_at = clock_timestamp()
   where id;
  perform public.public_demo_seed();
  return true;
end;
$$;

-- public_demo_reset ------------------------------------------------------------
-- Back to the seed with a full week of history, in one transaction. Run by pg_cron every night, or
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
  lock table public.sales in access exclusive mode; -- as in public_demo_wipe

  if not public.public_demo_marker() then
    -- pg_cron records a return value as success: say it in the log too.
    raise warning 'public demo: reset blocked, this database holds data the demo did not create';
    return 'blocked';
  end if;
  if v_state.app_seen_at is null or v_state.app_seen_at <= coalesce(v_state.last_reset_at, '-infinity') then
    return 'idle';
  end if;
  if not public.public_demo_wipe() then
    return 'blocked';
  end if;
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
revoke all on function public.public_demo_stamp() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_day_factor(date, uuid, public.product_category) from public, anon, authenticated, service_role;
revoke all on function public.public_demo_dice(text, integer) from public, anon, authenticated, service_role;
revoke all on function public.public_demo_uuid(text) from public, anon, authenticated, service_role;
revoke all on function public.public_demo_foreign_data() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_cap_transfers() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_cap_drafts() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_trim_logins() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_marker() from public, anon, authenticated;
revoke all on function public.public_demo_installed() from public, anon, authenticated;
revoke all on function public.public_demo_allow_write(text, smallint, boolean, integer) from public, anon, authenticated;
revoke all on function public.public_demo_apply_images() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_tick(integer, text[]) from public, anon, authenticated;
revoke all on function public.public_demo_simulate(integer) from public, anon, authenticated, service_role;
revoke all on function public.public_demo_seed() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_wipe() from public, anon, authenticated, service_role;
revoke all on function public.public_demo_reset() from public, anon, authenticated, service_role;
grant execute on function public.public_demo_marker() to service_role;
grant execute on function public.public_demo_installed() to service_role;
grant execute on function public.public_demo_allow_write(text, smallint, boolean, integer) to service_role;
grant execute on function public.public_demo_tick(integer, text[]) to service_role;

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

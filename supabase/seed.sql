-- =============================================================================
-- Fruterías — DEMO DATA. NOT REAL. NEVER RUN AGAINST PRODUCTION.
--
-- Fictional suppliers (tax ids B00000001…), a ~23-product Zaragoza catalogue,
-- one PUBLISHED factura (built with the real RPCs: ingest_parsed_invoice ->
-- record_unloading_event across shops -> publish_invoice_lines), a week of tickets in
-- Tienda 1 and 2 and of scale totals in Tienda 3, one DRAFT factura for the unloading screen, one pending stock transfer and
-- purchase baselines. The holiday calendar is production data: it lives in
-- supabase/migrations/20261216000100_calendar.sql, not here.
--
-- Re-runnable: fixed UUIDs + ON CONFLICT DO NOTHING; the invoice flows are
-- skipped when their demo factura already exists; record_sale is idempotent on
-- its fixed sale ids. Every date is relative to now(), so the demo always has
-- recent history.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Shops: Spanish demo names (the migration's rows are "Shop 1" to "Shop 3")
-- -----------------------------------------------------------------------------
update public.shops set name = 'Tienda ' || id where name like 'Shop %';

-- -----------------------------------------------------------------------------
-- "Funciones" as this demo starts: Tienda 1 and 2 sell on the tablet, Tienda 3 on its
-- own scales, every tablet has the simulated scale, and the drawer is counted at closing. Stored as an installation's own
-- defaults (the owner's choices win over them), so that the app and the functions of the
-- database go by the same switches. The tests of an update load this file into a schema that
-- has no switches yet: there the migration decides, as in a shop that was already selling.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.feature_settings') is not null then
    insert into public.feature_settings (key, shop_id, enabled, updated_by, baseline)
    select d.key, s.id, d.every_shop or s.id <= 2, 'demo', true
      from public.shops s, (values ('till', false), ('scale_simulator', true), ('cash_count', true)) as d (key, every_shop)
    on conflict (key, shop_id, baseline) do update set enabled = excluded.enabled, updated_by = excluded.updated_by;
  end if;
end;
$$;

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

-- Pictures: public/demo/products/<name>.webp, named by the rule of scripts/build-public-demo.mjs
-- ("Plátano de Canarias" -> platano-de-canarias). Every product above has its file
-- (tests/sql/migration.test.ts).
update public.products p
   set image_url = '/demo/products/' || trim(both '-' from regexp_replace(translate(lower(p.name), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', '-', 'g')) || '.webp'
 where p.id::text like 'b1000000-%' and p.image_url is null;

-- -----------------------------------------------------------------------------
-- PUBLISHED factura (8 days ago), unloaded across the 3 shops, then published. One of its kiwi
-- crates was never unloaded: it is left over.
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
  ('Kiwi',                'KIWI HAYWARD 27',              null,                 6,  60000,  2.30,  3.99, false, 2, 2, 1),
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
        'total_weight_grams', 30000, 'cost_per_kg', 1.50, 'final_retail_price_per_kg', 2.12, 'needs_review', true),
      -- Last bought at 1,35 from the other supplier: the screen says the cost went up.
      jsonb_build_object('raw_product_name', 'TOMATE DANIELA GG', 'normalized_product_name', 'Tomate Daniela',
        'category_bracket', 'Hortaliza', 'crates_bought', 6,
        'total_weight_grams', 36000, 'cost_per_kg', 1.59, 'final_retail_price_per_kg', 2.39)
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
-- Sales in Tienda 1 and 2: 2 tickets per shop per day over the previous 7 days (fixed sale ids).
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
    for v_shop in 1 .. 2 loop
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
-- What Tienda 1 and 2 had before those tickets, written as a count of the evening before: no shop of the
-- demo sells what it does not have. A schema that cannot hold a count yet (tests of an update) gets none.
-- -----------------------------------------------------------------------------
do $$
declare
  v_evening timestamptz := (((now() at time zone 'Europe/Madrid')::date - 8) + time '21:00') at time zone 'Europe/Madrid';
begin
  if not exists (select 1 from pg_enum where enumtypid = 'public.movement_type'::regtype and enumlabel = 'count') then
    return;
  end if;
  if exists (select 1 from public.inventory_ledger where movement_type = 'count' and note = 'recuento inicial') then
    return;
  end if;
  execute $sql$
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, note, created_at)
    select shop_id, product_id, ceil(-sum(grams_delta) / 1000.0) * 1000 + 3000, 'count', 'recuento inicial', $1
      from public.inventory_ledger
     where movement_type = 'sale' and shop_id <= 2
     group by shop_id, product_id
  $sql$ using v_evening;
end;
$$;

-- -----------------------------------------------------------------------------
-- Tienda 3 charges on its own scales: no tickets, and their total typed at closing on the last eight evenings. On one of
-- them nobody did: the last opening day at least four days back. A holiday has none and misses none. The tests of an update load this file into a schema that cannot take a total yet: then there is none.
-- -----------------------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  v_totals numeric[] := array[566.20, 540.10, 575.00, 498.75, 548.60, 701.15, 655.30, 612.40]; -- eight days ago to yesterday
  v_day date;
  v_forgotten date;
  v_closed_at timestamptz;
  v_id uuid;
begin
  if not exists (select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'apply_scale_sales') then
    return;
  end if;
  if exists (select 1 from public.scale_bookings b where b.shop_id = 3) then
    return;
  end if;
  v_forgotten := (select max(g.day)::date from generate_series(v_today - 8, v_today - 4, interval '1 day') as g (day)
                   where not private.shop_closed_on(3::smallint, g.day::date));
  for v_n in 1 .. 8 loop
    v_day := v_today - 9 + v_n;
    continue when v_day = v_forgotten or private.shop_closed_on(3::smallint, v_day);
    v_closed_at := (v_day + time '21:12') at time zone 'Europe/Madrid';
    v_id := format('f1000000-0000-4000-8000-00000000000%s', v_n)::uuid;
    perform public.submit_till_event(jsonb_build_object(
      'event_id', v_id, 'kind', 'scale_sales', 'shop_id', 3, 'day', v_day, 'occurred_at', v_closed_at, 'actor', 'staff', 'device_id', 'demo-tablet-3',
      'payload', jsonb_build_object('day_from', v_day, 'scales', jsonb_build_array(
        jsonb_build_object('scale_no', 1, 'printed_total', v_totals[v_n], 'was_reset', true)))));
    -- It arrived that evening, not now: else the oldest would be marked as late.
    update public.till_events set received_at = v_closed_at + interval '3 seconds' where event_id = v_id;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Pending transfer: Tienda 1 asks Tienda 3 for 2 crates of Tomate Daniela.
-- -----------------------------------------------------------------------------
insert into public.stock_transfers (id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, requested_at, requested_by)
select 'e1000000-0000-4000-8000-000000000001', 3, 1, p.id, 2, 2 * p.default_crate_weight_grams::bigint,
       now() - interval '20 minutes', 'Caja Tienda 1'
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

-- -----------------------------------------------------------------------------
-- "Precios nuevos" and "Tu pedido", which nobody sees until their switches are finished. Tienda 3 said yesterday at 09:05
-- that its scales had every price; four of them have changed since. And a budget for the next day the shops open, with
-- two lines of the owner's. The tests of an update load this file into a schema that has neither.
-- -----------------------------------------------------------------------------
do $$
declare
  v_yesterday date := (now() at time zone 'Europe/Madrid')::date - 1;
  v_market date := v_yesterday + 2;
begin
  if to_regclass('public.scale_prices_set') is null or to_regclass('public.purchase_orders') is null then
    return;
  end if;
  insert into public.scale_prices_set (event_id, shop_id, product_id, set_at, price_per_kg)
  select 'f2000000-0000-4000-8000-000000000001', 3, p.id, (v_yesterday + time '09:05') at time zone 'Europe/Madrid',
         p.current_retail_price_per_kg + case p.name when 'Naranja' then 0.10 when 'Tomate Daniela' then -0.20 when 'Patata' then 0.05 when 'Uva Blanca' then -0.30 else 0 end
    from public.products p
   where p.is_active and p.sold_by = 'weight' and p.current_retail_price_per_kg > 0
  on conflict do nothing;

  -- Nobody has set the days off yet; there is no market on Sundays.
  while private.shop_closed_on(1::smallint, v_market) or extract(dow from v_market) = 0 loop
    v_market := v_market + 1;
  end loop;
  insert into public.purchase_orders (market_day, budget, budget_set, budget_at) values (v_market, 600, true, now()) on conflict do nothing;
  insert into public.purchase_order_lines (market_day, product_id, crates, calculated_crates, written_at)
  -- With its part for Tienda 3 the app proposes about a third of the usual order here: another figure would open the screen with
  -- a false "Ahora salen ..." (tests/sql/migration.test.ts).
  select v_market, p.id, case p.name when 'Uva Blanca' then 6 else 9 end, round(b.baseline_crates / 3.0), now()
    from public.products p join public.purchase_baselines b on b.product_id = p.id and b.weekday = extract(dow from v_market)
   where p.name in ('Uva Blanca', 'Naranja')
  on conflict do nothing;
end;
$$;

-- The holiday calendar is NOT demo data: it ships in the production migration
-- supabase/migrations/20261216000100_calendar.sql (applied before this seed). Its
-- 'Nochevieja – uvas' rows target 'uva%blanca%', i.e. the demo 'Uva Blanca' above.

commit;

-- =============================================================================
-- Public demo only: the invented shop. Every price, cost, supplier and tax id is made up.
--
-- Run by scripts/build-public-demo.mjs after the migrations, on the throwaway in-process
-- database that ships inside the demo build. Never run it on a real project.
-- The days of trade are not here: src/lib/public-demo/trade.ts invents them for "today".
-- =============================================================================

-- Open every weekday, as trade.ts trades: otherwise two screens ask for the closing days.
update public.shops set name = 'Tienda ' || id, closed_weekdays = '{}';

-- "Funciones" as this demo starts: Tienda 1 and 2 sell on their tablets and Tienda 3 on its own
-- scale, every tablet has the simulated scale, and the drawer is counted at closing.
update public.feature_settings set enabled = true where key = 'till' and baseline and shop_id <> 3;
insert into public.feature_settings (key, shop_id, enabled, updated_by, baseline)
select d.key, s.id, true, 'demo', true from public.shops s, (values ('scale_simulator'), ('cash_count')) as d (key);

-- Names that sound like suppliers and belong to nobody: no company, brand or place turned up for any of
-- the three on the web (28 December 2026), and the control digit of their tax ids is wrong on purpose.
-- Who sells what: SUPPLIER_OF in src/lib/public-demo/trade.ts.
insert into public.suppliers (name, tax_id) values
  ('Frutas Valdecierzo S.L.', 'B00000011'),
  ('Hortalizas Riomolinar S.A.', 'A00000012'),
  ('Secos y Legumbres Peñazafrán S.L.', 'B00000013');

-- What trade.ts knows about a product: invented cost, grams a shop sells on an ordinary day,
-- grams one customer takes, and its season (months; null = all year). In a name only the first word
-- has a capital, and proper names: places, varieties and brands.
create schema demo;
create table demo.products (
  product_id uuid primary key default gen_random_uuid(),
  name text not null unique, category public.product_category not null, crate_grams integer not null, price numeric(10, 2) not null,
  cost numeric(10, 4) not null, daily_grams integer not null, basket_grams integer not null, months integer[],
  iva smallint not null default 4 -- IVA %: 10 for the toasted nuts, set below
);
insert into demo.products (name, category, crate_grams, price, cost, daily_grams, basket_grams, months) values
  ('Naranja', 'Fruta', 10000, 1.45, 0.83, 19000, 2000, null),
  ('Naranja de zumo', 'Fruta', 10000, 1.15, 0.63, 12000, 3000, '{10,11,12,1,2,3,4,5}'),
  ('Mandarina', 'Fruta', 6000, 2.25, 1.37, 13000, 1200, '{10,11,12,1,2,3}'),
  ('Manzana Golden', 'Fruta', 6000, 1.95, 1.13, 8000, 1000, null),
  ('Manzana Fuji', 'Fruta', 6000, 2.35, 1.43, 4000, 1000, null),
  ('Manzana Reineta', 'Fruta', 4000, 2.85, 1.73, 1500, 800, '{9,10,11,12,1,2,3}'),
  ('Manzana Granny Smith', 'Fruta', 4000, 2.15, 1.27, 2000, 800, null),
  ('Manzana Royal Gala', 'Fruta', 6000, 2.05, 1.23, 3500, 1000, null),
  ('Pera Conferencia', 'Fruta', 5000, 2.15, 1.33, 5000, 900, null),
  ('Pera Blanquilla', 'Fruta', 3000, 2.45, 1.47, 1200, 700, '{7,8,9,10,11,12}'),
  ('Pera Ercolina', 'Fruta', 3000, 2.65, 1.57, 900, 600, '{7,8,9}'),
  ('Pera Rocha', 'Fruta', 2000, 2.25, 1.37, 500, 700, null),
  ('Plátano de Canarias', 'Fruta', 10000, 2.55, 1.63, 17000, 900, null),
  ('Banana', 'Fruta', 6000, 1.55, 0.97, 5000, 900, null),
  ('Plátano macho', 'Fruta', 3000, 2.35, 1.37, 900, 700, null),
  ('Uva blanca', 'Fruta', 5000, 3.25, 1.93, 3500, 600, '{8,9,10,11,12,1}'),
  ('Uva negra', 'Fruta', 3000, 3.35, 2.03, 1500, 600, '{8,9,10,11,12}'),
  ('Kiwi', 'Fruta', 3000, 3.65, 2.17, 4500, 600, null),
  ('Kiwi amarillo', 'Fruta', 2000, 5.45, 3.33, 900, 500, null),
  ('Fresa', 'Fruta', 2000, 4.65, 2.87, 3000, 500, '{1,2,3,4,5,6}'),
  ('Frambuesa', 'Fruta', 500, 11.45, 7.23, 250, 200, null),
  ('Arándano', 'Fruta', 1000, 9.85, 6.13, 500, 250, null),
  ('Mora', 'Fruta', 500, 10.25, 6.47, 150, 200, null),
  ('Limón', 'Fruta', 5000, 1.85, 1.07, 3500, 500, null),
  ('Lima', 'Fruta', 2000, 4.25, 2.53, 500, 250, null),
  ('Pomelo', 'Fruta', 2000, 1.75, 1.03, 600, 700, null),
  ('Granada', 'Fruta', 3000, 2.75, 1.63, 900, 700, '{9,10,11,12,1}'),
  ('Caqui', 'Fruta', 4000, 2.45, 1.43, 1800, 800, '{10,11,12}'),
  ('Caqui Persimon', 'Fruta', 4000, 2.25, 1.33, 2200, 900, '{10,11,12,1}'),
  ('Chirimoya', 'Fruta', 3000, 3.85, 2.33, 900, 600, '{10,11,12,1,2}'),
  ('Níspero', 'Fruta', 2000, 3.95, 2.37, 1500, 600, '{4,5,6}'),
  ('Cereza', 'Fruta', 3000, 6.45, 4.13, 3500, 500, '{5,6,7}'),
  ('Picota', 'Fruta', 2000, 7.25, 4.57, 1500, 500, '{6,7}'),
  ('Albaricoque', 'Fruta', 3000, 3.45, 2.07, 2500, 700, '{5,6,7,8}'),
  ('Melocotón', 'Fruta', 5000, 2.85, 1.73, 7000, 1000, '{6,7,8,9}'),
  ('Nectarina', 'Fruta', 5000, 2.95, 1.77, 4000, 900, '{6,7,8,9}'),
  ('Paraguayo', 'Fruta', 4000, 3.15, 1.87, 4000, 800, '{6,7,8,9}'),
  ('Ciruela', 'Fruta', 4000, 2.65, 1.57, 2500, 700, '{6,7,8,9}'),
  ('Higo', 'Fruta', 2000, 5.25, 3.23, 900, 400, '{7,8,9,10}'),
  ('Breva', 'Fruta', 1000, 5.65, 3.47, 500, 400, '{6,7}'),
  ('Melón Piel de Sapo', 'Fruta', 8000, 1.35, 0.73, 16000, 2800, '{6,7,8,9,10}'),
  ('Melón Cantalupo', 'Fruta', 5000, 1.95, 1.13, 1500, 1200, '{6,7,8}'),
  ('Sandía', 'Fruta', 10000, 1.05, 0.57, 20000, 3500, '{6,7,8,9}'),
  ('Membrillo', 'Fruta', 2000, 2.05, 1.17, 500, 900, '{9,10,11,12}'),
  ('Piña', 'Fruta', 6000, 1.95, 1.17, 3000, 1600, null),
  ('Mango', 'Fruta', 4000, 3.45, 2.13, 1800, 600, null),
  ('Aguacate', 'Fruta', 4000, 4.85, 3.07, 4000, 500, null),
  ('Papaya', 'Fruta', 3000, 3.65, 2.23, 700, 900, null),
  ('Maracuyá', 'Fruta', 1000, 7.85, 4.93, 250, 250, null),
  ('Pitahaya', 'Fruta', 1000, 8.45, 5.33, 150, 350, null),
  ('Guayaba', 'Fruta', 1000, 5.95, 3.67, 200, 400, null),
  ('Coco', 'Fruta', 2000, 2.35, 1.37, 400, 800, null),
  ('Tomate Daniela', 'Hortaliza', 6000, 2.15, 1.27, 14000, 1000, null),
  ('Tomate rama', 'Hortaliza', 5000, 2.45, 1.47, 5000, 800, null),
  ('Tomate pera', 'Hortaliza', 5000, 1.95, 1.13, 4500, 1000, null),
  ('Tomate cherry', 'Hortaliza', 2000, 4.35, 2.63, 1200, 350, null),
  ('Tomate Rosa de Barbastro', 'Hortaliza', 5000, 4.15, 2.57, 3000, 800, '{7,8,9,10}'),
  ('Tomate Raf', 'Hortaliza', 3000, 5.85, 3.63, 900, 600, '{12,1,2,3,4}'),
  ('Pimiento rojo', 'Hortaliza', 5000, 2.75, 1.67, 4000, 600, null),
  ('Pimiento verde', 'Hortaliza', 5000, 2.45, 1.47, 3500, 500, null),
  ('Pimiento de Padrón', 'Hortaliza', 1000, 6.25, 3.93, 500, 250, '{5,6,7,8,9}'),
  ('Pimiento choricero', 'Hortaliza', 500, 7.45, 4.67, 100, 200, null),
  ('Ají amarillo', 'Hortaliza', 500, 8.95, 5.57, 200, 200, null),
  ('Jalapeño', 'Hortaliza', 500, 6.85, 4.23, 150, 200, null),
  ('Guindilla', 'Hortaliza', 500, 7.65, 4.77, 150, 150, null),
  ('Cebolla', 'Hortaliza', 5000, 1.15, 0.57, 10000, 1200, null),
  ('Cebolla morada', 'Hortaliza', 5000, 1.85, 1.07, 2000, 700, null),
  ('Cebolla dulce de Fuentes', 'Hortaliza', 5000, 2.35, 1.43, 2500, 1000, '{7,8,9,10,11,12}'),
  ('Cebolleta', 'Hortaliza', 2000, 2.65, 1.57, 900, 400, null),
  ('Ajo', 'Hortaliza', 2000, 5.75, 3.57, 700, 150, null),
  ('Chalota', 'Hortaliza', 500, 5.35, 3.27, 150, 200, null),
  ('Patata', 'Hortaliza', 10000, 0.95, 0.47, 24000, 3000, null),
  ('Patata roja', 'Hortaliza', 10000, 1.25, 0.67, 5000, 2500, null),
  ('Patata Agria', 'Hortaliza', 10000, 1.35, 0.77, 4000, 2500, null),
  ('Boniato', 'Hortaliza', 5000, 2.05, 1.23, 2500, 900, null),
  ('Yuca', 'Hortaliza', 3000, 2.65, 1.53, 800, 900, null),
  ('Ñame', 'Hortaliza', 2000, 3.45, 2.07, 200, 800, null),
  ('Jengibre', 'Hortaliza', 1000, 4.95, 3.03, 300, 120, null),
  ('Cúrcuma fresca', 'Hortaliza', 500, 6.95, 4.33, 100, 100, null),
  ('Zanahoria', 'Hortaliza', 5000, 1.05, 0.57, 6000, 800, null),
  ('Remolacha', 'Hortaliza', 2000, 1.85, 1.07, 500, 600, null),
  ('Nabo', 'Hortaliza', 2000, 1.65, 0.97, 600, 500, '{10,11,12,1,2,3}'),
  ('Chirivía', 'Hortaliza', 1000, 3.25, 1.93, 300, 400, '{10,11,12,1,2,3}'),
  ('Rábano', 'Hortaliza', 1000, 2.95, 1.73, 250, 300, null),
  ('Calabacín', 'Hortaliza', 5000, 1.65, 0.93, 5000, 700, null),
  ('Calabaza', 'Hortaliza', 10000, 1.45, 0.83, 4000, 1500, '{9,10,11,12,1,2,3}'),
  ('Berenjena', 'Hortaliza', 4000, 2.05, 1.23, 2500, 700, null),
  ('Pepino', 'Hortaliza', 5000, 1.75, 1.03, 3500, 600, null),
  ('Chayote', 'Hortaliza', 1000, 3.15, 1.87, 150, 500, null),
  ('Champiñón', 'Hortaliza', 2000, 3.85, 2.33, 2500, 350, null),
  ('Seta de ostra', 'Hortaliza', 1000, 6.65, 4.17, 500, 250, null),
  ('Níscalo', 'Hortaliza', 500, 14.45, 9.23, 250, 300, '{10,11}'),
  ('Alcachofa', 'Verdura', 5000, 3.25, 1.97, 3500, 800, '{11,12,1,2,3,4}'),
  ('Borraja', 'Verdura', 4000, 2.45, 1.47, 2000, 1000, '{10,11,12,1,2,3,4}'),
  ('Cardo', 'Verdura', 5000, 2.25, 1.33, 1800, 1300, '{11,12,1}'),
  ('Acelga', 'Verdura', 4000, 1.75, 1.03, 3000, 800, null),
  ('Espinaca', 'Verdura', 2000, 3.35, 2.03, 1200, 350, null),
  ('Lechuga', 'Verdura', 5000, 2.15, 1.27, 5000, 450, null),
  ('Escarola', 'Verdura', 2000, 2.55, 1.53, 900, 450, '{10,11,12,1,2,3}'),
  ('Endibia', 'Verdura', 1000, 3.95, 2.37, 500, 300, null),
  ('Rúcula', 'Verdura', 500, 8.25, 5.17, 200, 150, null),
  ('Canónigos', 'Verdura', 500, 9.45, 5.93, 150, 150, null),
  ('Col', 'Verdura', 6000, 1.25, 0.67, 2500, 1300, null),
  ('Col lombarda', 'Verdura', 4000, 1.45, 0.83, 900, 1100, null),
  ('Coles de Bruselas', 'Verdura', 2000, 3.55, 2.17, 500, 500, '{10,11,12,1,2}'),
  ('Coliflor', 'Verdura', 6000, 2.15, 1.27, 3000, 1100, null),
  ('Brócoli', 'Verdura', 4000, 2.75, 1.67, 2500, 600, null),
  ('Romanesco', 'Verdura', 2000, 3.15, 1.93, 300, 700, '{10,11,12,1,2}'),
  ('Puerro', 'Verdura', 4000, 2.55, 1.53, 2000, 600, null),
  ('Apio', 'Verdura', 3000, 1.95, 1.17, 900, 600, null),
  ('Hinojo', 'Verdura', 1000, 3.45, 2.07, 200, 400, null),
  ('Judía verde', 'Verdura', 3000, 4.45, 2.73, 2500, 500, null),
  ('Judía Perona', 'Verdura', 3000, 5.15, 3.17, 1000, 500, '{5,6,7,8,9,10}'),
  ('Haba', 'Verdura', 3000, 3.05, 1.83, 1200, 900, '{3,4,5}'),
  ('Guisante en vaina', 'Verdura', 2000, 5.45, 3.33, 500, 500, '{3,4,5,6}'),
  ('Espárrago verde', 'Verdura', 2000, 6.15, 3.83, 1200, 400, '{3,4,5,6}'),
  ('Perejil', 'Verdura', 500, 6.05, 3.57, 200, 60, null),
  ('Cilantro', 'Verdura', 500, 7.15, 4.43, 200, 70, null),
  ('Albahaca', 'Verdura', 500, 12.45, 7.83, 100, 60, '{5,6,7,8,9}'),
  ('Almendra Marcona', 'Frutos Secos', 3000, 15.45, 10.23, 900, 250, null),
  ('Almendra Largueta tostada', 'Frutos Secos', 2000, 12.85, 8.37, 600, 250, null),
  ('Nuez', 'Frutos Secos', 5000, 7.45, 4.73, 2000, 400, null),
  ('Nuez pelada', 'Frutos Secos', 2000, 13.95, 9.17, 500, 200, null),
  ('Avellana tostada', 'Frutos Secos', 1000, 11.65, 7.43, 300, 200, null),
  ('Pistacho tostado', 'Frutos Secos', 2000, 16.25, 10.93, 600, 200, null),
  ('Anacardo', 'Frutos Secos', 1000, 14.35, 9.57, 400, 200, null),
  ('Cacahuete', 'Frutos Secos', 2000, 5.25, 3.17, 600, 300, null),
  ('Pipa de calabaza', 'Frutos Secos', 1000, 10.45, 6.73, 200, 150, null),
  ('Castaña', 'Frutos Secos', 5000, 5.95, 3.77, 2500, 800, '{10,11,12,1}'),
  ('Higo seco', 'Frutos Secos', 1000, 8.65, 5.43, 300, 300, '{10,11,12,1,2}'),
  ('Dátil Medjool', 'Frutos Secos', 1000, 12.25, 7.93, 500, 300, null),
  ('Orejón', 'Frutos Secos', 1000, 11.25, 7.17, 250, 200, null),
  ('Uva pasa', 'Frutos Secos', 1000, 7.85, 4.93, 250, 200, null),
  ('Ciruela pasa', 'Frutos Secos', 1000, 8.15, 5.17, 200, 250, null),
  ('Aceituna Empeltre', 'Otros', 3000, 6.15, 3.87, 900, 300, null),
  ('Aceituna gordal', 'Otros', 2000, 6.85, 4.33, 600, 300, null),
  ('Aceituna aliñada', 'Otros', 2000, 5.45, 3.37, 700, 300, null),
  ('Garbanzo', 'Otros', 5000, 3.75, 2.23, 900, 800, null),
  ('Lenteja pardina', 'Otros', 5000, 3.95, 2.37, 900, 800, null),
  ('Alubia blanca', 'Otros', 2000, 4.65, 2.83, 500, 700, null),
  ('Judía pinta', 'Otros', 2000, 4.35, 2.63, 300, 700, null),
  ('Judía de Embún', 'Otros', 2000, 8.45, 5.37, 300, 500, '{9,10,11,12,1,2,3}');

update demo.products set iva = 10 where name in ('Almendra Largueta tostada', 'Avellana tostada', 'Pistacho tostado');

insert into public.products (id, name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, iva_percent, is_promo)
select d.product_id, d.name, d.category, d.crate_grams, d.price, d.iva, d.name in ('Mandarina', 'Borraja', 'Aguacate', 'Calabaza', 'Castaña')
  from demo.products d;

-- The usual order (crates, all shops) for 9 products in 10: a day's sales less what is usually
-- left, deliberately a bit off.
insert into public.purchase_baselines (product_id, weekday, baseline_crates)
select d.product_id, w.day,
       greatest(1, round((d.daily_grams * 3 * case w.day when 5 then 1.3 when 6 then 1.3 when 1 then 0.85 when 2 then 0.85 else 1.0 end
                          / d.crate_grams - 1.5) * (70 + abs(hashtext(d.name || w.day)) % 71) / 100.0))
  from demo.products d
 cross join generate_series(0, 6) as w (day)
 where abs(hashtext(d.name)) % 10 < 9;

-- One crate of kiwi that no shop has unloaded, from nine days ago (engine.ts dates it): published, and so
-- without a ledger row. "Descarga" lists it under the cajas that are left over.
-- Keep these on one invoice: engine.ts numbers every invoice that has crates left by its day.
select public.publish_invoice_lines(jsonb_build_array(jsonb_build_object(
         'invoice_line_id', l.value ->> 'invoice_line_id',
         'markup_percent', (select round((d.price / private.true_cost_per_kg(d.cost) - 1) * 100, 2) from demo.products d where d.name = 'Kiwi'),
         'final_retail_price_per_kg', (select d.price from demo.products d where d.name = 'Kiwi'), 'is_promo', false)))
  from jsonb_array_elements(public.ingest_parsed_invoice((
    select jsonb_build_object(
             'supplier_name', 'Frutas Valdecierzo S.L.',
             'invoice_number', '0', -- engine.ts gives it the number of its day
             'lines', jsonb_build_array(jsonb_build_object(
               'raw_product_name', upper(d.name), 'normalized_product_name', d.name,
               'category_bracket', d.category, 'crates_bought', 1,
               'total_weight_grams', d.crate_grams, 'cost_per_kg', d.cost,
               'final_retail_price_per_kg', d.price)))
      from demo.products d
     where d.name = 'Kiwi')
  ) -> 'lines') as l;

-- A delivery waiting to be unloaded and priced, with one product that is new. Its kiwi costs 18 % more
-- than the last one (2,56 after 2,17): the price stays, and the margin beside it says what that does.
select public.record_unloading_event((l.value ->> 'invoice_line_id')::uuid, 1::smallint, 3, 3)
  from jsonb_array_elements(public.ingest_parsed_invoice(jsonb_build_object(
    'supplier_name', 'Frutas Valdecierzo S.L.',
    'invoice_number', '1', -- engine.ts gives it the number of the day
    'lines', (
      select jsonb_agg(jsonb_build_object(
               'raw_product_name', upper(x.name), 'normalized_product_name', x.name,
               'category_bracket', x.category, 'crates_bought', x.crates,
               'total_weight_grams', x.crates * x.crate_grams, 'cost_per_kg', x.cost,
               'markup_percent', round((x.price / private.true_cost_per_kg(x.cost) - 1) * 100, 2),
               'final_retail_price_per_kg', x.price, 'needs_review', x.is_new))
        from (select d.name, d.category, d.crate_grams, d.price, case d.name when 'Kiwi' then 2.56 else d.cost end as cost, 8 as crates, false as is_new
                from demo.products d
               where d.name in ('Kiwi', 'Pera Conferencia', 'Manzana Golden', 'Limón')
              union all
              select 'Kumquat', 'Fruta', 3000, 6.35, 3.93, 5, true) x
    )
  )) -> 'lines') as l
 where l.value ->> 'product_name' = 'Kiwi';

-- What a visitor did is applied again, at its own time, on a shop that has gone on since (clock.sql).
-- An approval must then find what there was at that time: the stock of that moment ...
create or replace function private.shop_product_grams(p_shop_id smallint, p_product_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.grams_delta), 0)::bigint
    from public.inventory_ledger l
   where l.shop_id = p_shop_id and l.product_id = p_product_id and l.created_at <= now()
$$;
create or replace function private.shop_product_units(p_shop_id smallint, p_product_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.units_delta), 0)::bigint
    from public.inventory_ledger l
   where l.shop_id = p_shop_id and l.product_id = p_product_id and l.created_at <= now()
$$;

-- ... and the request still waiting. What nobody answers is turned down the next morning
-- (src/lib/public-demo/trade.ts), but this visitor had approved it before.
alter function public.approve_stock_transfer(uuid) set schema private;
create function public.approve_stock_transfer(transfer_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  with answered_later as (
    delete from public.stock_transfers t
     where t.id = approve_stock_transfer.transfer_id and t.status = 'rejected' and t.resolved_at > now()
    returning t.*
  )
  insert into public.stock_transfers (id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, requested_at, requested_by)
  select a.id, a.from_shop_id, a.to_shop_id, a.product_id, a.crates_requested, a.grams_amount, a.requested_at, a.requested_by
    from answered_later a;
  return private.approve_stock_transfer(approve_stock_transfer.transfer_id);
end;
$$;
revoke all on function public.approve_stock_transfer(uuid) from public, anon, authenticated;
grant execute on function public.approve_stock_transfer(uuid) to service_role;

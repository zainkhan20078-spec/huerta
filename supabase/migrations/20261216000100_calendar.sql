-- =============================================================================
-- Fruterías — PRODUCTION holiday / fiesta calendar, 2026-12 .. 2027-12
-- (spec §S5.3 d: fiesta_multiplier and "Hoy cerrado"; forecast_inputs.open_days_7d).
--
-- This is real data and runs in production with every other migration
-- (`supabase db push`). It contains no product ids: product-specific events use
-- affected_product_patterns (case-insensitive LIKE on products.name), resolved at
-- read time by public.v_calendar_events, so they also work for products that the
-- first facturas have not created yet.
--
-- Re-runnable: ON CONFLICT (event_date, event_name) DO NOTHING.
--
-- EXTEND IT EVERY YEAR with a NEW migration file (e.g.
-- 20271201000000_calendar_2028.sql): an already applied migration is never re-run.
-- Before writing it, verify the Aragón calendar (BOA, published in autumn) and
-- Zaragoza's two local holidays (city council: San Valero, Cincomarzada). Holidays
-- falling on a Sunday may be moved to the Monday by the BOA (2027-08-15 is a
-- Sunday): if so, add the Monday as another shops_closed row.
-- =============================================================================

insert into public.calendar_events
  (event_date, event_name, demand_multiplier, affected_categories, affected_product_patterns, shops_closed)
values
  -- 2026
  ('2026-12-06', 'Día de la Constitución',          1.00, '{}',      '{}',              true),
  ('2026-12-08', 'Inmaculada Concepción',           1.00, '{}',      '{}',              true),
  ('2026-12-24', 'Nochebuena',                      1.40, '{}',      '{}',              false),
  ('2026-12-25', 'Navidad',                         1.00, '{}',      '{}',              true),
  ('2026-12-31', 'Nochevieja',                      1.30, '{Fruta}', '{}',              false),
  ('2026-12-31', 'Nochevieja – uvas',               3.50, '{}',      '{uva%blanca%}',   false),
  -- 2027 (Easter Sunday = 2027-03-28)
  ('2027-01-01', 'Año Nuevo',                       1.00, '{}',      '{}',              true),
  ('2027-01-05', 'Víspera de Reyes',                1.30, '{}',      '{}',              false),
  ('2027-01-06', 'Reyes',                           1.00, '{}',      '{}',              true),
  ('2027-01-29', 'San Valero (Zaragoza)',           1.00, '{}',      '{}',              true),
  ('2027-03-05', 'Cincomarzada (Zaragoza)',         1.00, '{}',      '{}',              true),
  ('2027-03-25', 'Jueves Santo',                    1.00, '{}',      '{}',              true),
  ('2027-03-26', 'Viernes Santo',                   1.00, '{}',      '{}',              true),
  ('2027-04-23', 'San Jorge (Aragón)',              1.00, '{}',      '{}',              true),
  ('2027-05-01', 'Fiesta del Trabajo',              1.00, '{}',      '{}',              true),
  ('2027-08-15', 'Asunción de la Virgen',           1.00, '{}',      '{}',              true),
  ('2027-10-12', 'Día del Pilar (Fiesta Nacional)', 1.00, '{}',      '{}',              true),
  ('2027-11-01', 'Todos los Santos',                1.00, '{}',      '{}',              true),
  ('2027-12-06', 'Día de la Constitución',          1.00, '{}',      '{}',              true),
  ('2027-12-08', 'Inmaculada Concepción',           1.00, '{}',      '{}',              true),
  ('2027-12-24', 'Nochebuena',                      1.40, '{}',      '{}',              false),
  ('2027-12-25', 'Navidad',                         1.00, '{}',      '{}',              true),
  ('2027-12-31', 'Nochevieja',                      1.30, '{Fruta}', '{}',              false),
  ('2027-12-31', 'Nochevieja – uvas',               3.50, '{}',      '{uva%blanca%}',   false)
on conflict (event_date, event_name) do nothing;

-- Fiestas del Pilar week (2027-10-09 .. 2027-10-17): busier streets, more of everything sold.
insert into public.calendar_events (event_date, event_name, demand_multiplier)
select d::date, 'Fiestas del Pilar', 1.20
  from generate_series(date '2027-10-09', date '2027-10-17', interval '1 day') as d
on conflict (event_date, event_name) do nothing;

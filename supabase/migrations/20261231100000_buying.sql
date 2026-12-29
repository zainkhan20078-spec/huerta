-- =============================================================================
-- Buying: the order the owner writes for a market day with its budget, the usual order set by hand, and the facts every
-- figure of "Compra" and of the 04:30 message rests on. The arithmetic stays in TypeScript (src/lib/forecast): this only
-- says what is known. Every window of days counts from the day bought for, so the evening before, 04:30 and the market
-- read the same. Re-runnable.
-- =============================================================================
create table if not exists public.purchase_orders (
  market_day date primary key,
  budget numeric(10, 2),
  budget_set boolean not null default false,
  budget_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint purchase_orders_budget_check check (budget is null or (budget > 0 and budget_set))
);
comment on table public.purchase_orders is
  'The owner''s order of a market day. budget_set: he has said something of the budget; with budget null he wants none. Without it '
  'nobody has said anything. budget_at: when he said it.';
create table if not exists public.purchase_order_lines (
  market_day date not null references public.purchase_orders (market_day) on delete cascade,
  product_id uuid not null references public.products (id),
  crates integer,
  calculated_crates integer,
  written_at timestamptz not null,
  primary key (market_day, product_id),
  constraint purchase_order_lines_crates_check check (coalesce(crates between 0 and 10000, true) and coalesce(calculated_crates between 0 and 10000, true))
);
comment on table public.purchase_order_lines is
  'What the owner wrote for that day: only he changes it. crates null: he took the line out at written_at, and the row stays so that an '
  'older figure that arrives later cannot bring it back. calculated_crates: what the app showed when he wrote it.';
create index if not exists purchase_order_lines_product_id_idx on public.purchase_order_lines (product_id);
do $$
declare
  v_table text;
begin
  foreach v_table in array array['purchase_orders', 'purchase_order_lines'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to service_role', v_table);
  end loop;
end;
$$;

-- The order of a day, without the lines he took out. last_budget: what he last said before that day, to be offered and not
-- applied; null = nothing said yet, or none on purpose.
create or replace function private.purchase_order(p_market_day date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'market_day', p_market_day,
    'budget', o.budget,
    'budget_set', coalesce(o.budget_set, false),
    'last_budget', l.budget,
    'last_budget_day', case when l.budget is not null then l.market_day end,
    'updated_at', o.updated_at,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('product_id', l.product_id, 'crates', l.crates, 'calculated', l.calculated_crates, 'written_at', l.written_at)
                                        order by l.product_id), '[]'::jsonb)
                from public.purchase_order_lines l where l.market_day = p_market_day and l.crates is not null))
    from (select 1) one
    left join public.purchase_orders o on o.market_day = p_market_day
    left join lateral (
      select b.budget, b.market_day from public.purchase_orders b where b.market_day < p_market_day and b.budget_set order by b.market_day desc limit 1) l on true
$$;

-- A moment as an app writes it. Not "now", "infinity" or a day in words, which Postgres would take.
create or replace function private.jsonb_instant(p_value jsonb, p_label text, p_required boolean default true)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_text constant text := private.jsonb_text(p_value, p_label, 40, p_required);
begin
  if v_text is null then
    return null;
  end if;
  if v_text !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
    perform private.invalid_payload(format('%s no es una fecha con hora', p_label));
  end if;
  return v_text::timestamptz;
exception when datetime_field_overflow or invalid_datetime_format then
  perform private.invalid_payload(format('%s no es una fecha con hora', p_label));
end;
$$;

create or replace function public.save_purchase_order(p_market_day date, p_changes jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today constant date := private.madrid_day(now());
  v_line jsonb;
  v_label text;
  v_product uuid;
  v_crates integer;
  v_calculated integer;
  v_at timestamptz;
  v_budget numeric;
  v_changed boolean := false;
begin
  perform private.jsonb_require_object(p_changes, 'p_changes');
  if p_market_day is null then
    perform private.invalid_payload('p_market_day es obligatorio');
  end if;
  -- Yesterday's too: a phone may find a network only after the market.
  if p_market_day not between v_today - 1 and v_today + 14 then
    raise exception 'ENTRY_DAY_NOT_ALLOWED' using detail = format('Pedido del %s, guardado el %s', p_market_day, v_today), errcode = 'P0001';
  end if;
  if p_changes ? 'lines' then
    perform private.jsonb_array_len(p_changes -> 'lines', 'lines', 0, 1000);
  end if;
  if p_changes ? 'budget' or p_changes -> 'lines' <> '[]'::jsonb then
    insert into public.purchase_orders (market_day) values (p_market_day) on conflict do nothing;
    -- Two devices one after the other: whoever writes compares with what the other left.
    perform 1 from public.purchase_orders o where o.market_day = p_market_day for update;
  end if;
  if p_changes ? 'budget' then
    v_budget := private.jsonb_num(p_changes -> 'budget', 'budget', 0.01, 99999999.99, 2, false);
    v_at := least(coalesce(private.jsonb_instant(p_changes -> 'budget_at', 'budget_at', false), now()), now());
    update public.purchase_orders o set budget = v_budget, budget_set = true, budget_at = v_at
     where o.market_day = p_market_day and (o.budget_at is null or o.budget_at <= v_at);
    v_changed := found;
  end if;
  if p_changes ? 'lines' then
    for v_line, v_label in
      select e.value, format('lines[%s]', e.ordinality - 1) from jsonb_array_elements(p_changes -> 'lines') with ordinality as e (value, ordinality)
    loop
      perform private.jsonb_require_object(v_line, v_label);
      v_product := private.jsonb_uuid(v_line -> 'product_id', v_label || '.product_id');
      if not exists (select 1 from public.products p where p.id = v_product) then
        raise exception 'UNKNOWN_PRODUCT' using detail = v_label, errcode = 'P0001';
      end if;
      -- Left out by mistake, it must not take the line out.
      if not (v_line ? 'crates') then
        perform private.invalid_payload(format('%s.crates: un número, o null para quitar la línea', v_label));
      end if;
      v_crates := private.jsonb_int(v_line -> 'crates', v_label || '.crates', 0, 10000, false)::integer;
      v_calculated := private.jsonb_int(v_line -> 'calculated', v_label || '.calculated', 0, 10000, false)::integer;
      v_at := least(private.jsonb_instant(v_line -> 'written_at', v_label || '.written_at'), now());
      insert into public.purchase_order_lines as l (market_day, product_id, crates, calculated_crates, written_at)
      values (p_market_day, v_product, v_crates, v_calculated, v_at)
      on conflict (market_day, product_id) do update
         set crates = excluded.crates, calculated_crates = excluded.calculated_crates, written_at = excluded.written_at
       where l.written_at <= excluded.written_at;
      v_changed := v_changed or found;
    end loop;
  end if;
  if v_changed then
    update public.purchase_orders set updated_at = now() where market_day = p_market_day;
  end if;
  return private.purchase_order(p_market_day);
end;
$$;
comment on function public.save_purchase_order(date, jsonb) is
  'The owner''s order of a market day (yesterday to 14 days ahead). p_changes: {budget?: number | null (none), budget_at?, lines?: '
  '[{product_id, crates | null (take it out), calculated?, written_at}]}. What was written last stands, whatever arrives last. Returns the '
  'whole order: {market_day, budget, budget_set, last_budget, last_budget_day, updated_at, lines}. Errors: INVALID_PAYLOAD, UNKNOWN_PRODUCT, ENTRY_DAY_NOT_ALLOWED.';

create or replace function public.set_usual_order(p_product_id uuid, p_weekday smallint, p_crates integer)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_product_id is null or p_weekday is null or p_weekday not between 0 and 6 or p_crates not between 0 and 10000 then
    perform private.invalid_payload('Producto, día de la semana (0 a 6) y cajas (0 a 10000)');
  end if;
  if not exists (select 1 from public.products p where p.id = p_product_id) then
    raise exception 'UNKNOWN_PRODUCT' using errcode = 'P0001';
  end if;
  if p_crates is null then
    delete from public.purchase_baselines b where b.product_id = p_product_id and b.weekday = p_weekday;
  else
    insert into public.purchase_baselines (product_id, weekday, baseline_crates) values (p_product_id, p_weekday, p_crates)
    on conflict (product_id, weekday) do update set baseline_crates = excluded.baseline_crates;
  end if;
end;
$$;
comment on function public.set_usual_order(uuid, smallint, integer) is
  'The usual order of a product on a weekday (0 = Sunday), by hand; null: back to the average of the last 4 weeks. For the owner. '
  'Errors: INVALID_PAYLOAD, UNKNOWN_PRODUCT.';

-- Crates left in a shop without a price: on the shelf and in no stock. What a later count holds is in the stock already, and
-- publishing it changes nothing there. A restart counted only what was written down: crates from before it still come.
create or replace function private.unpriced_crates()
returns table (shop_id smallint, product_id uuid, left_at timestamptz, crates integer, quantity bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select e.shop_id, l.product_id, e.created_at, e.confirmed_crates, e.confirmed_crates * coalesce(l.weight_per_crate_grams, l.units_per_case)::bigint
    from public.unloading_events e
    join public.invoice_lines l on l.id = e.invoice_line_id
   where e.posted_to_ledger_at is null
     and not exists (select 1 from public.stock_counts c
                      where c.shop_id = e.shop_id and c.product_id = l.product_id and c.voided_at is null and c.counted_at >= e.created_at
                        and not exists (select 1 from public.shop_stock_restarts r where r.shop_id = c.shop_id and r.restarted_at >= c.counted_at))
$$;

-- As in 20261230800000, but by when it happened: waste of 21:00 that arrives the next morning is of the evening. The rule is
-- that of day_close (20261230900000): a delivery counts when its price was published, and what a closing count wrote is of its
-- closing's day. A scale's rows are sales of their day. days[].count_grams: what counts and restarts changed; it is in
-- net_grams, and it is nothing that was received.
create or replace function public.stock_history(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 61 then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to, 62 días como máximo)');
  end if;

  v_start := p_from::timestamp at time zone 'Europe/Madrid';
  v_end := (p_to + 1)::timestamp at time zone 'Europe/Madrid';

  return (
    with late as (
      -- Tickets received since p_from, whenever they were made. "offset 0" keeps ticket -> lines -> ledger row as index
      -- lookups, whatever the statistics say.
      select l.shop_id, l.product_id, l.movement_type, l.grams_delta, s.created_at as happened_at
        from public.sales s
        cross join lateral (select x.id from public.sale_items x where x.sale_id = s.id offset 0) si
        cross join lateral (
          select x.shop_id, x.product_id, x.movement_type, x.grams_delta, x.created_at
            from public.inventory_ledger x
           where x.movement_type = 'sale' and x.reference_id = si.id and x.units_delta is null
          offset 0) l
       where s.created_at < v_end and s.received_at >= v_start and l.created_at >= v_start
    ),
    -- Everything else posted since p_from, by when it happened.
    others as (
      select l.shop_id, l.product_id, l.movement_type, l.grams_delta, d.at as happened_at
        from public.inventory_ledger l
        left join public.inventory_ledger c on l.movement_type = 'count' and c.id = l.corrects_id
        left join public.stock_counts k on l.movement_type = 'count' and k.id = l.reference_id
       cross join lateral (
         select case when l.movement_type = 'unloading' or c.movement_type = 'unloading' then l.created_at
                     else least(coalesce(l.happened_at, l.created_at), (k.closing_day + 1)::timestamp at time zone 'Europe/Madrid' - interval '1 microsecond') end as at) d
       where l.created_at >= v_start and d.at < v_end and l.units_delta is null
         and (l.movement_type <> 'sale' or (select 1 from public.sale_items si where si.id = l.reference_id limit 1) is null)
    ),
    moved as materialized (select * from late union all select * from others)
    select jsonb_build_object(
      -- Stock right now.
      'current', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select l.shop_id, l.product_id, sum(l.grams_delta)::bigint as grams
                  from public.inventory_ledger l where l.units_delta is null group by l.shop_id, l.product_id) g
      ),
      -- Stock at the start of p_from: what was posted before it, and what happened before it and arrived later.
      'opening', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select m.shop_id, m.product_id, sum(m.grams_delta)::bigint as grams
                  from (select l.shop_id, l.product_id, l.grams_delta from public.inventory_ledger l where l.created_at < v_start and l.units_delta is null
                        union all
                        select v.shop_id, v.product_id, v.grams_delta from moved v where v.happened_at < v_start) m
                 group by m.shop_id, m.product_id) g
      ),
      -- Days with movement in [p_from, p_to].
      'days', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select m.shop_id,
                       m.product_id,
                       (m.happened_at at time zone 'Europe/Madrid')::date as day,
                       sum(m.grams_delta)::bigint as net_grams,
                       coalesce(-sum(m.grams_delta) filter (where m.movement_type = 'sale'), 0)::bigint as sold_grams,
                       coalesce(sum(m.grams_delta) filter (where m.movement_type = 'count'), 0)::bigint as count_grams
                  from moved m
                 where m.happened_at >= v_start
                 group by m.shop_id, m.product_id, 3) g
      ),
      -- Crates unloaded and still not in stock, nor in what was counted since.
      'unpublished', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select u.shop_id, u.product_id, sum(u.crates)::integer as crates
                  from private.unpriced_crates() u
                  join public.products p on p.id = u.product_id and p.sold_by = 'weight'
                 group by u.shop_id, u.product_id) g
      )
    )
  );
end;
$$;

-- The counts an order for p_day may rest on: of days before it, not taken back, later than the shop's last restart (which
-- counted everything as nothing), and not more than 7 days on their way (DECISIONS 35).
create or replace function private.counts_for(p_day date)
returns table (shop_id smallint, product_id uuid, count_id uuid, day date, counted_at timestamptz, seq bigint, quantity bigint, closing_day date, quarters smallint)
language sql
stable
security definer
set search_path = ''
as $$
  select c.shop_id, c.product_id, c.id, coalesce(c.closing_day, private.madrid_day(c.counted_at)), c.counted_at, c.seq, coalesce(c.grams, c.units), c.closing_day, c.quarters
    from public.stock_counts c
    left join (select x.shop_id, max(x.restarted_at) as at from public.shop_stock_restarts x group by x.shop_id) r on r.shop_id = c.shop_id
   where c.voided_at is null
     and c.counted_at >= ((p_day - 90)::timestamp at time zone 'Europe/Madrid')
     and coalesce(c.closing_day, private.madrid_day(c.counted_at)) < p_day
     and (r.at is null or c.counted_at > r.at)
     and not exists (select 1 from public.till_events e where e.event_id = c.event_id and e.late)
$$;

-- What left the shelf between two closing counts: the latest one, and the oldest one 7 to 28 opening days before it, because
-- the longest stretch has the smallest error. Counts at other hours are none of the two: a day would be there in part.
--   received   crates left there in between, published or not
--   used       first + received + transfers - waste - last. Zero or less with goods received: the deliveries are wrong
create or replace function private.count_estimates(p_day date)
returns table (
  shop_id smallint, product_id uuid, first_count_id uuid, first_at timestamptz, first_quantity bigint, last_count_id uuid, last_at timestamptz,
  last_quantity bigint, days integer, received bigint, transfers bigint, waste bigint, used bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with c as materialized (select * from private.counts_for(p_day) k where k.closing_day is not null),
  cal as materialized (
    -- Opening days numbered, so that the days between two counts are one subtraction.
    select s.shop_id, g.day::date as day,
           (sum(case when private.shop_closed_on(s.shop_id, g.day::date) then 0 else 1 end) over (partition by s.shop_id order by g.day))::integer as n
      from (select distinct c.shop_id from c) s
     cross join generate_series((p_day - 92)::timestamp, (p_day - 1)::timestamp, interval '1 day') as g (day)
  ),
  last as (select distinct on (c.shop_id, c.product_id) c.* from c order by c.shop_id, c.product_id, c.counted_at desc, c.seq desc),
  pairs as materialized (
    select distinct on (b.shop_id, b.product_id)
           b.shop_id, b.product_id, a.count_id as a_id, a.counted_at as a_at, a.quantity as a_quantity, b.count_id as b_id, b.counted_at as b_at,
           b.quantity as b_quantity, kb.n - ka.n as days
      from last b
      join c a on a.shop_id = b.shop_id and a.product_id = b.product_id and a.counted_at < b.counted_at
      join cal ka on ka.shop_id = a.shop_id and ka.day = a.day
      join cal kb on kb.shop_id = b.shop_id and kb.day = b.day
     where kb.n - ka.n between 7 and 28
     -- Several counts of that day: the last answer stands, as everywhere.
     order by b.shop_id, b.product_id, a.day, a.counted_at desc, a.seq desc
  ),
  -- Each read once, whatever the statistics say: the planner takes the pairs for one row and went through the ledger, and
  -- through a year of invoices, once for each of them (11 s for 120 products). Nothing is posted before it happens, so the
  -- day it was posted, which has an index, says where to begin.
  goods as materialized (
    select l.shop_id, l.product_id, l.movement_type, coalesce(l.grams_delta, l.units_delta) as quantity, coalesce(l.happened_at, l.created_at) as at
      from public.inventory_ledger l
     where l.created_at >= (select min(x.a_at) from pairs x) and l.movement_type in ('unloading', 'transfer_in', 'transfer_out', 'spoilage')
  ),
  unpriced as materialized (
    select e.shop_id, il.product_id, e.created_at as at, e.confirmed_crates * coalesce(il.weight_per_crate_grams, il.units_per_case) as quantity
      from public.unloading_events e join public.invoice_lines il on il.id = e.invoice_line_id
     where e.posted_to_ledger_at is null
  ),
  moved as materialized (
    select p.shop_id, p.product_id,
           coalesce(sum(g.quantity) filter (where g.movement_type = 'unloading'), 0)::bigint as received,
           coalesce(sum(g.quantity) filter (where g.movement_type in ('transfer_in', 'transfer_out')), 0)::bigint as transfers,
           coalesce(-sum(g.quantity) filter (where g.movement_type = 'spoilage'), 0)::bigint as waste
      from pairs p join goods g on g.shop_id = p.shop_id and g.product_id = p.product_id and g.at > p.a_at and g.at <= p.b_at
     group by p.shop_id, p.product_id
  ),
  waiting as materialized (
    select p.shop_id, p.product_id, sum(u.quantity)::bigint as quantity
      from pairs p join unpriced u on u.shop_id = p.shop_id and u.product_id = p.product_id and u.at > p.a_at and u.at <= p.b_at
     group by p.shop_id, p.product_id
  )
  select p.shop_id, p.product_id, p.a_id, p.a_at, p.a_quantity, p.b_id, p.b_at, p.b_quantity, p.days,
         x.received, x.transfers, x.waste, p.a_quantity + x.received + x.transfers - x.waste - p.b_quantity
    from pairs p
    left join moved m on m.shop_id = p.shop_id and m.product_id = p.product_id
    left join waiting w on w.shop_id = p.shop_id and w.product_id = p.product_id
   cross join lateral (select coalesce(m.received, 0) + coalesce(w.quantity, 0) as received, coalesce(m.transfers, 0) as transfers, coalesce(m.waste, 0) as waste) x
$$;

-- Everything an order for one market day rests on besides stock_history(), in one snapshot. For the owner: it has costs.
create or replace function public.buying_inputs(p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today constant date := private.madrid_day(now());
  -- Whether a stock is known is asked once for the whole night: once the shops are shut (21:30) as at midnight, when the day
  -- counts like any other, and never later than the market day's 06:00, from which on a scale sells without a record.
  v_at constant timestamptz := least(
    case when p_day > v_today and now() >= private.day_over_at(v_today) then (v_today + 1)::timestamp at time zone 'Europe/Madrid' else now() end,
    private.start_of_business(p_day) - interval '1 microsecond');
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;
  return (
    with last as materialized (
      select distinct on (c.shop_id, c.product_id) c.* from private.counts_for(p_day) c order by c.shop_id, c.product_id, c.counted_at desc, c.seq desc
    ),
    waiting as materialized (
      select u.shop_id, u.product_id, sum(u.crates)::integer as crates, sum(u.quantity)::bigint as quantity, max(u.left_at) as last_left_at
        from private.unpriced_crates() u group by u.shop_id, u.product_id
    ),
    cal as materialized (
      -- For each day of a last count, the opening days from it to the eve of the market.
      select d.shop_id, d.day, private.opening_days_since(d.shop_id, d.day, p_day - 1) as ago from (select distinct l.shop_id, l.day from last l) d
    )
    select jsonb_build_object(
      'day', p_day,
      'order', private.purchase_order(p_day),
      'opens', (select coalesce(jsonb_object_agg(s.id, not private.shop_closed_on(s.id, p_day)), '{}'::jsonb) from public.shops s where s.is_active),
      -- Days on which every sale of the shop has its product: 15 up to the eve of the market and none after today; not one the
      -- till was off for part of, and none before the last restart. Today's is among them while it still sells.
      'detail_days', (
        select coalesce(jsonb_agg(jsonb_build_object('shop_id', d.shop_id, 'day', d.day) order by d.shop_id, d.day), '[]'::jsonb)
          from private.shop_days(p_day - 15, least(p_day - 1, v_today)) d
         where d.state = 'detail' and not d.part_day
           and d.day >= coalesce((select max(r.day) from public.shop_stock_restarts r where r.shop_id = d.shop_id), '-infinity')),
      'counts', (select coalesce(jsonb_agg(to_jsonb(e) order by e.shop_id, e.product_id), '[]'::jsonb) from private.count_estimates(p_day) e),
      -- What each shop has of what it ever received. quantity is what the ledger says now; it is the stock only where basis is
      -- 'current'. counted...: the last count of a day before p_day.
      'shops', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'shop_id', b.shop_id, 'product_id', b.product_id,
                 -- Resting on a count that must not be used here: nobody knows, also where the sales since are written down.
                 'basis', case when (b.basis = 'count' and k.count_id is null)
                                 or exists (select 1 from public.stock_counts x join public.till_events e on e.event_id = x.event_id where x.id = b.count_id and e.late)
                               then 'none' else b.basis end,
                 'quantity', coalesce(b.grams, b.units),
                 'counted_at', k.counted_at, 'counted', k.quantity, 'counted_quarters', k.quarters, 'closing_day', k.closing_day, 'counted_day', k.day,
                 'counted_days_ago', q.ago,
                 'arrived_since', coalesce(greatest(l.last_in_at, w.last_left_at) > k.counted_at, false),
                 'received_lately', coalesce(private.madrid_day(greatest(l.last_in_at, w.last_left_at)) >= p_day - 28, false)) order by b.shop_id, b.product_id), '[]'::jsonb)
          from private.stock_basis(v_at) b
          join public.stock_levels l on l.shop_id = b.shop_id and l.product_id = b.product_id
          left join last k on k.shop_id = b.shop_id and k.product_id = b.product_id
          left join waiting w on w.shop_id = b.shop_id and w.product_id = b.product_id
          left join cal q on q.shop_id = k.shop_id and q.day = k.day),
      'waiting', (select coalesce(jsonb_agg(to_jsonb(w) order by w.shop_id, w.product_id), '[]'::jsonb) from waiting w),
      -- What was bought on this weekday in the last 4 weeks. The caller leaves out a product's fiesta days: it already
      -- resolves the calendar. A line closed as a typing error counts only what was unloaded.
      'usual', (
        select coalesce(jsonb_agg(to_jsonb(x) order by x.product_id, x.day), '[]'::jsonb) from (
          select il.product_id, i.invoice_date as day,
                 sum(case when il.leftover_closed_reason = 'entry_error' then il.crates_unloaded else il.crates_bought end)::integer as crates
            from public.invoice_lines il join public.invoices i on i.id = il.invoice_id
           where il.status = 'published' and i.invoice_date in (p_day - 7, p_day - 14, p_day - 21, p_day - 28)
           group by 1, 2) x),
      'set_by_hand', (select coalesce(jsonb_object_agg(b.product_id, b.baseline_crates), '{}'::jsonb) from public.purchase_baselines b where b.weekday = extract(dow from p_day)::smallint),
      -- The last published purchase, with its own tax. No row: never bought.
      'costs', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'product_id', p.id, 'cost_per_kg', c.cost_per_kg, 'cost_per_unit', c.cost_per_unit, 'iva_percent', c.iva_percent, 'units_per_case', c.units_per_case,
                 'true_cost', private.true_cost(coalesce(c.cost_per_kg, c.cost_per_unit), c.iva_percent), 'crates', c.crates, 'day', c.day) order by p.id), '[]'::jsonb)
          from public.products p
         cross join lateral (
           select il.*, i.invoice_date as day, case when il.leftover_closed_reason = 'entry_error' then il.crates_unloaded else il.crates_bought end as crates
             from public.invoice_lines il join public.invoices i on i.id = il.invoice_id
            where il.product_id = p.id and il.status = 'published'
            order by il.published_at desc, il.created_at desc, il.id desc limit 1) c),
      -- Every product, also one taken off sale: his line of it keeps its name.
      'products', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'id', p.id, 'name', p.name, 'category_bracket', p.category_bracket, 'sold_by', p.sold_by, 'is_active', p.is_active,
                 'default_crate_weight_grams', p.default_crate_weight_grams, 'units_per_case', p.units_per_case) order by p.name, p.id), '[]'::jsonb) from public.products p))
  );
end;
$$;
comment on function public.buying_inputs(date) is
  'What an order for p_day rests on: {day, order, opens, detail_days, counts, shops, waiting, usual, set_by_hand, costs, products}. Sales and '
  'deliveries by day are stock_history''s. For the owner: it has costs. Errors: INVALID_PAYLOAD.';

revoke all on all functions in schema private from public;
revoke all on function public.save_purchase_order(date, jsonb) from public, anon, authenticated;
revoke all on function public.set_usual_order(uuid, smallint, integer) from public, anon, authenticated;
revoke all on function public.stock_history(date, date) from public, anon, authenticated;
revoke all on function public.buying_inputs(date) from public, anon, authenticated;
grant execute on function public.save_purchase_order(date, jsonb) to service_role;
grant execute on function public.set_usual_order(uuid, smallint, integer) to service_role;
grant execute on function public.stock_history(date, date) to service_role;
grant execute on function public.buying_inputs(date) to service_role;

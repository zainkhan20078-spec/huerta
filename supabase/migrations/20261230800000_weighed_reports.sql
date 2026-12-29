-- =============================================================================
-- The reports written for goods by weight leave goods sold by unit out: a sum of grams would be null for them, and the
-- whole answer unreadable. Units are in product_day_sales(), shop_day_sales() and day_close(). Nothing else changes in
-- them, except that waste counts on the day it happened and what was taken back is in no day. Re-runnable.
-- =============================================================================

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
     and si.units_sold is null
   group by p.id, p.name, p.category_bracket, s.shop_id
   order by p.category_bracket, p.name, s.shop_id;
end;
$$;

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
       and si.units_sold is null
     group by si.product_id
  ),
  per_shop as (
    select l.product_id, l.shop_id, sum(l.grams_delta) as grams
      from public.inventory_ledger l
      join public.shops sh on sh.id = l.shop_id and sh.is_active
     where l.units_delta is null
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
   where p.is_active and p.sold_by = 'weight'
   order by p.category_bracket, p.name;
end;
$$;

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

  -- A sale counts when it was made (as in day_close): the only ledger rows posted since
  -- p_from that need dating are those of tickets received since then.
  return (
    with late as (
      -- "offset 0" keeps ticket -> lines -> ledger row as index lookups, whatever the statistics say.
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
    -- Movements dated in [p_from, p_to].
    ranged as (
      select * from late where late.happened_at >= v_start
      union all
      select l.shop_id, l.product_id, l.movement_type, l.grams_delta, l.created_at
        from public.inventory_ledger l
       where l.created_at >= v_start and l.created_at < v_end and l.units_delta is null
         and (l.movement_type <> 'sale' or (select 1 from public.sale_items si where si.id = l.reference_id limit 1) is null)
    )
    select jsonb_build_object(
      -- Stock right now.
      'current', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select l.shop_id, l.product_id, sum(l.grams_delta)::bigint as grams
                  from public.inventory_ledger l where l.units_delta is null group by l.shop_id, l.product_id) g
      ),
      -- Stock at the start of p_from: what was posted before it, and earlier sales that arrived later.
      'opening', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select m.shop_id, m.product_id, sum(m.grams_delta)::bigint as grams
                  from (select l.shop_id, l.product_id, l.grams_delta from public.inventory_ledger l where l.created_at < v_start and l.units_delta is null
                        union all
                        select shop_id, product_id, grams_delta from late where late.happened_at < v_start) m
                 group by m.shop_id, m.product_id) g
      ),
      -- Days with movement in [p_from, p_to].
      'days', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select m.shop_id,
                       m.product_id,
                       (m.happened_at at time zone 'Europe/Madrid')::date as day,
                       sum(m.grams_delta)::bigint as net_grams,
                       coalesce(-sum(m.grams_delta) filter (where m.movement_type = 'sale'), 0)::bigint as sold_grams
                  from ranged m
                 group by m.shop_id, m.product_id, 3) g
      ),
      -- Crates unloaded and still not in stock.
      'unpublished', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select e.shop_id, l.product_id, sum(e.confirmed_crates)::integer as crates
                  from public.unloading_events e
                  join public.invoice_lines l on l.id = e.invoice_line_id
                 where e.posted_to_ledger_at is null and l.sold_by = 'weight'
                 group by e.shop_id, l.product_id) g
      )
    )
  );
end;
$$;

-- Waste counts on the day it happened: an entry made offline at 11:00 and sent the next day is of the first. An entry
-- taken back leaves no row on either day.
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
declare
  v_start timestamptz := p_day::timestamp at time zone 'Europe/Madrid';
  v_end timestamptz := (p_day + 1)::timestamp at time zone 'Europe/Madrid';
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
     and l.units_delta is null
     -- It is never posted before it happened. Rows older than 20261229000100 do not say when: when they were posted.
     and l.created_at >= v_start
     and coalesce(l.happened_at, l.created_at) >= v_start
     and coalesce(l.happened_at, l.created_at) < v_end
   group by l.shop_id, p.id, p.name
  having sum(l.grams_delta) <> 0
   order by l.shop_id, p.name;
end;
$$;

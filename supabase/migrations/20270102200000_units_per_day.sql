-- =============================================================================
-- Buying packaged goods: how many units each shop sold on each day (DB57), and each product's minimum. stock_history stays in
-- kilos. The rest of buying_inputs() is as in 20261231100000.
-- product_day_sales() also says how much of a product was sold at the till: on a day with tickets and a scale's total both the
-- tickets have to add up on their own. The rest of it is as in 20261229000300. Re-runnable.
-- =============================================================================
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
    with detail as materialized (
      select d.shop_id, d.day
        from private.shop_days(p_day - 15, least(p_day - 1, v_today)) d
       where d.state = 'detail' and not d.part_day
         and d.day >= coalesce((select max(r.day) from public.shop_stock_restarts r where r.shop_id = d.shop_id), '-infinity')
    ),
    last as materialized (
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
        select coalesce(jsonb_agg(jsonb_build_object('shop_id', d.shop_id, 'day', d.day) order by d.shop_id, d.day), '[]'::jsonb) from detail d),
      -- Units sold on those days, at the till and on the scale, by when they were sold. No row: none that day.
      'units_days', (
        select coalesce(jsonb_agg(to_jsonb(u) order by u.shop_id, u.product_id, u.day), '[]'::jsonb) from (
          select l.shop_id, l.product_id, l.day, sum(l.units)::integer as units
            from private.sale_lines(p_day - 15, least(p_day - 1, v_today)) l
            join detail d on d.shop_id = l.shop_id and d.day = l.day
           where l.units is not null and l.product_id is not null
           group by l.shop_id, l.product_id, l.day) u),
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
                 'default_crate_weight_grams', p.default_crate_weight_grams, 'units_per_case', p.units_per_case, 'min_units', p.min_units) order by p.name, p.id), '[]'::jsonb) from public.products p))
  );
end;
$$;

comment on function public.buying_inputs(date) is
  'What an order for p_day rests on: {day, order, opens, detail_days, units_days, counts, shops, waiting, usual, set_by_hand, costs, products}. '
  'units_days: units sold per shop, product and day of detail_days; kilos sold and deliveries by day are stock_history''s. For the owner: it has '
  'costs. Errors: INVALID_PAYLOAD.';

create or replace function public.product_day_sales(p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(g) order by g.category_bracket, g.product_name, g.shop_id), '[]'::jsonb)
      from (
        select p.id as product_id, p.name as product_name, p.category_bracket, p.sold_by, l.shop_id,
               sum(l.grams)::bigint as grams_sold,
               sum(l.units)::bigint as units_sold,
               round(sum(l.revenue), 2) as revenue,
               -- Of these, what the tickets have: null = none of it was sold at the till.
               (sum(l.grams) filter (where l.source = 'till'))::bigint as till_grams,
               (sum(l.units) filter (where l.source = 'till'))::bigint as till_units,
               round(sum(l.revenue) filter (where l.source = 'till'), 2) as till_revenue,
               round(sum(l.cost), 2) as cost_eur,
               round(sum(l.margin), 2) as gross_margin_eur,
               (count(*) filter (where l.margin is null))::integer as lines_without_cost,
               round(sum(l.revenue) filter (where l.margin is not null), 2) as cost_known_revenue
          from private.sale_lines(p_day, p_day) l
          join public.products p on p.id = l.product_id
         group by p.id, p.name, p.category_bracket, p.sold_by, l.shop_id) g
  );
end;
$$;

revoke all on all functions in schema private from public;
revoke all on function public.product_day_sales(date) from public, anon, authenticated;
grant execute on function public.product_day_sales(date) to service_role;
revoke all on function public.buying_inputs(date) from public, anon, authenticated;
grant execute on function public.buying_inputs(date) to service_role;

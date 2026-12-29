-- =============================================================================
-- The tills' poll in less time, with the same answers and the same locks. Every sale waits while a poll reads. Re-runnable.
--   private.last_unrecorded_day   asks of a month of days at a time, not of each day four questions one by one
--   private.closing_info          works the list of "Qué queda" out once, not twice
-- tests/sql/poll-time.test.ts compares the answers with those of the functions they replace.
-- =============================================================================

-- The rule is 20261229000300's: the last day in [p_from, p_to] on which a shop sold, or may have, and no product has its sales.
create or replace function private.last_unrecorded_day(p_shop_id smallint, p_from date, p_to date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_known_since constant date := (select s.closed_weekdays_since from public.shops s where s.id = p_shop_id);
  v_total date;
  v_end date := p_to;
  v_start date;
  v_day date;
begin
  if p_from is null or p_to is null or p_from > p_to then
    return null;
  end if;
  -- The scale's total alone. What is older than that need not be asked.
  select max(least(b.day_to, p_to)) into v_total
    from public.scale_bookings b
   where b.shop_id = p_shop_id and b.replaced_at is null and not b.has_products and b.day_from <= p_to and b.day_to >= p_from;
  -- Nothing at all on a day it opened, a month at a time from the newest back: in a shop without a till it is yesterday.
  while v_end >= greatest(p_from, v_total + 1) loop
    v_start := greatest(v_end - 30, p_from, v_total + 1);
    select max(x.day) into v_day
      from (select v_start + g.n as day from generate_series(0, v_end - v_start) as g (n)) x
     -- One after the other, the cheapest that says no first.
     where case
             when exists (select 1 from public.sales s
                           where s.shop_id = p_shop_id
                             and s.created_at >= (x.day::timestamp at time zone 'Europe/Madrid')
                             and s.created_at < ((x.day + 1)::timestamp at time zone 'Europe/Madrid')) then false
             when exists (select 1 from public.scale_bookings b where b.shop_id = p_shop_id and b.replaced_at is null and b.day_to = x.day) then false
             when private.shop_closed_on(p_shop_id, x.day) then false
             else coalesce(x.day >= v_known_since, false)
                  or not private.till_on(p_shop_id, (x.day + time '06:00') at time zone 'Europe/Madrid')
           end;
    if v_day is not null then
      return v_day;
    end if;
    v_end := v_start - 1;
  end loop;
  return v_total;
end;
$$;

-- As private.closing_day in 20261230700000. p_candidates: private.count_candidates() of that shop and day, which whoever asks
-- for the whole closing has already.
create or replace function private.closing_day_with(p_shop_id smallint, p_day date, p_owner boolean, p_candidates uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'day', p_day,
    'state', (select d.state from private.shop_days(p_day, p_day) d where d.shop_id = p_shop_id),
    'finished_at', c.finished_at,
    -- The till was off for hours of the day: without a scale total the drawer cannot be checked (private.cash_result).
    'part_day', (select d.part_day from private.shop_days(p_day, p_day) d where d.shop_id = p_shop_id),
    'count_list', to_jsonb(c.count_list),
    -- How many "Qué queda" asks for. A past evening that never began it has no list any more.
    'to_count', case when c.count_list is not null then cardinality(c.count_list)
                     when p_day in (private.madrid_day(now()), private.business_day(now())) then cardinality(p_candidates) end,
    'waste', (
      -- Rows loaded without the ledger's trigger do not say when they happened: then when they were posted.
      select coalesce(jsonb_agg(
               jsonb_build_object('event_id', l.reference_id, 'product_id', l.product_id, 'grams', -l.grams_delta, 'units', -l.units_delta,
                                  'at', coalesce(e.occurred_at, l.happened_at, l.created_at), 'entry', e.payload ->> 'entry', 'voided_at', v.created_at)
               || case when p_owner then jsonb_build_object('doubtful', coalesce(e.doubtful, false), 'late', coalesce(e.late, false),
                                                            'asked', coalesce(e.payload #>> '{answers,over_stock}' = 'yes', false)) else '{}'::jsonb end
               order by l.id), '[]'::jsonb)
        from public.inventory_ledger l
        left join public.inventory_ledger v on v.corrects_id = l.id and v.movement_type = 'spoilage'
        left join public.till_events e on e.event_id = l.reference_id
       where l.shop_id = p_shop_id and l.movement_type = 'spoilage' and l.corrects_id is null
         and l.created_at >= (p_day::timestamp at time zone 'Europe/Madrid')
         and coalesce(l.happened_at, l.created_at) >= (p_day::timestamp at time zone 'Europe/Madrid')
         and coalesce(l.happened_at, l.created_at) < ((p_day + 1)::timestamp at time zone 'Europe/Madrid')),
    'counted', (
      -- The last answer for each product.
      select coalesce(jsonb_agg(jsonb_build_object('product_id', k.product_id, 'grams', k.grams, 'units', k.units, 'quarters', k.quarters,
                                                   'counted_at', k.counted_at) order by k.counted_at, k.seq), '[]'::jsonb)
        from (select distinct on (x.product_id) x.* from public.stock_counts x
               where x.shop_id = p_shop_id and x.closing_day = p_day and x.voided_at is null
               order by x.product_id, x.counted_at desc, x.seq desc) k),
    'booking', (
      select jsonb_build_object(
               'id', b.id, 'day_from', b.day_from, 'day_to', b.day_to, 'has_products', b.has_products, 'made_at', b.made_at,
               'takings', private.booking_takings(b.id),
               'scales', (select jsonb_agg(jsonb_build_object('scale_no', r.scale_no, 'unused', r.unused, 'printed_total', r.printed_total,
                                                              'was_reset', r.was_reset, 'deducts_day', r.deducts_day) order by r.scale_no)
                            from public.scale_reports r where r.booking_id = b.id),
               -- What stood here before it was put right.
               'earlier', (select coalesce(jsonb_agg(jsonb_build_object('takings', private.booking_takings(o.id), 'made_at', o.made_at) order by o.made_at), '[]'::jsonb)
                             from public.scale_bookings o where o.shop_id = b.shop_id and o.day_to = b.day_to and o.replaced_at is not null))
        from public.scale_bookings b where b.shop_id = p_shop_id and b.replaced_at is null and p_day between b.day_from and b.day_to),
    'cash', private.cash_result(p_shop_id, p_day),
    'float', private.opening_float(p_shop_id, p_day),
    'movements', private.cash_movements_of(p_shop_id, p_day),
    'tickets', (
      select jsonb_build_object('count', count(*), 'total', coalesce(sum(s.total_amount), 0), 'bizum', coalesce(sum(s.total_amount) filter (where s.payment_method = 'bizum'), 0))
        -- The drawer's day, from 06:00 to 06:00.
        from public.sales s where s.shop_id = p_shop_id and s.created_at >= private.start_of_business(p_day) and s.created_at < private.start_of_business(p_day + 1)))
    from (select 1) one
    left join public.shop_closings c on c.shop_id = p_shop_id and c.day = p_day
$$;

create or replace function private.closing_day(p_shop_id smallint, p_day date, p_owner boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.closing_day_with(p_shop_id, p_day, p_owner,
           case when p_day in (private.madrid_day(now()), private.business_day(now())) then private.count_candidates(p_shop_id, p_day) end)
$$;

create or replace function private.closing_info(p_shop_id smallint, p_day date, p_owner boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_previous date := private.previous_business_day(p_shop_id, p_day);
  v_candidates uuid[] := private.count_candidates(p_shop_id, p_day);
begin
  return jsonb_build_object(
    'today', p_day,
    'previous_day', v_previous,
    'opening_days_set', (select s.closed_weekdays is not null from public.shops s where s.id = p_shop_id),
    'days', jsonb_build_array(private.closing_day(p_shop_id, v_previous, p_owner), private.closing_day_with(p_shop_id, p_day, p_owner, v_candidates)),
    'count_candidates', to_jsonb(v_candidates),
    'counted_before', (select coalesce(jsonb_agg(x.product_id), '[]'::jsonb)
                         from (select distinct k.product_id from public.stock_counts k where k.shop_id = p_shop_id and k.voided_at is null) x),
    -- Crates left here whose price is not published yet: on the shelf, not in the stock.
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('product_id', w.product_id, 'quantity', w.quantity)), '[]'::jsonb) from (
                 select il.product_id, sum(e.confirmed_crates * coalesce(il.weight_per_crate_grams, il.units_per_case))::bigint as quantity
                   from public.unloading_events e join public.invoice_lines il on il.id = e.invoice_line_id
                  where e.shop_id = p_shop_id and e.posted_to_ledger_at is null and coalesce(il.weight_per_crate_grams, il.units_per_case) is not null
                  group by il.product_id) w),
    -- What a crate of the last delivery here weighs, where that is not what the product's crates usually weigh.
    'crate_grams', (select coalesce(jsonb_agg(jsonb_build_object('product_id', x.product_id, 'grams', x.grams)), '[]'::jsonb) from (
                     select distinct on (il.product_id) il.product_id, il.weight_per_crate_grams as grams, p.default_crate_weight_grams as usual
                       from public.unloading_events e
                       join public.invoice_lines il on il.id = e.invoice_line_id
                       join public.products p on p.id = il.product_id
                      where e.shop_id = p_shop_id and il.weight_per_crate_grams is not null
                      order by il.product_id, e.created_at desc, e.id desc) x
                     where x.grams <> x.usual),
    'days_without_total', to_jsonb(private.days_without_total(p_shop_id, p_day)),
    'scale_totals', (
      select coalesce(jsonb_agg(jsonb_build_object('day', b.day_to, 'day_from', b.day_from, 'scale_no', r.scale_no, 'unused', r.unused, 'printed_total', r.printed_total, 'was_reset', r.was_reset,
                                                   'takings', case when not r.unused then private.report_takings(p_shop_id, r.scale_no, r.printed_total, r.deducts_day) end)
                                order by b.day_to desc, r.scale_no), '[]'::jsonb)
        from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id
       where b.shop_id = p_shop_id and b.replaced_at is null and b.day_to between p_day - 30 and p_day));
end;
$$;

revoke all on all functions in schema private from public;

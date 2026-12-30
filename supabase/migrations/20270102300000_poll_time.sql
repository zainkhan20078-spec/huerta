-- =============================================================================
-- The tills' poll in less time, with the same answers and the same locks. Every sale waits while a poll reads. Re-runnable.
--   private.last_unrecorded_day   asks of a month of days at a time, not of each day four questions one by one
--   private.closing_info          works the list of "Qué queda" out once, not twice
--   private.shop_days             the planner took it for two million rows, and it is one or some dozens
--   jit = off                     for this database: compiling a query took longer than any query here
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

-- As in 20261230000000. PostgreSQL takes generate_series() and till_part_days() for 1000 rows each, and a table of three shops, which
-- it never gathers statistics of, for some 300: a cost of 2 300 000 for one day of three shops. From 100 000 on a server with JIT
-- compiles the query to machine code, every time it is asked, for hundreds of milliseconds; and each entry, poll and sale asks it,
-- one after the other. An array in between is taken for 10 rows, whatever is in it. The answer is the same.
create or replace function private.shop_days(p_from date, p_to date)
returns table (
  shop_id smallint,
  day date,
  opening text,
  first_record date,
  part_day boolean,
  tickets integer,
  ticket_amount numeric,
  booking_id uuid,
  covers_from date,
  covers_to date,
  scale_amount numeric,
  scale_unused boolean,
  state text
)
language sql
stable
security definer
set search_path = ''
as $$
  with shop as (
    select s.id,
           -- The first day anything was recorded here. Before it nothing is missing: Huerta was not there yet.
           least((select min(l.first_at) from public.stock_levels l where l.shop_id = s.id),
                 (select x.created_at from public.sales x where x.shop_id between s.id and s.id order by x.shop_id, x.created_at limit 1)) as first_at,
           least((select min(k.day_from) from public.scale_bookings k where k.shop_id = s.id),
                 (select min(e.day) from public.till_events e where e.shop_id = s.id)) as first_day
      from public.shops s
     where s.is_active
  ),
  d as (
    select s.id as shop_id, g.day,
           least((s.first_at at time zone 'Europe/Madrid')::date, s.first_day) as first_record
      from shop s
     cross join unnest(array(select x::date from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as x)) as g (day)
  ),
  part as (
    select s.id as shop_id, x.day from shop s cross join lateral unnest(array(select private.till_part_days(s.id, p_from, p_to, now()))) as x (day)
  ),
  t as (
    select s.shop_id, (s.created_at at time zone 'Europe/Madrid')::date as day, count(*)::integer as tickets, sum(s.total_amount) as amount
      from public.sales s
     where s.created_at >= (p_from::timestamp at time zone 'Europe/Madrid')
       and s.created_at < ((p_to + 1)::timestamp at time zone 'Europe/Madrid')
     group by 1, 2
  ),
  b as (
    select k.id, k.shop_id, k.day_from, k.day_to, k.has_products, r.amount, r.unused
      from public.scale_bookings k
     cross join lateral (
       -- "Hoy no se usó" on every scale is an answer: they took nothing, 0. A deduction that cannot be worked
       -- out leaves the whole unknown, never the rest of it.
       select case when count(*) = 0 or bool_or(not x.unused and x.takings is null) then null
                   else coalesce(sum(x.takings) filter (where not x.unused), 0) end as amount,
              bool_and(x.unused) as unused
         from (select q.unused, case when not q.unused then private.report_takings(k.shop_id, q.scale_no, q.printed_total, q.deducts_day) end as takings
                 from public.scale_reports q where q.booking_id = k.id) x) r
     where k.replaced_at is null and k.day_from <= p_to and k.day_to >= p_from
  )
  select d.shop_id,
         d.day,
         private.opening_on(d.shop_id, d.day),
         d.first_record,
         part.day is not null,
         coalesce(t.tickets, 0),
         t.amount,
         b.id,
         b.day_from,
         b.day_to,
         -- Two days booked together: the money stands on the last one, once.
         case when b.day_to = d.day then b.amount end,
         b.unused,
         case
           when b.id is not null and not b.has_products then 'total'
           when b.id is not null or t.tickets > 0 then 'detail'
           when private.shop_closed_on(d.shop_id, d.day) then 'closed'
           -- No ticket is nothing sold so far only while the day runs, where the till has been on all day.
           when d.day = (now() at time zone 'Europe/Madrid')::date and now() < private.day_over_at(d.day)
                and private.till_on(d.shop_id, now()) and part.day is null then 'not_yet'
           else 'missing'
         end
    from d
    left join t on t.shop_id = d.shop_id and t.day = d.day
    left join part on part.shop_id = d.shop_id and part.day = d.day
    -- A total typed for several days says nothing of a Sunday among them: that day stays closed.
    left join b on b.shop_id = d.shop_id and d.day between b.day_from and b.day_to
                   and (d.day = b.day_to or t.tickets > 0 or not private.shop_closed_on(d.shop_id, d.day))
$$;

-- The same for whatever grows expensive with the years, as the poll's prices do (145 000 after one). No query here runs for long
-- enough to win back what compiling it costs. It holds for connections made from now on.
do $$
begin
  execute format('alter database %I set jit = off', current_database());
exception when insufficient_privilege then
  raise warning 'jit stays as it is: run "alter database % set jit = off" as the owner of the database', quote_ident(current_database());
end;
$$;

revoke all on all functions in schema private from public;

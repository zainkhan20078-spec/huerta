-- =============================================================================
-- "Is this stock current", second version. Three faults of the first one:
--   1. The weekly day off has a history. Changing it no longer turns past days off into days without sales.
--   2. A sale or waste from before "Empezar de cero" that arrives after it leaves the new stock alone.
--   3. On the day of a restart the stock is not known while the till is off, whoever asks.
-- And what shelf counts and scales need:
--   4. In a shop on its scale a closing count holds until the next morning only if the shop then closed.
--   5. A closing count made after midnight belongs to its closing's day.
--   6. A total without products hides the day from 06:00 on, not from midnight.
--   7. What was never recorded in a shop on its scale is not known, instead of none.
--   8. A shop with its till on is not refused a transfer over a stock nobody knows.
-- Re-runnable.
-- =============================================================================

-- 1. Weekly days off, by the day they were set ------------------------------------------------------------
create table if not exists public.shop_weekly_closings (
  shop_id smallint not null references public.shops (id),
  from_day date not null,
  weekdays smallint[] not null,
  primary key (shop_id, from_day)
);
comment on table public.shop_weekly_closings is
  'The weekdays a shop is shut (0 = Sunday .. 6). For any day the newest row up to it holds; before the first one, the first. '
  'shops.closed_weekdays is the newest. Written only by the trigger on shops.';
alter table public.shop_weekly_closings enable row level security;
revoke all on public.shop_weekly_closings from public, anon, authenticated, service_role;
grant select on public.shop_weekly_closings to service_role;

create or replace function private.shops_log_weekdays()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  v_from date;
begin
  if new.closed_weekdays is null or new.closed_weekdays_since is distinct from old.closed_weekdays_since then
    -- Set for the first time (or, in a test or a demo, from another day): it holds since then.
    delete from public.shop_weekly_closings h where h.shop_id = new.id;
  end if;
  -- A change holds from tomorrow: made on the day off itself, today would become a day without sales. What was said for the
  -- first time today is put right from today.
  v_from := case when new.closed_weekdays_since < v_today and old.closed_weekdays_since is not distinct from new.closed_weekdays_since
                 then v_today + 1 else coalesce(new.closed_weekdays_since, v_today) end;
  if new.closed_weekdays is not null then
    insert into public.shop_weekly_closings as h (shop_id, from_day, weekdays) values (new.id, v_from, new.closed_weekdays)
    on conflict (shop_id, from_day) do update set weekdays = excluded.weekdays;
  end if;
  return null;
end;
$$;
create or replace trigger shops_log_weekdays
  after update of closed_weekdays, closed_weekdays_since on public.shops
  for each row execute function private.shops_log_weekdays();

insert into public.shop_weekly_closings (shop_id, from_day, weekdays)
select s.id, coalesce(s.closed_weekdays_since, (now() at time zone 'Europe/Madrid')::date), s.closed_weekdays
  from public.shops s
 where s.closed_weekdays is not null
   and not exists (select 1 from public.shop_weekly_closings h where h.shop_id = s.id);

-- Did the shop open that day? An opening day, a day off on which it sold all the same, or, where nobody has said when it
-- opens, a day on which something was recorded there and then (by 06:00: a closing after midnight is of its evening).
create or replace function private.opened_on(p_shop_id smallint, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (not private.shop_closed_on(p_shop_id, p_day)
          and (private.opening_on(p_shop_id, p_day) = 'open'
               or exists (select 1 from public.till_events e
                           where e.shop_id = p_shop_id and e.day = p_day and e.occurred_at < private.start_of_business(p_day + 1))))
      or exists (select 1 from public.sales s where s.shop_id = p_shop_id
                    and s.created_at >= (p_day::timestamp at time zone 'Europe/Madrid') and s.created_at < ((p_day + 1)::timestamp at time zone 'Europe/Madrid'))
$$;

-- As in 20261229000500, by the rule above.
create or replace function private.previous_business_day(p_shop_id smallint, p_day date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  for v_back in 1 .. 14 loop
    if private.opened_on(p_shop_id, p_day - v_back) then
      return p_day - v_back;
    end if;
  end loop;
  return p_day - 1;
end;
$$;

-- As in 20261229000300, but a shop without a ticket finds that out in its own part of the index: "between" keeps the
-- planner from reading every other shop's in the order of time. It is in each poll of a tablet.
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
    select s.id as shop_id, g.day::date as day,
           least((s.first_at at time zone 'Europe/Madrid')::date, s.first_day) as first_record
      from shop s
     cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as g (day)
  ),
  part as (
    select s.id as shop_id, x.day from shop s cross join lateral private.till_part_days(s.id, p_from, p_to, now()) as x (day)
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

create or replace function private.weekly_closing_on(p_shop_id smallint, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(extract(dow from p_day)::smallint = any (coalesce(
    (select h.weekdays from public.shop_weekly_closings h where h.shop_id = p_shop_id and h.from_day <= p_day order by h.from_day desc limit 1),
    (select h.weekdays from public.shop_weekly_closings h where h.shop_id = p_shop_id order by h.from_day limit 1))), false)
$$;

create or replace function private.shop_closed_on(p_shop_id smallint, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.calendar_events ce where ce.event_date = p_day and ce.shops_closed)
      or private.weekly_closing_on(p_shop_id, p_day)
      or exists (select 1 from public.shop_closed_days d where d.shop_id = p_shop_id and d.day = p_day)
$$;

create or replace function private.opening_on(p_shop_id smallint, p_day date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when exists (select 1 from public.calendar_events ce where ce.event_date = p_day and ce.shops_closed) then 'holiday'
           when s.closed_weekdays is null then 'unset'
           when private.weekly_closing_on(s.id, p_day) then 'closed'
           when p_day >= s.closed_weekdays_since then 'open'
           else 'unset'
         end
    from public.shops s
   where s.id = p_shop_id
$$;

-- 2. The ledger's trigger: a restart takes back late sales and waste, too -----------------------------------
create or replace function private.inventory_ledger_posted()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  -- A statement trigger also fires for a statement that inserted nothing.
  if not exists (select 1 from new_rows) then
    return null;
  end if;
  perform private.lock_shop_stock(array(select distinct n.shop_id from new_rows n));

  -- What happened at or before a count and is posted after it is already in the count:
  -- the first count that followed it takes it back. A balancing row is never balanced.
  -- A restart had counted everything as nothing: a sale or waste from before it, what a count from before
  -- it writes later, or what takes back an entry from before it, is taken back by the restart. (A delivery
  -- whose price is published after a restart is new stock, as it always was.)
  insert into public.inventory_ledger
    (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at, corrects_id)
  select n.shop_id, n.product_id, -n.grams_delta, -n.units_delta, 'count', c.id, 'Ajuste: pasó antes del recuento', c.at, n.id
    from new_rows n
    left join public.stock_counts own on n.movement_type = 'count' and own.id = n.reference_id
   cross join lateral (
     select f.id, f.at
       from (
         (select x.id, x.counted_at as at
            from public.stock_counts x
           where x.shop_id = n.shop_id
             and x.product_id = n.product_id
             and x.voided_at is null
             and x.counted_at >= n.happened_at
             and (own.id is null or (x.counted_at, x.seq) > (own.counted_at, own.seq))
           order by x.counted_at, x.seq
           limit 1)
         union all
         (select null::uuid, r.restarted_at
            from public.shop_stock_restarts r
           where (n.movement_type in ('sale', 'spoilage') or own.id is not null or n.corrects_id is not null) and r.shop_id = n.shop_id and r.restarted_at >= n.happened_at
           order by r.restarted_at
           limit 1)) f
      order by f.at, f.id nulls last
      limit 1) c
   where not (n.movement_type = 'count' and n.corrects_id is not null)
   order by n.id;

  insert into public.stock_levels as sl (shop_id, product_id, grams, units, first_at, first_in_at, last_in_at)
  select n.shop_id,
         n.product_id,
         sum(n.grams_delta)::bigint,
         sum(n.units_delta)::bigint,
         min(n.created_at),
         min(n.created_at) filter (where n.movement_type in ('unloading', 'transfer_in') and n.corrects_id is null),
         max(n.happened_at) filter (where n.movement_type in ('unloading', 'transfer_in') and n.corrects_id is null)
    from new_rows n
   group by n.shop_id, n.product_id
   order by n.shop_id, n.product_id
  on conflict (shop_id, product_id) do update
     set grams = coalesce(sl.grams + excluded.grams, sl.grams, excluded.grams),
         units = coalesce(sl.units + excluded.units, sl.units, excluded.units),
         first_at = least(sl.first_at, excluded.first_at),
         first_in_at = least(sl.first_in_at, excluded.first_in_at),
         last_in_at = greatest(sl.last_in_at, excluded.last_in_at);
  return null;
end;
$$;

-- 3. Selling without a record --------------------------------------------------------------------------------
create or replace function private.sells_unrecorded(p_shop_id smallint, p_at timestamptz)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day date := (p_at at time zone 'Europe/Madrid')::date;
begin
  if exists (select 1 from public.scale_bookings b
              where b.shop_id = p_shop_id and b.replaced_at is null and not b.has_products and v_day between b.day_from and b.day_to
                and p_at >= private.start_of_business(b.day_from)) then
    return true;
  end if;
  return p_at >= ((v_day + time '06:00') at time zone 'Europe/Madrid')
     and not private.till_on(p_shop_id, p_at)
     and private.last_unrecorded_day(p_shop_id, v_day, v_day) is not null;
end;
$$;

-- After a restart the stock is what arrives less what is sold: it is lost where goods go on leaving without a record,
-- which is while the till is off on a day the shop opens. On the restart's own day the till counts as it is at p_at; on
-- later days as it was when the shop stopped selling, unless the restart came after that.
create or replace function private.unrecorded_since_restart(p_shop_id smallint, p_day date, p_restarted_at timestamptz, p_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select w.at >= private.start_of_business(p_day)
     and (w.same_day or p_restarted_at <= w.at)
     and not private.shop_closed_on(p_shop_id, p_day)
     and not private.till_on(p_shop_id, w.at)
    from (select private.madrid_day(p_at) = p_day as same_day,
                 case when private.madrid_day(p_at) = p_day then p_at else private.day_over_at(p_day) end as at) w
$$;

-- 4. The rule, and who gives its answer ------------------------------------------------------------------------
create or replace function private.stock_basis(p_at timestamptz default now())
returns table (
  shop_id smallint,
  product_id uuid,
  grams bigint,
  units bigint,
  basis text,
  count_id uuid,
  counted_at timestamptz,
  counted_grams bigint,
  counted_units integer,
  arrived_since boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with today as (
    select (p_at at time zone 'Europe/Madrid')::date as day
  ),
  restarts as (
    select r.shop_id, r.day, r.at, private.unrecorded_since_restart(r.shop_id, r.day, r.at, p_at) as unrecorded
      from (select distinct on (x.shop_id) x.shop_id, x.day, x.restarted_at as at
              from public.shop_stock_restarts x, today t
             where x.day < t.day or x.restarted_at <= p_at
             order by x.shop_id, x.day desc) r
  ),
  pairs as (
    select l.shop_id, l.product_id, l.grams, l.units, l.last_in_at,
           c.id as count_id, c.counted_at, c.grams as counted_grams, c.units as counted_units,
           -- From this day on, a day without its sales makes the stock unknown ...
           coalesce(c.known_from, greatest(f.day, r.day + 1)) as days_from,
           -- ... and so does selling without a record right now.
           coalesce(c.known_from, greatest(f.day, r.day)) as now_from,
           -- Counted from the restart alone, and sold since without a record.
           coalesce(r.unrecorded and c.id is null and f.day <= r.day, false) as lost
      from public.stock_levels l
     cross join today t
     cross join lateral (select (coalesce(l.first_in_at, l.first_at) at time zone 'Europe/Madrid')::date as day) f
      left join restarts r on r.shop_id = l.shop_id
      left join lateral (
        select x.id, x.counted_at, x.grams, x.units,
               case
                 when x.closing_day is null then (x.counted_at at time zone 'Europe/Madrid')::date
                 -- A closing count holds until the shop opens again if nothing was sold after it without a record: the
                 -- shop closed within 2 hours, or had closed already, or its till was on. Else it is a count of its day.
                 when k.finished_at <= x.counted_at + interval '2 hours' then x.closing_day + 1
                 when private.till_on(x.shop_id, x.counted_at) then x.closing_day + 1
                 else x.closing_day
               end as known_from
          from public.stock_counts x
          left join public.shop_closings k on k.shop_id = x.shop_id and k.day = x.closing_day
         where x.shop_id = l.shop_id and x.product_id = l.product_id and x.voided_at is null
           -- A closing count belongs to its day also when it was made after midnight.
           and (x.counted_at <= p_at or x.closing_day < t.day)
           and (r.at is null or x.counted_at > r.at)
         order by x.counted_at desc, x.seq desc
         limit 1) c on true
  ),
  -- Materialized: once per shop, whatever the statistics say (20261229000300).
  shops as materialized (
    select p.shop_id,
           greatest(private.last_unrecorded_day(p.shop_id, min(p.days_from), t.day - 1),
                    (select max(d.day) from private.till_part_days(p.shop_id, min(p.days_from), t.day, p_at) as d (day))) as last_unrecorded,
           private.sells_unrecorded(p.shop_id, p_at) as unrecorded_now
      from pairs p, today t
     group by p.shop_id, t.day
  )
  select p.shop_id, p.product_id, p.grams, p.units,
         case when not p.lost and coalesce(s.last_unrecorded < p.days_from, true) and not (s.unrecorded_now and t.day >= p.now_from) then 'current'
              when p.count_id is not null then 'count'
              else 'none' end,
         p.count_id, p.counted_at, p.counted_grams, p.counted_units,
         p.count_id is not null and coalesce(p.last_in_at > p.counted_at, false)
    from pairs p
    join shops s on s.shop_id = p.shop_id
   cross join today t
$$;

create or replace function public.inventory_snapshot()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_result jsonb;
begin
  -- As in the baseline: waits for the ledger's writers, so that no row below max_ledger_id can appear later.
  lock table public.inventory_ledger in share mode;

  select jsonb_build_object(
    'max_ledger_id', coalesce((select max(l.id) from public.inventory_ledger l), 0),
    'rows', coalesce(
      (select jsonb_agg(
                jsonb_build_object('shop_id', s.id, 'product_id', p.id)
                || case when p.sold_by = 'weight' then jsonb_build_object(
                     'remaining_grams', coalesce(b.grams, 0),
                     'remaining_crates', round(coalesce(b.grams, 0)::numeric / p.default_crate_weight_grams, 1))
                   else jsonb_build_object('remaining_units', coalesce(b.units, 0)) end
                -- Nothing recorded there at all: with the till on there is none, on a scale nobody knows.
                || case coalesce(b.basis, case when not s.till_on then 'none' end)
                     when 'none' then jsonb_build_object('basis', 'none')
                     when 'count' then jsonb_strip_nulls(jsonb_build_object(
                       'basis', 'count', 'counted_at', b.counted_at, 'counted_grams', b.counted_grams, 'counted_units', b.counted_units,
                       'counted_quarters', k.quarters, 'arrived_since', nullif(b.arrived_since, false)))
                     else '{}'::jsonb end
                order by s.id, p.name, p.id)
         from (select x.id, private.till_on(x.id, now()) as till_on from public.shops x where x.is_active) s
        cross join public.products p
         left join private.stock_basis(now()) b on b.shop_id = s.id and b.product_id = p.id
         left join public.stock_counts k on k.id = b.count_id
        where p.is_active),
      '[]'::jsonb)
  )
  into v_result;
  return v_result;
end;
$$;

create or replace function public.product_stock(p_shop_id smallint, p_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_strip_nulls(jsonb_build_object(
              'basis', b.basis, 'grams', b.grams, 'units', b.units, 'counted_at', b.counted_at, 'counted_grams', b.counted_grams,
              'counted_units', b.counted_units, 'counted_quarters', k.quarters, 'arrived_since', b.arrived_since))
       from private.stock_basis(now()) b
       left join public.stock_counts k on k.id = b.count_id
      where b.shop_id = p_shop_id and b.product_id = p_product_id),
    -- Nothing recorded there at all: with the till on there is none, on a scale nobody knows.
    jsonb_build_object('basis', case when private.till_on(p_shop_id, now()) then 'current' else 'none' end)
      || case when (select p.sold_by from public.products p where p.id = p_product_id) = 'unit' then '{"units": 0}'::jsonb else '{"grams": 0}'::jsonb end)
$$;

create or replace function public.stock_currency(p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := p_day::timestamp at time zone 'Europe/Madrid';
  v_end timestamptz := greatest(v_start, least(now(), (p_day + 1)::timestamp at time zone 'Europe/Madrid'));
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;

  return (
    with delivered as (
      -- "Its first delivery": the first unloading or transfer in, else the first movement.
      select l.shop_id, l.product_id, (coalesce(l.first_in_at, l.first_at) at time zone 'Europe/Madrid')::date as day
        from public.stock_levels l
    ),
    restarts as (
      select r.shop_id, r.day, private.unrecorded_since_restart(r.shop_id, r.day, r.restarted_at, v_end) as unrecorded
        from (select distinct on (x.shop_id) x.* from public.shop_stock_restarts x where x.day <= p_day order by x.shop_id, x.day desc) r
    ),
    shop_start as (
      -- The first day a sale can be missing: the shop's first delivery, or the day after its restart.
      select d.shop_id, greatest(min(d.day), r.day + 1) as day, r.day as restart_day, coalesce(r.unrecorded, false) as unrecorded
        from delivered d left join restarts r on r.shop_id = d.shop_id
       group by d.shop_id, r.day, r.unrecorded
    ),
    at_start as materialized (select b.shop_id, b.product_id, b.basis from private.stock_basis(v_start) b),
    at_end as materialized (select b.shop_id, b.product_id, b.basis from private.stock_basis(v_end) b)
    select jsonb_build_object(
      'shops', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'shop_id', st.shop_id,
                 -- The restart's own day, too, where goods went on leaving without a record.
                 'gap_before', coalesce(private.last_unrecorded_day(st.shop_id, st.day, p_day - 1),
                                        case when st.unrecorded and st.restart_day < p_day then st.restart_day end),
                 'gap_on_day', private.last_unrecorded_day(st.shop_id, greatest(st.day, p_day), p_day) is not null
                               or (st.unrecorded and st.restart_day = p_day),
                 'restarted', coalesce(st.restart_day = p_day, false),
                 'restart_day', st.restart_day)), '[]'::jsonb)
          from shop_start st
      ),
      'since', (
        select coalesce(jsonb_agg(jsonb_build_object('shop_id', d.shop_id, 'product_id', d.product_id, 'day', greatest(d.day, r.day))), '[]'::jsonb)
          from delivered d left join restarts r on r.shop_id = d.shop_id
      ),
      'unknown', (
        select coalesce(jsonb_agg(jsonb_build_object('shop_id', u.shop_id, 'product_id', u.product_id, 'opening', u.opening, 'closing', u.closing)), '[]'::jsonb)
          from (select e.shop_id, e.product_id,
                       -- What was there before a restart is exactly what is not known.
                       s.basis <> 'current' or coalesce(r.day = p_day, false) as opening,
                       e.basis <> 'current' as closing
                  from at_end e
                  join at_start s on s.shop_id = e.shop_id and s.product_id = e.product_id
                  left join restarts r on r.shop_id = e.shop_id) u
         where u.opening or u.closing
      ),
      'counts', (
        select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(c))), '[]'::jsonb)
          from (select distinct on (x.shop_id, x.product_id)
                       x.shop_id, x.product_id, x.grams, x.units, x.counted_at, x.closing_day is not null as at_closing
                  from public.stock_counts x
                 where x.voided_at is null
                   and coalesce(x.closing_day, (x.counted_at at time zone 'Europe/Madrid')::date) = p_day
                 order by x.shop_id, x.product_id, x.counted_at desc, x.seq desc) c
      )
    )
  );
end;
$$;

create or replace function private.stock_transfers_stock_check()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_available bigint;
begin
  -- With the till off goods leave without a record, so nothing is refused, as before. With it on, only a stock
  -- that is known can be too small; of what was never recorded there, there is none.
  if not private.till_is_on(new.from_shop_id)
     or (select b.basis from private.stock_basis(now()) b where b.shop_id = new.from_shop_id and b.product_id = new.product_id) <> 'current' then
    return new;
  end if;
  v_available := case when new.units_amount is null then private.shop_product_grams(new.from_shop_id, new.product_id)
                      else private.shop_product_units(new.from_shop_id, new.product_id) end;
  if v_available < coalesce(new.grams_amount, new.units_amount) then
    raise exception 'TRANSFER_EXCEEDS_STOCK'
      using detail = (
              select (jsonb_build_object('shop', s.name, 'product', p.name)
                      || case when new.units_amount is null then jsonb_build_object(
                                'available_grams', greatest(v_available, 0), 'requested_grams', new.grams_amount, 'crate_grams', p.default_crate_weight_grams)
                              else jsonb_build_object(
                                'available_units', greatest(v_available, 0), 'requested_units', new.units_amount, 'units_per_case', p.units_per_case) end)::text
                from public.shops s, public.products p
               where s.id = new.from_shop_id and p.id = new.product_id),
            errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on all functions in schema private from public;

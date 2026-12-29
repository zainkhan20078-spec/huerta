-- =============================================================================
-- What is known about each shop's day, in ONE place, and the journal of everything the
-- shop tablets send. Re-runnable.
--
--   private.shop_days(from, to)      the five states of src/lib/shop-day.ts: detail, total, closed,
--                                    not_yet, missing
--   private.sale_lines(from, to)     every product sold, till tickets and scale rows alike
--   public.shop_day_sales(from, to)  money per shop-day        \ every screen and message is to
--   public.product_day_sales(day)    kilos and units per product / read these two
--   private.stock_basis(at)          is this stock current, else the last count
--
-- Whether a shop was closed (private.shop_closed_on) and its till on (private.till_on) is
-- 20261228100200's. "Is this stock current" is its rule too, with shelf counts and typed totals.
-- =============================================================================

-- 1. The closing of a shop's day ("Cerrar tienda") ------------------------------------------------------
create table if not exists public.shop_closings (
  shop_id smallint not null references public.shops (id),
  day date not null,
  count_list uuid[],
  finished_at timestamptz,
  finish_received_at timestamptz,
  primary key (shop_id, day)
);
comment on table public.shop_closings is 'How far each shop''s closing got. finished_at: when "Terminar" was pressed; finish_received_at: when that arrived.';
comment on column public.shop_closings.count_list is 'The products of "Qué queda", fixed by the first count of that closing.';

-- 2. Journal of what the tablets send -----------------------------------------------------------------
create table if not exists public.till_events (
  event_id uuid primary key,
  kind text not null,
  shop_id smallint not null references public.shops (id),
  day date not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  actor text not null,
  device_id text,
  unsent_sales integer not null default 0,
  clock_offset interval not null default '0',
  payload jsonb not null,
  result jsonb,
  doubtful boolean not null default false,
  -- An evening without a network is not late; more than a week on its way is.
  late boolean not null generated always as (received_at - occurred_at > interval '7 days') stored,
  constraint till_events_kind_format check (kind ~ '^[a-z][a-z_]{0,40}$'),
  constraint till_events_actor_check check (actor in ('staff', 'owner')),
  constraint till_events_unsent_check check (unsent_sales >= 0)
);
comment on table public.till_events is
  'Everything a tablet''s outbox delivered, once each: the first answer is kept and repeated on a retry. occurred_at = when '
  'it was done, received_at = when it arrived. actor is the PIN used, never a person. clock_offset: how far the tablet''s '
  'clock was off, already added to occurred_at. doubtful: stored although it looks odd (private.apply_* sets it): staff are '
  'never held back, and the owner reads "Sin confirmar", or "Confirmado en la tienda" when the payload has the answer.';
create index if not exists till_events_shop_day_idx on public.till_events (shop_id, day, kind);
create index if not exists till_events_received_at_idx on public.till_events (received_at);

-- 3. Scale sales: a booking per closing, one report ("parte") per scale, product rows -----------------
create table if not exists public.scale_bookings (
  id uuid primary key,
  shop_id smallint not null references public.shops (id),
  day_from date not null,
  day_to date not null,
  has_products boolean not null default false,
  answers jsonb not null default '{}',
  made_at timestamptz not null,
  replaced_at timestamptz,
  -- Checked at commit: the old booking is closed before the new one exists.
  replaced_by uuid references public.scale_bookings (id) deferrable initially deferred,
  constraint scale_bookings_days check (day_to between day_from and day_from + 6),
  -- Products of two days together cannot be told apart.
  constraint scale_bookings_products_one_day check (not has_products or day_from = day_to),
  constraint scale_bookings_replaced check ((replaced_at is null) = (replaced_by is null))
);
create unique index if not exists scale_bookings_active_uidx on public.scale_bookings (shop_id, day_to) where replaced_at is null;
create index if not exists scale_bookings_shop_day_idx on public.scale_bookings (shop_id, day_to);
create index if not exists scale_bookings_replaced_by_idx on public.scale_bookings (replaced_by);

create table if not exists public.scale_reports (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.scale_bookings (id),
  scale_no smallint not null,
  source text not null default 'typed',
  unused boolean not null default false,
  printed_total numeric(10, 2),
  was_reset boolean,
  deducts_day date,
  printed_articles integer,
  printed_operations integer,
  printed_grams bigint,
  printed_amount numeric(10, 2),
  no_product_amount numeric(10, 2),
  returns_amount numeric(10, 2),
  discounts_amount numeric(10, 2),
  evidence jsonb,
  corrections jsonb,
  constraint scale_reports_scale_no check (scale_no between 1 and 9),
  constraint scale_reports_source check (source in ('typed')),
  -- "Hoy no se usó" is an answer; a blank never is.
  constraint scale_reports_answered check (
    case when unused then num_nonnulls(printed_total, was_reset, deducts_day, printed_articles, printed_amount) = 0
         else num_nonnulls(printed_total, was_reset) = 2 and printed_total >= 0 end),
  constraint scale_reports_amounts check (
    coalesce(printed_articles >= 0, true) and coalesce(printed_operations >= 0, true) and coalesce(printed_grams >= 0, true)
    and coalesce(printed_amount >= 0, true) and coalesce(no_product_amount >= 0, true)
    and coalesce(returns_amount >= 0, true) and coalesce(discounts_amount >= 0, true)),
  constraint scale_reports_booking_scale_key unique (booking_id, scale_no)
);
comment on column public.scale_reports.printed_total is 'Takings after discounts as on the paper; it may still hold deducts_day''s total.';
comment on column public.scale_reports.deducts_day is
  'The scale was not cleared that day: takings = printed_total minus that day''s printed_total of the same scale, as booked now.';

create table if not exists public.scale_report_rows (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.scale_reports (id),
  line_no smallint not null,
  code text,
  plu text,
  printed_name text,
  product_id uuid references public.products (id),
  operations integer,
  grams bigint,
  units integer,
  amount numeric(10, 2) not null,
  list_price_per_kg numeric(10, 2),
  list_line_total numeric(10, 2),
  cost_per_kg_snapshot numeric(10, 4),
  cost_per_unit_snapshot numeric(10, 4),
  constraint scale_report_rows_quantity check (num_nonnulls(grams, units) = 1 and coalesce(grams, units) > 0),
  constraint scale_report_rows_amount check (amount >= 0),
  constraint scale_report_rows_report_line_key unique (report_id, line_no)
);
comment on column public.scale_report_rows.product_id is
  'Null = the scale sold it and Huerta does not know what it is: it is in the money of the day, in no product and in no stock.';
create index if not exists scale_report_rows_product_id_idx on public.scale_report_rows (product_id);

create table if not exists public.scale_codes (
  shop_id smallint not null references public.shops (id),
  code text not null,
  product_id uuid not null references public.products (id),
  linked_at timestamptz not null default now(),
  primary key (shop_id, code)
);
create index if not exists scale_codes_product_id_idx on public.scale_codes (product_id);

-- 4. Is the shop open ----------------------------------------------------------------------------------------
-- What the opening days say of a day: holiday · closed (its weekly day off) · open · unset (nobody had said yet).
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
           when extract(dow from p_day)::smallint = any (s.closed_weekdays) then 'closed'
           when p_day >= s.closed_weekdays_since then 'open'
           else 'unset'
         end
    from public.shops s
   where s.id = p_shop_id
$$;

-- Opening days after one day and up to another: how old a count is.
create or replace function private.opening_days_since(p_shop_id smallint, p_after date, p_until date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from generate_series(p_after + 1, p_until, interval '1 day') as g (day)
   where not private.shop_closed_on(p_shop_id, g.day::date)
$$;

-- A product's case: crate weight in grams, or units per case.
create or replace function private.case_size(p_product public.products)
returns bigint
language sql
immutable
security definer
set search_path = ''
as $$
  select case p_product.sold_by when 'unit' then coalesce(p_product.units_per_case, 1)::bigint else p_product.default_crate_weight_grams::bigint end
$$;

-- 5. The takings of a scale report: what the paper says less what it still held ---------------------------------
create or replace function private.report_takings(p_shop_id smallint, p_scale_no smallint, p_printed_total numeric, p_deducts_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select p_printed_total - case when p_deducts_day is null then 0 else (
    select r.printed_total
      from public.scale_bookings b
      join public.scale_reports r on r.booking_id = b.id and r.scale_no = p_scale_no
     where b.shop_id = p_shop_id and b.day_to = p_deducts_day and b.replaced_at is null) end
$$;

-- 6. Days whose sales are not recorded product by product -------------------------------------------------------------
-- When a day of trade is over: REPORT_TIME in src/lib/day-close/types.ts, when the closing message goes out.
create or replace function private.day_over_at(p_day date)
returns timestamptz
language sql
immutable
security definer
set search_path = ''
as $$
  select (p_day + time '21:30') at time zone 'Europe/Madrid'
$$;

-- src/lib/till-days.ts in SQL (tests/sql/as-released.test.ts compares them): the days in [p_from, p_to] on which a
-- shop's till was switched on or off while the shop was selling (06:00 to 21:30) and was off for more than an hour.
-- Such a day has tickets, but the scale sold the rest of it without a record. Choosing what was already the default
-- is no change. Changes after p_as_of have not happened yet; a till switched off is taken to stay off until 21:30.
-- Switches that cannot be read never stop the stock: then there are no such days, and the till was on (till_on).
create or replace function private.till_part_days(p_shop_id smallint, p_from date, p_to date, p_as_of timestamptz)
returns setof date
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if to_regclass('public.feature_settings') is null then
    return;
  end if;
  return query
  with standard as (
    select coalesce((select f.enabled from public.feature_settings f where f.key = 'till' and f.baseline and f.shop_id = p_shop_id),
                    (select f.enabled from public.feature_settings f where f.key = 'till' and f.baseline and f.shop_id is null), false) as enabled
  ),
  switched as (
    select (c.changed_at at time zone 'Europe/Madrid')::date as day,
           c.changed_at, c.id,
           least(greatest(extract(hour from c.changed_at at time zone 'Europe/Madrid') * 60
                          + extract(minute from c.changed_at at time zone 'Europe/Madrid'), 6 * 60), 21 * 60 + 30) as minute,
           coalesce(c.new_enabled, s.enabled) as turned_on
      from public.feature_setting_changes c
     cross join standard s
     where c.key = 'till' and (c.shop_id is null or c.shop_id = p_shop_id)
       and c.changed_at >= (p_from::timestamp at time zone 'Europe/Madrid')
       and c.changed_at < ((p_to + 1)::timestamp at time zone 'Europe/Madrid')
       and c.changed_at <= p_as_of
       and coalesce(c.old_enabled, s.enabled) <> coalesce(c.new_enabled, s.enabled)
  ),
  stretches as (
    select w.day, w.minute, w.turned_on,
           lag(w.minute, 1, 6 * 60) over (partition by w.day order by w.changed_at, w.id) as since,
           row_number() over (partition by w.day order by w.changed_at desc, w.id desc) = 1 as is_last
      from switched w
  )
  select t.day
    from stretches t
   group by t.day
  having coalesce(sum(t.minute - t.since) filter (where t.turned_on), 0)
         + coalesce(sum(21 * 60 + 30 - t.minute) filter (where t.is_last and not t.turned_on), 0) > 60;
end;
$$;

-- The last day in [p_from, p_to] on which a shop sold, or may have, and no product has its sales: the scale's total
-- alone, or nothing at all on a day it opened. An empty day counts only where that proves something: the days off were
-- known by then, or the till was off that morning, so that the scale was selling (rule 2.2).
create or replace function private.last_unrecorded_day(p_shop_id smallint, p_from date, p_to date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_known_since date := (select s.closed_weekdays_since from public.shops s where s.id = p_shop_id);
  v_day date := p_to;
begin
  -- From the newest back: in a shop without a till the answer is yesterday.
  while v_day >= p_from loop
    if exists (select 1 from public.scale_bookings b
                where b.shop_id = p_shop_id and b.replaced_at is null and not b.has_products and v_day between b.day_from and b.day_to) then
      return v_day;
    end if;
    if not exists (select 1 from public.sales s
                    where s.shop_id = p_shop_id
                      and s.created_at >= (v_day::timestamp at time zone 'Europe/Madrid')
                      and s.created_at < ((v_day + 1)::timestamp at time zone 'Europe/Madrid'))
       and not exists (select 1 from public.scale_bookings b where b.shop_id = p_shop_id and b.replaced_at is null and b.day_to = v_day)
       and not private.shop_closed_on(p_shop_id, v_day)
       and (coalesce(v_day >= v_known_since, false)
            or not private.till_on(p_shop_id, (v_day + time '06:00') at time zone 'Europe/Madrid')) then
      return v_day;
    end if;
    v_day := v_day - 1;
  end loop;
  return null;
end;
$$;

-- Whether goods are leaving a shop without a record at this moment: from 06:00 of a day it opens, while its till is off
-- and the day has no sales, until its products are typed. (A till switched during the day is till_part_days()'s.)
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
              where b.shop_id = p_shop_id and b.replaced_at is null and not b.has_products and v_day between b.day_from and b.day_to) then
    return true;
  end if;
  return p_at >= ((v_day + time '06:00') at time zone 'Europe/Madrid')
     and not private.till_on(p_shop_id, p_at)
     and private.last_unrecorded_day(p_shop_id, v_day, v_day) is not null;
end;
$$;

-- 7. The states of a shop's day: missing is never zero ----------------------------------------------------------------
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
                 (select x.created_at from public.sales x where x.shop_id = s.id order by x.created_at limit 1)) as first_at,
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

-- 8. Every product sold ---------------------------------------------------------------------------------------------------
-- margin is not rounded; null when the product has no cost. A till line keeps the formula
-- of the brief (§S7); a unit or scale line takes it from the amount charged.
create or replace function private.sale_lines(p_from date, p_to date)
returns table (
  source text,
  shop_id smallint,
  day date,
  product_id uuid,
  grams bigint,
  units integer,
  revenue numeric,
  cost numeric,
  margin numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select 'till', s.shop_id, (s.created_at at time zone 'Europe/Madrid')::date, si.product_id, si.grams_sold, si.units_sold, si.line_total,
         case when si.units_sold is null then si.cost_per_kg_snapshot * (si.grams_sold / 1000.0) else si.cost_per_unit_snapshot * si.units_sold end,
         case when si.units_sold is null then (si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * (si.grams_sold / 1000.0)
              else si.line_total - si.cost_per_unit_snapshot * si.units_sold end
    from public.sales s
    join public.sale_items si on si.sale_id = s.id
   where s.created_at >= (p_from::timestamp at time zone 'Europe/Madrid')
     and s.created_at < ((p_to + 1)::timestamp at time zone 'Europe/Madrid')
  union all
  select 'scale', b.shop_id, b.day_to, w.product_id, w.grams, w.units, w.amount,
         coalesce(w.cost_per_kg_snapshot * (w.grams / 1000.0), w.cost_per_unit_snapshot * w.units),
         w.amount - coalesce(w.cost_per_kg_snapshot * (w.grams / 1000.0), w.cost_per_unit_snapshot * w.units)
    from public.scale_bookings b
    join public.scale_reports r on r.booking_id = b.id
    join public.scale_report_rows w on w.report_id = r.id
   where b.replaced_at is null and b.day_to between p_from and p_to
$$;

-- 9. The two public reads ------------------------------------------------------------------------------------------------------
-- null = not known, and never 0 for a day nobody recorded. 0 = known: nothing was sold (a till with no ticket yet, or a
-- total of 0,00), and then there were no tickets and there is no margin either.
create or replace function public.shop_day_sales(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_today date := (now() at time zone 'Europe/Madrid')::date;
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 92 then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to, 93 días como máximo)');
  end if;
  return (
    with m as (
      select l.shop_id, l.day,
             count(*)::integer as lines,
             sum(l.margin) as margin,
             sum(l.revenue) filter (where l.margin is not null) as known_revenue,
             (count(*) filter (where l.margin is null))::integer as lines_without_cost
        from private.sale_lines(p_from, p_to) l
       group by l.shop_id, l.day
    ),
    x as (
      -- What a scale takes off the whole ticket is margin too.
      select b.shop_id, b.day_to as day, sum(coalesce(r.discounts_amount, 0) + coalesce(r.returns_amount, 0)) as taken_off
        from public.scale_bookings b
        join public.scale_reports r on r.booking_id = b.id
       where b.replaced_at is null and b.day_to between p_from and p_to
       group by 1, 2
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'shop_id', d.shop_id,
             'day', d.day,
             'state', d.state,
             'opening', d.opening,
             'today', d.day = v_today,
             'first_record', d.first_record,
             'part_day', d.part_day,
             'sells_on', case when private.till_on(d.shop_id, least(v_now, ((d.day + 1)::timestamp at time zone 'Europe/Madrid'))) then 'till' else 'scale' end,
             'revenue', d.revenue,
             'tickets', case when d.tickets > 0 and d.booking_id is null then d.tickets when d.revenue = 0 then 0 end,
             'booking_id', d.booking_id,
             'covers_from', d.covers_from,
             'covers_to', d.covers_to,
             'scale_unused', coalesce(d.scale_unused, false),
             'lines', coalesce(m.lines, 0),
             -- To show, and unrounded: the base of margin % (src/lib/margin.ts).
             'gross_margin_eur', case when d.state = 'detail' then round(m.margin - coalesce(x.taken_off, 0), 2) when d.revenue = 0 then 0 end,
             'margin', case when d.state = 'detail' then m.margin - coalesce(x.taken_off, 0) when d.revenue = 0 then 0 end,
             'cost_known_revenue', case when d.state = 'detail' then m.known_revenue - coalesce(x.taken_off, 0) when d.revenue = 0 then 0 end,
             'lines_without_cost', coalesce(m.lines_without_cost, 0)
           ) order by d.day, d.shop_id), '[]'::jsonb)
      from (select s.*,
                   case when s.state = 'not_yet' then 0
                        -- The scale's money of this day cannot be worked out: neither can the day's.
                        when s.covers_to = s.day and s.scale_amount is null then null
                        when s.ticket_amount is null then s.scale_amount
                        else s.ticket_amount + coalesce(s.scale_amount, 0) end as revenue
              from private.shop_days(p_from, p_to) s) d
      left join m on m.shop_id = d.shop_id and m.day = d.day
      left join x on x.shop_id = d.shop_id and x.day = d.day
  );
end;
$$;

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

-- 10. Is this stock current ----------------------------------------------------------------------------------------------
-- The one answer for every shop x product with stock rows (src/lib/stock-currency.ts asks the same of the days
-- stock_currency() gives; tests/sql/as-released.test.ts compares them):
--   basis 'current'  grams/units can be shown as stock
--         'count'    show the last count and its date; grams/units are only "at most this"
--         'none'     nothing to show: "sin datos"
-- Stock is current when every day since it was last known had its sales recorded, and nothing is leaving without a
-- record now. Known since: the day after a count at closing time, the day of any other count, else the first arrival. A
-- restart begins again: what was counted or missing before it, or on that day, no longer matters.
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
    select r.shop_id, max(r.day) as day, max(r.restarted_at) as at
      from public.shop_stock_restarts r, today t
     where r.day < t.day or r.restarted_at <= p_at
     group by r.shop_id
  ),
  pairs as (
    select l.shop_id, l.product_id, l.grams, l.units, l.last_in_at,
           c.id as count_id, c.counted_at, c.grams as counted_grams, c.units as counted_units,
           -- From this day on, a day without its sales makes the stock unknown ...
           coalesce(c.known_from, greatest(f.day, r.day + 1)) as days_from,
           -- ... and so does selling without a record right now.
           coalesce(c.known_from, greatest(f.day, r.day)) as now_from
      from public.stock_levels l
     cross join lateral (select (coalesce(l.first_in_at, l.first_at) at time zone 'Europe/Madrid')::date as day) f
      left join restarts r on r.shop_id = l.shop_id
      left join lateral (
        select x.id, x.counted_at, x.grams, x.units, coalesce(x.closing_day + 1, (x.counted_at at time zone 'Europe/Madrid')::date) as known_from
          from public.stock_counts x
         where x.shop_id = l.shop_id and x.product_id = l.product_id and x.voided_at is null and x.counted_at <= p_at
           and (r.at is null or x.counted_at > r.at)
         order by x.counted_at desc, x.seq desc
         limit 1) c on true
  ),
  -- Materialized: once per shop. With statistics from when there was little stock the planner asks again for every
  -- product, and the tills' poll holds up all sales meanwhile.
  shops as materialized (
    select p.shop_id,
           greatest(private.last_unrecorded_day(p.shop_id, min(p.days_from), t.day - 1),
                    (select max(d.day) from private.till_part_days(p.shop_id, min(p.days_from), t.day, p_at) as d (day))) as last_unrecorded,
           private.sells_unrecorded(p.shop_id, p_at) as unrecorded_now
      from pairs p, today t
     group by p.shop_id, t.day
  )
  select p.shop_id, p.product_id, p.grams, p.units,
         case when coalesce(s.last_unrecorded < p.days_from, true) and not (s.unrecorded_now and t.day >= p.now_from) then 'current'
              when p.count_id is not null then 'count'
              else 'none' end,
         p.count_id, p.counted_at, p.counted_grams, p.counted_units,
         p.count_id is not null and coalesce(p.last_in_at > p.counted_at, false)
    from pairs p
    join shops s on s.shop_id = p.shop_id
   cross join today t
$$;

-- 11. The tills' snapshot, with the basis where stock is not current ---------------------------------------------------
-- A row of a weighed product with current stock is exactly as before. A product with no stock rows in a shop never
-- arrived there: there is none, whatever the till does.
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
                || case b.basis
                     when 'none' then jsonb_build_object('basis', 'none')
                     when 'count' then jsonb_strip_nulls(jsonb_build_object(
                       'basis', 'count', 'counted_at', b.counted_at, 'counted_grams', b.counted_grams,
                       'counted_units', b.counted_units, 'arrived_since', nullif(b.arrived_since, false)))
                     else '{}'::jsonb end
                order by s.id, p.name, p.id)
         from public.shops s
        cross join public.products p
         left join private.stock_basis(now()) b on b.shop_id = s.id and b.product_id = p.id
        where s.is_active and p.is_active),
      '[]'::jsonb)
  )
  into v_result;
  return v_result;
end;
$$;

comment on function public.inventory_snapshot() is
  'Consistent POS reconciliation snapshot: {max_ledger_id, rows:[{shop_id, product_id, remaining_grams, remaining_crates | '
  'remaining_units}]} for active products, read in one statement after all in-flight ledger writers committed. A row whose '
  'stock is not current also has basis (count | none) and, for count, counted_at, counted_grams | counted_units and arrived_since.';

-- One product in one shop, by the same rule: for the transfer request and its message.
create or replace function public.product_stock(p_shop_id smallint, p_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_strip_nulls(jsonb_build_object(
              'basis', b.basis, 'grams', b.grams, 'units', b.units, 'counted_at', b.counted_at,
              'counted_grams', b.counted_grams, 'counted_units', b.counted_units, 'arrived_since', b.arrived_since))
       from private.stock_basis(now()) b where b.shop_id = p_shop_id and b.product_id = p_product_id),
    -- Never arrived there: there is none.
    jsonb_build_object('basis', 'current')
      || case when (select p.sold_by from public.products p where p.id = p_product_id) = 'unit' then '{"units": 0}'::jsonb else '{"grams": 0}'::jsonb end)
$$;

comment on function public.product_stock(smallint, uuid) is
  'The stock of one product in one shop as private.stock_basis() has it: {basis: current | count | none, grams | units, counted_at?, '
  'counted_grams? | counted_units?, arrived_since?}. grams/units are the stock only when basis is current.';

-- stock_currency(): shops and since are exactly 20261228100200's, now read from stock_levels instead of adding up the
-- ledger. New, and empty where every sale is recorded and nothing is counted:
--   unknown  the shop x product pairs whose stock nobody can say, at the start of p_day (opening) or at its end, or now
--            if it is today (closing). This is the rule's answer: whoever reads it compares nothing.
--   counts   the last count made for p_day, per shop x product.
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
      select r.shop_id, max(r.day) as day from public.shop_stock_restarts r where r.day <= p_day group by r.shop_id
    ),
    shop_start as (
      -- The first day a sale can be missing: the shop's first delivery, or the day after its restart.
      select d.shop_id, greatest(min(d.day), r.day + 1) as day, r.day as restart_day
        from delivered d left join restarts r on r.shop_id = d.shop_id
       group by d.shop_id, r.day
    ),
    at_start as materialized (select b.shop_id, b.product_id, b.basis from private.stock_basis(v_start) b),
    at_end as materialized (select b.shop_id, b.product_id, b.basis from private.stock_basis(v_end) b)
    select jsonb_build_object(
      'shops', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'shop_id', st.shop_id,
                 'gap_before', private.last_unrecorded_day(st.shop_id, st.day, p_day - 1),
                 'gap_on_day', private.last_unrecorded_day(st.shop_id, greatest(st.day, p_day), p_day) is not null,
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

comment on function public.stock_currency(date) is
  'For each shop, the last opening day before p_day whose sales are missing, whether p_day is one, and its last stock '
  'restart up to p_day (restarted: on p_day); per shop x product the day its stock is counted from (first delivery, '
  'or a later restart); the pairs whose stock is not known at the start or the end of p_day; and that day''s counts. '
  'Errors: INVALID_PAYLOAD.';

-- 12. Security ------------------------------------------------------------------------------------------------------------------------------
do $$
declare
  v_table text;
begin
  foreach v_table in array array['shop_closings', 'till_events', 'scale_bookings', 'scale_reports',
                                 'scale_report_rows', 'scale_codes'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to service_role', v_table);
  end loop;
end;
$$;
revoke all on all functions in schema private from public;
revoke all on function public.shop_day_sales(date, date) from public, anon, authenticated;
revoke all on function public.product_stock(smallint, uuid) from public, anon, authenticated;
grant execute on function public.product_stock(smallint, uuid) to service_role;
revoke all on function public.product_day_sales(date) from public, anon, authenticated;
grant execute on function public.shop_day_sales(date, date) to service_role;
grant execute on function public.product_day_sales(date) to service_role;

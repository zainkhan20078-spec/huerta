-- =============================================================================
-- Weekly closing days per shop (shops.closed_weekdays: 0 = Sunday .. 6 = Saturday,
-- as extract(dow)). NULL, the default, means "not set yet": every figure stays as it
-- was until the owner sets them. '{}' means the shop opens every day.
--
-- With a closing day set:
--   * forecast_inputs averages each shop over the days it opened and adds up only the
--     shops that open on the forecast day (their stock too);
--   * v_calendar_events lists the weekdays on which every shop is closed as closures
--     ("Cierre semanal", marked by the nil uuid, which never matches a product);
--   * private.shop_closed_on (stock_currency) counts them as days the shop is shut.
-- Without one, all three answer exactly as before. Re-runnable, and independent of
-- any other new migration.
-- =============================================================================

alter table public.shops add column if not exists closed_weekdays smallint[];

comment on column public.shops.closed_weekdays is
  'Weekdays the shop does not open (0 = Sunday .. 6 = Saturday). NULL: not set yet.';

alter table public.shops drop constraint if exists shops_closed_weekdays_check;
alter table public.shops add constraint shops_closed_weekdays_check check (
  closed_weekdays is null
  or (closed_weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[] and cardinality(closed_weekdays) <= 6)
);

-- set_shop_closed_weekdays -------------------------------------------------------
create or replace function public.set_shop_closed_weekdays(p_shop_id smallint, p_weekdays smallint[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days smallint[];
begin
  if p_shop_id is null or p_weekdays is null then
    perform private.invalid_payload('p_shop_id y p_weekdays son obligatorios');
  end if;
  if exists (select 1 from unnest(p_weekdays) as d (dow) where d.dow is null or d.dow not between 0 and 6) then
    perform private.invalid_payload('día de la semana no válido (0 = domingo .. 6 = sábado)');
  end if;
  v_days := array(select distinct d.dow from unnest(p_weekdays) as d (dow) order by d.dow);
  if cardinality(v_days) > 6 then
    perform private.invalid_payload('una tienda tiene que abrir algún día de la semana');
  end if;

  update public.shops set closed_weekdays = v_days where id = p_shop_id;
  if not found then
    raise exception 'SHOP_NOT_FOUND' using detail = format('La tienda %s no existe', p_shop_id), errcode = 'P0001';
  end if;
end;
$$;

comment on function public.set_shop_closed_weekdays(smallint, smallint[]) is
  'Sets the weekdays a shop does not open (0 = Sunday .. 6); an empty array: it opens every day. '
  'Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND.';

revoke all on function public.set_shop_closed_weekdays(smallint, smallint[]) from public, anon, authenticated;
grant execute on function public.set_shop_closed_weekdays(smallint, smallint[]) to service_role;

-- A day a shop is shut: a holiday, or its weekly closing day ---------------------
create or replace function private.shop_closed_on(p_shop_id smallint, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.calendar_events ce where ce.event_date = p_day and ce.shops_closed)
      or exists (select 1 from public.shops sh where sh.id = p_shop_id and extract(dow from p_day)::smallint = any (sh.closed_weekdays))
$$;

revoke all on function private.shop_closed_on(smallint, date) from public;

-- forecast_inputs ---------------------------------------------------------------
-- As in the init migration, except when a shop has a weekly closing day: then
-- grams_sold_7d is each shop's daily average over the days it opened, added up
-- over the shops that open on p_day, times open_days_7d (the days some shop
-- opened), so that grams_sold_7d / open_days_7d is the expected daily sale; and
-- the stock counts the shops that open on p_day.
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
  v_weekly boolean;
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;

  v_window_start := (p_day - 7)::timestamp at time zone 'Europe/Madrid';
  v_window_end := p_day::timestamp at time zone 'Europe/Madrid';
  v_weekday := extract(dow from p_day)::smallint;
  v_weekly := exists (select 1 from public.shops sh where cardinality(sh.closed_weekdays) > 0);

  if v_weekly then
    -- Days of the window on which some active shop opened.
    select greatest(1, count(*))::integer
      into v_open_days
      from generate_series(p_day - 7, p_day - 1, interval '1 day') as g (day)
     where not exists (select 1 from public.calendar_events ce where ce.shops_closed and ce.event_date = g.day::date)
       and exists (
         select 1 from public.shops sh
          where sh.is_active
            and (not private.shop_closed_on(sh.id, g.day::date)
                 or exists (select 1 from public.sales s
                             where s.shop_id = sh.id
                               and s.created_at >= g.day::date::timestamp at time zone 'Europe/Madrid'
                               and s.created_at < (g.day::date + 1)::timestamp at time zone 'Europe/Madrid')));
  else
    select greatest(1, 7 - count(distinct ce.event_date))::integer
      into v_open_days
      from public.calendar_events ce
     where ce.shops_closed
       and ce.event_date between p_day - 7 and p_day - 1;
  end if;

  return query
  with sold_by_shop as (
    select si.product_id, s.shop_id, sum(si.grams_sold)::bigint as grams
      from public.sales s
      join public.sale_items si on si.sale_id = s.id
     where s.created_at >= v_window_start and s.created_at < v_window_end
     group by si.product_id, s.shop_id
  ),
  -- Per shop, the days of the window it opened (a weekly closing day with sales counts).
  shop_days as (
    select sh.id as shop_id, count(*)::integer as days
      from public.shops sh
      cross join generate_series(p_day - 7, p_day - 1, interval '1 day') as g (day)
     where v_weekly
       and not exists (select 1 from public.calendar_events ce where ce.shops_closed and ce.event_date = g.day::date)
       and (not private.shop_closed_on(sh.id, g.day::date)
            or exists (select 1 from public.sales s
                        where s.shop_id = sh.id
                          and s.created_at >= g.day::date::timestamp at time zone 'Europe/Madrid'
                          and s.created_at < (g.day::date + 1)::timestamp at time zone 'Europe/Madrid'))
     group by sh.id
  ),
  open_on_day as (
    select sh.id as shop_id
      from public.shops sh
     where not v_weekly or not coalesce(v_weekday = any (sh.closed_weekdays), false)
  ),
  sold as (
    select b.product_id,
           case
             when not v_weekly then sum(b.grams)::bigint
             -- Exact: 420 is divisible by every count of days from 1 to 7; half-up.
             else (2 * v_open_days * coalesce(sum(b.grams * (420 / greatest(1, coalesce(sd.days, 0))))
                                              filter (where o.shop_id is not null), 0)::bigint + 420) / 840
           end as grams
      from sold_by_shop b
      left join shop_days sd on sd.shop_id = b.shop_id
      left join open_on_day o on o.shop_id = b.shop_id
     group by b.product_id
  ),
  per_shop as (
    select l.product_id, l.shop_id, sum(l.grams_delta) as grams
      from public.inventory_ledger l
      join public.shops sh on sh.id = l.shop_id and sh.is_active
     where l.shop_id in (select shop_id from open_on_day)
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
   where p.is_active
   order by p.category_bracket, p.name;
end;
$$;

-- v_calendar_events: the init view, plus one row per date of the weekdays on which every
-- active shop is closed. The nil uuid marks them and matches no product.
create or replace view public.v_calendar_events
with (security_invoker = true)
as
select ce.id,
       ce.event_date,
       ce.event_name,
       ce.demand_multiplier,
       ce.affected_categories,
       r.product_ids as affected_product_ids,
       ce.affected_product_patterns,
       ce.shops_closed,
       ce.created_at
from public.calendar_events ce
cross join lateral (
  select coalesce(array_agg(distinct t.id order by t.id), '{}'::uuid[]) as product_ids
    from (
      select x.id from unnest(ce.affected_product_ids) as x (id)
      union
      select p.id
        from public.products p
       where exists (
         select 1
           from unnest(ce.affected_product_patterns) as pat (pattern)
          where lower(p.name) like lower(pat.pattern)
       )
    ) t
) r
where cardinality(r.product_ids) > 0
   or cardinality(ce.affected_categories) > 0
   or ce.shops_closed
   or (cardinality(ce.affected_product_ids) = 0 and cardinality(ce.affected_product_patterns) = 0)
union all
select '00000000-0000-0000-0000-000000000000'::uuid,
       d.day,
       'Cierre semanal'::text,
       1.00::numeric(4, 2),
       '{}'::text[],
       array['00000000-0000-0000-0000-000000000000']::uuid[],
       '{}'::text[],
       true,
       null::timestamptz
from (
  select w.dow
    from generate_series(0, 6) as w (dow)
   where exists (select 1 from public.shops sh where sh.is_active)
     and not exists (select 1 from public.shops sh
                      where sh.is_active and not coalesce(w.dow::smallint = any (sh.closed_weekdays), false))
) closed
join (select date '2026-01-01' + n as day from generate_series(0, 5478) as n) d
  on extract(dow from d.day)::integer = closed.dow
where not exists (select 1 from public.calendar_events ce where ce.shops_closed and ce.event_date = d.day);

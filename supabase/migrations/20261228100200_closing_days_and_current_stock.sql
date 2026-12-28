-- =============================================================================
-- Closing days, and since when a shop's recorded stock can be trusted.
--
--   * Each shop's weekly closing days (shops.closed_weekdays, 0 = Sunday .. 6 =
--     Saturday; NULL: not set yet) and since when they are known.
--   * Days a shop did not open ("Ese día no abrió").
--   * Stock restarts ("Empezar de cero"): the shop's recorded stock counted as
--     nothing from that day, written as 'count' rows of the ledger.
--   * stock_currency(): for each shop the days since which sales are missing
--     (rule 2.2; src/lib/stock-currency.ts applies it).
--
-- Every object here is defined here only, so re-running any one migration undoes
-- nothing. The 04:30 advice reads shops.closed_weekdays itself. Re-runnable.
-- =============================================================================

alter table public.shops add column if not exists closed_weekdays smallint[];
alter table public.shops add column if not exists closed_weekdays_since date;

comment on column public.shops.closed_weekdays is
  'Weekdays the shop does not open (0 = Sunday .. 6 = Saturday). NULL: not set yet.';
comment on column public.shops.closed_weekdays_since is
  'First day the closing days were known: an empty day before it proves no sale is missing.';

alter table public.shops drop constraint if exists shops_closed_weekdays_check;
alter table public.shops add constraint shops_closed_weekdays_check check (
  closed_weekdays is null
  or (closed_weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[] and cardinality(closed_weekdays) <= 6)
);

create table if not exists public.shop_closed_days (
  shop_id smallint not null references public.shops (id),
  day date not null,
  marked_at timestamptz not null default now(),
  primary key (shop_id, day)
);
comment on table public.shop_closed_days is 'Days the owner marked as not opened; written by mark_shop_not_opened().';

create table if not exists public.shop_stock_restarts (
  shop_id smallint not null references public.shops (id),
  day date not null,
  restarted_at timestamptz not null default now(),
  primary key (shop_id, day)
);
comment on table public.shop_stock_restarts is 'Days a shop''s stock was counted from nothing; written by restart_shop_stock().';

alter table public.shop_closed_days enable row level security;
alter table public.shop_stock_restarts enable row level security;
revoke all on public.shop_closed_days, public.shop_stock_restarts from anon, authenticated;
grant select on public.shop_closed_days, public.shop_stock_restarts to service_role;

-- 'count' rows go either way.
alter table public.inventory_ledger drop constraint if exists inventory_ledger_sign_check;
alter table public.inventory_ledger add constraint inventory_ledger_sign_check check (
  (movement_type in ('unloading', 'transfer_in') and grams_delta > 0)
  or (movement_type in ('sale', 'transfer_out', 'spoilage') and grams_delta < 0)
  or movement_type = 'count'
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

  update public.shops
     set closed_weekdays = v_days,
         closed_weekdays_since = coalesce(closed_weekdays_since, (now() at time zone 'Europe/Madrid')::date)
   where id = p_shop_id;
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

-- A day a shop is shut: a holiday, its weekly closing day, or a day marked -------
create or replace function private.shop_closed_on(p_shop_id smallint, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.calendar_events ce where ce.event_date = p_day and ce.shops_closed)
      or exists (select 1 from public.shops sh where sh.id = p_shop_id and extract(dow from p_day)::smallint = any (sh.closed_weekdays))
      or exists (select 1 from public.shop_closed_days d where d.shop_id = p_shop_id and d.day = p_day)
$$;

revoke all on function private.shop_closed_on(smallint, date) from public;

-- mark_shop_not_opened -----------------------------------------------------------
create or replace function public.mark_shop_not_opened(p_shop_id smallint, p_day date, p_did_not_open boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_shop(p_shop_id, false);
  if p_day is null or p_did_not_open is null then
    perform private.invalid_payload('p_day y p_did_not_open son obligatorios');
  end if;
  if not p_did_not_open then
    delete from public.shop_closed_days d where d.shop_id = p_shop_id and d.day = p_day;
    return;
  end if;
  if p_day > (now() at time zone 'Europe/Madrid')::date then
    raise exception 'DAY_NOT_ALLOWED' using detail = format('%s todavía no ha llegado', p_day), errcode = 'P0001';
  end if;
  if exists (select 1 from public.sales s
              where s.shop_id = p_shop_id
                and s.created_at >= p_day::timestamp at time zone 'Europe/Madrid'
                and s.created_at < (p_day + 1)::timestamp at time zone 'Europe/Madrid') then
    raise exception 'DAY_HAS_TICKETS' using detail = format('La tienda %s tiene tickets el %s', p_shop_id, p_day), errcode = 'P0001';
  end if;
  insert into public.shop_closed_days (shop_id, day) values (p_shop_id, p_day) on conflict do nothing;
end;
$$;

comment on function public.mark_shop_not_opened(smallint, date, boolean) is
  'Marks (or unmarks) a past day or today on which a shop did not open. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND, '
  'DAY_NOT_ALLOWED, DAY_HAS_TICKETS.';

revoke all on function public.mark_shop_not_opened(smallint, date, boolean) from public, anon, authenticated;
grant execute on function public.mark_shop_not_opened(smallint, date, boolean) to service_role;

-- restart_shop_stock -------------------------------------------------------------
create or replace function public.restart_shop_stock(p_shop_id smallint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_products integer;
  v_grams bigint;
begin
  perform private.require_shop(p_shop_id, false);
  perform pg_advisory_xact_lock(hashtext('restart_shop_stock'), p_shop_id::integer);

  with balances as (
    select l.product_id, sum(l.grams_delta)::bigint as grams
      from public.inventory_ledger l
     where l.shop_id = p_shop_id
     group by l.product_id
    having sum(l.grams_delta) <> 0
  ),
  written as (
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, note)
    select p_shop_id, b.product_id, -b.grams, 'count'::public.movement_type, 'reinicio' from balances b
    returning grams_delta
  )
  select count(*)::integer, coalesce(-sum(w.grams_delta), 0)::bigint into v_products, v_grams from written w;

  insert into public.shop_stock_restarts (shop_id, day)
  values (p_shop_id, (now() at time zone 'Europe/Madrid')::date)
  on conflict (shop_id, day) do update set restarted_at = now();

  return jsonb_build_object('products', v_products, 'grams', v_grams);
end;
$$;

comment on function public.restart_shop_stock(smallint) is
  'Counts a shop''s recorded stock as nothing from today: one ''count'' row per product with a balance, so what is left '
  'from before is no longer counted. Returns {products, grams}. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND.';

revoke all on function public.restart_shop_stock(smallint) from public, anon, authenticated;
grant execute on function public.restart_shop_stock(smallint) to service_role;

-- The till's switch at a past moment, as isOn() in src/lib/features/resolve.ts ----
-- The owner's choice for one scope (a shop, or null = every shop) at p_at, read back
-- through the change log; null = no choice then.
create or replace function private.till_choice(p_scope smallint, p_at timestamptz)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  select c.new_enabled into v_row from public.feature_setting_changes c
   where c.key = 'till' and c.shop_id is not distinct from p_scope and c.changed_at <= p_at
   order by c.changed_at desc, c.id desc limit 1;
  if found then
    return v_row.new_enabled;
  end if;
  select c.old_enabled into v_row from public.feature_setting_changes c
   where c.key = 'till' and c.shop_id is not distinct from p_scope and c.changed_at > p_at
   order by c.changed_at, c.id limit 1;
  if found then
    return v_row.old_enabled;
  end if;
  return (select f.enabled from public.feature_settings f
           where f.key = 'till' and f.shop_id is not distinct from p_scope and not f.baseline);
end;
$$;

revoke all on function private.till_choice(smallint, timestamptz) from public;

-- Whether shop p_shop_id's till was on at p_at. Without feature switches, on.
create or replace function private.till_on(p_shop_id smallint, p_at timestamptz)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if to_regclass('public.feature_settings') is null then
    return true;
  end if;
  return coalesce(
    private.till_choice(p_shop_id, p_at),
    private.till_choice(null, p_at),
    (select f.enabled from public.feature_settings f where f.key = 'till' and f.shop_id = p_shop_id and f.baseline),
    (select f.enabled from public.feature_settings f where f.key = 'till' and f.shop_id is null and f.baseline),
    false);
end;
$$;

revoke all on function private.till_on(smallint, timestamptz) from public;

-- stock_currency ----------------------------------------------------------------
create or replace function public.stock_currency(p_day date)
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
    with delivered as (
      -- "Its first delivery": the first unloading or transfer in, else the first movement.
      select l.shop_id,
             l.product_id,
             (coalesce(min(l.created_at) filter (where l.movement_type in ('unloading', 'transfer_in')), min(l.created_at))
               at time zone 'Europe/Madrid')::date as day
        from public.inventory_ledger l
       group by l.shop_id, l.product_id
    ),
    restarts as (
      select r.shop_id, max(r.day) as day from public.shop_stock_restarts r where r.day <= p_day group by r.shop_id
    ),
    since as (
      -- Counting from nothing on a restart: what came before it no longer matters.
      select d.shop_id, d.product_id, greatest(d.day, r.day) as day
        from delivered d left join restarts r on r.shop_id = d.shop_id
    ),
    shop_start as (
      -- The first day a sale can be missing: the shop's first delivery, or the day after its restart.
      select d.shop_id, greatest(min(d.day), r.day + 1) as day
        from delivered d left join restarts r on r.shop_id = d.shop_id
       group by d.shop_id, r.day
    ),
    -- Days the shop opened without a ticket ...
    empty_days as materialized (
      select st.shop_id, st.day + n as day
        from shop_start st
        cross join lateral generate_series(0, p_day - st.day) as n
       where (select 1 from public.sales s
               where s.shop_id = st.shop_id
                 and s.created_at >= (st.day + n)::timestamp at time zone 'Europe/Madrid'
                 and s.created_at < (st.day + n + 1)::timestamp at time zone 'Europe/Madrid'
               limit 1) is null
         and not private.shop_closed_on(st.shop_id, st.day + n)
    ),
    -- ... that prove sales are missing: the days off were known then, or the till was off and the scale sold.
    gaps as (
      select e.shop_id, e.day
        from empty_days e
        join public.shops sh on sh.id = e.shop_id
       where coalesce(e.day >= sh.closed_weekdays_since, false)
          or not private.till_on(e.shop_id, (e.day + time '06:00') at time zone 'Europe/Madrid')
    )
    select jsonb_build_object(
      'shops', (
        select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
          from (select st.shop_id,
                       (select max(g.day) from gaps g where g.shop_id = st.shop_id and g.day < p_day) as gap_before,
                       exists (select 1 from gaps g where g.shop_id = st.shop_id and g.day = p_day) as gap_on_day,
                       coalesce(r.day = p_day, false) as restarted,
                       r.day as restart_day
                  from shop_start st
                  left join restarts r on r.shop_id = st.shop_id) x
      ),
      'since', (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from since d)
    )
  );
end;
$$;

comment on function public.stock_currency(date) is
  'For each shop, the last opening day before p_day whose sales are missing, whether p_day is one, and its last stock '
  'restart up to p_day (restarted: on p_day); and per shop x product the day its stock is counted from (first delivery, '
  'or a later restart). Errors: INVALID_PAYLOAD.';

revoke all on function public.stock_currency(date) from public, anon, authenticated;
grant execute on function public.stock_currency(date) to service_role;

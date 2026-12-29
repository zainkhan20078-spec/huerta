-- =============================================================================
-- "Precios nuevos": which prices a shop still has to key into its own scales. Re-runnable.
--   private.apply_prices_set   somebody said that some prices are in the scales, for submit_till_event
--   private.changed_prices     what is still to be keyed in, shop by shop
--   till_snapshot, closing_info  `closing` also carries prices and prices_confirmed_at
--   scale_price_status()       the same for the owner, of every shop whose till is off
-- =============================================================================
create table if not exists public.scale_prices_set (
  event_id uuid not null,
  shop_id smallint not null references public.shops (id),
  product_id uuid not null references public.products (id),
  set_at timestamptz not null,
  seq bigint generated always as identity,
  price_per_kg numeric(10, 2),
  unit_price numeric(10, 2),
  offer_units smallint,
  offer_price numeric(10, 2),
  primary key (event_id, product_id),
  constraint scale_prices_set_one_price check (num_nonnulls(price_per_kg, unit_price) = 1),
  constraint scale_prices_set_offer check (num_nonnulls(offer_units, offer_price) in (0, 2) and (offer_units is null or unit_price is not null))
);
comment on table public.scale_prices_set is
  'Prices somebody said are in the scales of a shop ("Ya están puestos"), exactly as the tablet showed them. The newest set_at of a '
  'product is its last confirmation, whatever arrived last. set_at: when it was said, by the server''s clock.';
create index if not exists scale_prices_set_last_idx on public.scale_prices_set (shop_id, product_id, set_at desc, seq desc);
create index if not exists scale_prices_set_shop_at_idx on public.scale_prices_set (shop_id, set_at);
create index if not exists scale_prices_set_product_id_idx on public.scale_prices_set (product_id);
alter table public.scale_prices_set enable row level security;
revoke all on public.scale_prices_set from public, anon, authenticated, service_role;
grant select on public.scale_prices_set to service_role;

create table if not exists public.scale_list_start (
  only_one boolean primary key default true check (only_one),
  installed_at timestamptz not null default now()
);
comment on table public.scale_list_start is 'When the list of prices for the scale came to this installation: what was published long before is no news to a shop that never confirmed.';
insert into public.scale_list_start default values on conflict do nothing;
alter table public.scale_list_start enable row level security;
revoke all on public.scale_list_start from public, anon, authenticated, service_role;
grant select on public.scale_list_start to service_role;
-- By the order in which prices were written: of two publications at once the later one may have the earlier hour.
create index if not exists product_prices_product_id_idx on public.product_prices (product_id, id desc);

-- A switch for the whole business, moment by moment: isOn() of src/lib/features/resolve.ts for a key that is not per
-- shop and needs no other. p_default: the registry's defaultOn, or false while the feature is not finished.
create or replace function private.switch_times(p_key text, p_default boolean)
returns table (from_at timestamptz, until_at timestamptz, is_on boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with standard as (
    select coalesce((select f.enabled from public.feature_settings f where f.key = p_key and f.shop_id is null and f.baseline), p_default) as enabled
  ),
  c as (
    select x.changed_at, x.id, x.old_enabled, x.new_enabled from public.feature_setting_changes x where x.key = p_key and x.shop_id is null
  ),
  states as (
    (select '-infinity'::timestamptz as at, 0::bigint as id, c.old_enabled as enabled from c order by c.changed_at, c.id limit 1)
    union all
    select c.changed_at, c.id, c.new_enabled from c
    union all
    select '-infinity', 0, (select f.enabled from public.feature_settings f where f.key = p_key and f.shop_id is null and not f.baseline)
     where not exists (select 1 from c)
  )
  select s.at, lead(s.at, 1, 'infinity') over (order by s.at, s.id), coalesce(s.enabled, d.enabled) from states s, standard d
$$;

-- Whether a per-shop switch without requirements was on there at a moment: as private.till_on, for any key.
create or replace function private.shop_switch_on(p_key text, p_shop_id smallint, p_at timestamptz, p_default boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with chosen as (
    select s.own,
           case when exists (select 1 from public.feature_setting_changes c where c.key = p_key and c.shop_id is not distinct from s.shop) then
                  coalesce((select jsonb_build_array(c.new_enabled) from public.feature_setting_changes c
                             where c.key = p_key and c.shop_id is not distinct from s.shop and c.changed_at <= p_at order by c.changed_at desc, c.id desc limit 1),
                           (select jsonb_build_array(c.old_enabled) from public.feature_setting_changes c
                             where c.key = p_key and c.shop_id is not distinct from s.shop order by c.changed_at, c.id limit 1))
                else jsonb_build_array((select f.enabled from public.feature_settings f where f.key = p_key and f.shop_id is not distinct from s.shop and not f.baseline)) end as v
      from (values (true, p_shop_id), (false, null::smallint)) as s (own, shop)
  )
  select coalesce((select (c.v ->> 0)::boolean from chosen c where c.own), (select (c.v ->> 0)::boolean from chosen c where not c.own),
                  (select f.enabled from public.feature_settings f where f.key = p_key and f.shop_id = p_shop_id and f.baseline),
                  (select f.enabled from public.feature_settings f where f.key = p_key and f.shop_id is null and f.baseline), p_default)
$$;

-- The times in which a shop had to key its prices in (DECISIONS 90 and 94): from when its till went off, or from when the list
-- was first on there, whichever came later, until its till went on. A till that was on and sold nothing was switched on by
-- mistake: it ends nothing. The last one has no end; with the till on there is none now.
create or replace function private.scale_list_times(p_shop_id smallint)
returns table (from_at timestamptz, until_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_installed constant timestamptz := (select i.installed_at from public.scale_list_start i);
  v_list timestamptz;
  v_off timestamptz;
  v_on timestamptz;
  v_at timestamptz;
begin
  -- On unless somebody chose otherwise, from the day this list exists.
  select t.at into v_list
    from (select v_installed as at
          union all
          select c.changed_at from public.feature_setting_changes c
           where c.key = 'scale_price_list' and (c.shop_id is null or c.shop_id = p_shop_id) and c.changed_at > v_installed) t
   where private.shop_switch_on('scale_price_list', p_shop_id, t.at, true)
   order by t.at limit 1;
  v_list := coalesce(v_list, v_installed);
  -- v_off: off since then. v_on: and on again since then.
  for v_at in
    select '-infinity'::timestamptz union
    select c.changed_at from public.feature_setting_changes c where c.key = 'till' and (c.shop_id is null or c.shop_id = p_shop_id) and c.changed_at <= now()
     order by 1
  loop
    if private.till_on(p_shop_id, v_at) then
      v_on := coalesce(v_on, v_at);
    elsif v_off is null then
      v_off := v_at;
      v_on := null;
    elsif v_on is not null then
      if exists (select 1 from public.sales s where s.shop_id = p_shop_id and s.created_at >= v_on and s.created_at < v_at) then
        if v_on > v_list then
          return query select greatest(v_off, v_list), v_on;
        end if;
        v_off := v_at;
      end if;
      v_on := null;
    end if;
  end loop;
  if v_off is not null and (v_on is null or v_on > v_list) then
    return query select greatest(v_off, v_list), coalesce(v_on, 'infinity');
  end if;
end;
$$;

-- What a shop's scales may not have yet. A price stays on the list if the one in force at the last confirmation, or any
-- later one, was not the confirmed one: a price that changed and came back may have been keyed in meanwhile.
--   never confirmed there   on the list if published since the opening day before its till went off (private.scale_list_times());
--                           what is older is only counted: unchecked = true. "Envasados" all are on it, since their switch
--                           went on. What was on the list when the till went on is there again once it is off (DECISIONS 94)
--   since                   when the first price that differs was published (or an offer switched); never confirmed: the
--                           one in force now
--   offers off              an offer counts as none, so "quita la oferta" is a change too
-- "Envasados" are not finished: their switch counts as off until somebody turns it on (base step 4 sets its default).
create or replace function private.scale_prices(p_shop_id smallint)
returns table (product_id uuid, name text, code text, price_per_kg numeric, unit_price numeric, offer_units smallint, offer_price numeric,
               old_price_per_kg numeric, old_unit_price numeric, old_offer_units smallint, old_offer_price numeric,
               changed_at timestamptz, since timestamptz, unchecked boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with offers as materialized (select t.* from private.switch_times('offers', true) t),
  now_on as materialized (
    select (select o.is_on from offers o where o.until_at = 'infinity') as offers,
           t.is_on as goods, t.from_at as goods_from
      from private.switch_times('packaged_goods', false) t where t.until_at = 'infinity'
  ),
  times as materialized (
    select private.previous_business_day(p_shop_id, private.madrid_day(t.from_at))::timestamp at time zone 'Europe/Madrid' as at, t.until_at from private.scale_list_times(p_shop_id) t
  ),
  -- With its till on nobody keys prices in: then it is now.
  start as materialized (
    select coalesce((select t.at from times t where t.until_at = 'infinity'),
                    private.previous_business_day(p_shop_id, private.madrid_day(now()))::timestamp at time zone 'Europe/Madrid') as at
  ),
  -- Changed while an earlier list was there, and never confirmed.
  waiting as materialized (
    select distinct x.product_id
      from (select y.product_id, y.valid_from, y.price_per_kg, lag(y.price_per_kg) over (partition by y.product_id order by y.id) as before from public.product_prices y
             where exists (select 1 from times t where t.until_at < 'infinity') and exists (select 1 from times t where t.until_at = 'infinity')) x
      join times t on t.until_at < 'infinity' and x.valid_from > t.at and x.valid_from < t.until_at
     where x.price_per_kg is distinct from x.before
  ),
  p as (
    select q.id, q.name, q.sold_by = 'unit' as by_unit, w.goods_from, nullif(q.current_retail_price_per_kg, 0) as kg, q.unit_price as unit,
           case when w.offers then q.offer_units end as offer_n, case when w.offers then q.offer_price end as offer_eur
      from public.products q cross join now_on w
     where q.is_active and coalesce(q.unit_price, nullif(q.current_retail_price_per_kg, 0)) is not null and (q.sold_by = 'weight' or w.goods)
  )
  select p.id, p.name,
         (select c.code from public.scale_codes c where c.shop_id = p_shop_id and c.product_id = p.id order by length(c.code), c.code limit 1),
         p.kg, p.unit, p.offer_n, p.offer_eur, s.price_per_kg, s.unit_price, s.offer_units, s.offer_price,
         h.changed_at,
         case when s.event_id is not null then
                -- What differs now is always listed.
                coalesce(h.first_other, case when (p.kg, p.unit, p.offer_n, p.offer_eur) is distinct from (s.price_per_kg, s.unit_price, s.offer_units, s.offer_price)
                                             then coalesce(h.changed_at, now()) end)
              when p.by_unit then greatest(h.last_other_until, h.changed_at, p.goods_from, start.at)
              -- The price of now began when the last other one ended; or it is the only one, and new since then.
              when h.last_other_until is not null then h.last_other_until
              when not h.had_before then h.first_at
              when w.product_id is not null then h.changed_at end,
         s.event_id is null and not p.by_unit and h.last_other_until is null and h.had_before and w.product_id is null
    from p
   cross join start
    left join waiting w on w.product_id = p.id
    left join lateral (
      select x.* from public.scale_prices_set x where x.shop_id = p_shop_id and x.product_id = p.id order by x.set_at desc, x.seq desc limit 1) s on true
   cross join lateral (select coalesce(s.set_at, start.at) as at) anchor
    left join lateral (
      select x.valid_from, x.id from public.product_prices x where x.product_id = p.id and x.valid_from <= anchor.at order by x.id desc limit 1) b on true
   cross join lateral (
      -- Every price from the one in force at that moment on, cut where the offers were switched.
      select max(v.valid_from) as changed_at,
             min(v.from_at) as first_at,
             b.id is not null as had_before,
             min(v.from_at) filter (where (v.kg, v.unit, v.offer_n, v.offer_eur) is distinct from (s.price_per_kg, s.unit_price, s.offer_units, s.offer_price)) as first_other,
             max(v.until_at) filter (where (v.kg, v.unit, v.offer_n, v.offer_eur) is distinct from (p.kg, p.unit, p.offer_n, p.offer_eur)) as last_other_until
        from (select r.valid_from, greatest(r.valid_from, o.from_at) as from_at, least(r.until_at, o.until_at) as until_at,
                     r.price_per_kg as kg, r.unit_price as unit, case when o.is_on then r.offer_units end as offer_n, case when o.is_on then r.offer_price end as offer_eur
                from (select y.id, y.starts as valid_from, y.price_per_kg, y.unit_price, y.offer_units, y.offer_price,
                             lead(y.starts, 1, 'infinity') over (order by y.id) as until_at
                        -- One written after another cannot begin before it.
                        from (select x.*, max(x.valid_from) over (order by x.id) as starts
                                from public.product_prices x where x.product_id = p.id and (b.id is null or x.id >= b.id)) y) r
                join offers o on o.from_at < r.until_at and o.until_at > r.valid_from
               -- Nothing that was over before the confirmation, and nothing that never stood.
               where least(r.until_at, o.until_at) > anchor.at and least(r.until_at, o.until_at) > greatest(r.valid_from, o.from_at)) v) h
$$;

create or replace function private.changed_prices(p_shop_id smallint)
returns table (product_id uuid, name text, code text, price_per_kg numeric, unit_price numeric, offer_units smallint, offer_price numeric,
               old_price_per_kg numeric, old_unit_price numeric, old_offer_units smallint, old_offer_price numeric, changed_at timestamptz, since timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select c.product_id, c.name, c.code, c.price_per_kg, c.unit_price, c.offer_units, c.offer_price,
         c.old_price_per_kg, c.old_unit_price, c.old_offer_units, c.old_offer_price, c.changed_at, c.since
    from private.scale_prices(p_shop_id) c
   where c.since is not null
   -- As one looks for them on the scale: 9, 15, 102, and last those without a code.
   order by length(c.code), c.code, c.name, c.product_id
$$;

-- {prices, prices_confirmed_at, unchecked}. The number of the older ones is the owner's.
create or replace function private.scale_prices_of(p_shop_id smallint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'prices', coalesce(jsonb_agg(to_jsonb(c) - 'unchecked' order by length(c.code), c.code, c.name, c.product_id) filter (where c.since is not null), '[]'::jsonb),
    'prices_confirmed_at', (select x.set_at from public.scale_prices_set x where x.shop_id = p_shop_id order by x.set_at desc limit 1),
    'unchecked', count(*) filter (where c.unchecked))
    from private.scale_prices(p_shop_id) c
$$;

-- Payload (PricesSetPayloadSchema, src/lib/closing/events.ts): {prices: [{product_id, price_per_kg | unit_price, offer_units?,
-- offer_price?}]}, the prices the tablet showed: one published meanwhile stays on the list. Said while the till was off, it
-- was true then; so it is taken whatever the till is now.
create or replace function private.apply_prices_set(p_event public.till_events)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_label text;
  v_product public.products;
  v_seen uuid[] := '{}';
  s public.scale_prices_set;
begin
  perform private.jsonb_array_len(p_event.payload -> 'prices', 'prices', 1, 1000);
  for v_item, v_label in
    select e.value, format('prices[%s]', e.ordinality - 1) from jsonb_array_elements(p_event.payload -> 'prices') with ordinality as e (value, ordinality)
  loop
    perform private.jsonb_require_object(v_item, v_label);
    select p.* into v_product from public.products p where p.id = private.jsonb_uuid(v_item -> 'product_id', v_label || '.product_id');
    if not found then
      raise exception 'UNKNOWN_PRODUCT' using detail = v_label, errcode = 'P0001';
    end if;
    s.price_per_kg := private.jsonb_num(v_item -> 'price_per_kg', v_label || '.price_per_kg', 0.01, 999.99, 2, false);
    s.unit_price := private.jsonb_num(v_item -> 'unit_price', v_label || '.unit_price', 0.01, 999.99, 2, false);
    s.offer_units := private.jsonb_int(v_item -> 'offer_units', v_label || '.offer_units', 2, 100, false)::smallint;
    s.offer_price := private.jsonb_num(v_item -> 'offer_price', v_label || '.offer_price', 0.01, 99999.99, 2, false);
    if v_product.id = any (v_seen) then
      perform private.invalid_payload(format('%s: el producto está dos veces', v_label));
    end if;
    if num_nonnulls(s.price_per_kg, s.unit_price) <> 1 or (s.unit_price is not null) <> (v_product.sold_by = 'unit') then
      perform private.invalid_payload(format('%s: el precio no corresponde a cómo se vende el producto', v_label));
    end if;
    if num_nonnulls(s.offer_units, s.offer_price) = 1 or (s.offer_units is not null and s.unit_price is null) then
      perform private.invalid_payload(format('%s: la oferta va entera (unidades y precio) y solo por unidades', v_label));
    end if;
    v_seen := v_seen || v_product.id;
    insert into public.scale_prices_set (event_id, shop_id, product_id, set_at, price_per_kg, unit_price, offer_units, offer_price)
    values (p_event.event_id, p_event.shop_id, v_product.id, p_event.occurred_at, s.price_per_kg, s.unit_price, s.offer_units, s.offer_price);
  end loop;
  return jsonb_build_object('pending', (select count(*) from private.changed_prices(p_event.shop_id)));
end;
$$;

-- The tills' poll (20261230700000): `closing` also has the list. If only that cannot be read, its two keys are missing.
create or replace function public.till_snapshot(p_shop_id smallint default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_features jsonb;
  v_closing jsonb;
begin
  -- None of the three may ever stop the stock: the till keeps the last ones it had.
  begin
    v_features := private.feature_settings_state();
  exception when others then
    v_features := null;
  end;
  begin
    v_closing := case when p_shop_id is not null then private.closing_info(p_shop_id, private.madrid_day(now()), false) end;
  exception when others then
    v_closing := null;
  end;
  if v_closing is not null then
    begin
      v_closing := v_closing || (private.scale_prices_of(p_shop_id) - 'unchecked');
    exception when others then
      null;
    end;
  end if;
  return public.inventory_snapshot() || jsonb_build_object('features', v_features)
         || case when p_shop_id is null then '{}'::jsonb else jsonb_build_object('closing', v_closing, 'server_time', now()) end;
end;
$$;

-- As in 20261230700000, with the prices as they are now, whatever the day.
create or replace function public.closing_info(p_shop_id smallint, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_shop(p_shop_id, false);
  if p_day is null or p_day > private.madrid_day(now()) or p_day < private.madrid_day(now()) - 30 then
    perform private.invalid_payload('p_day: de hoy a 30 días atrás');
  end if;
  return private.closing_info(p_shop_id, p_day, true) || (private.scale_prices_of(p_shop_id) - 'unchecked');
end;
$$;

-- overdue: a price has been waiting since before today, and the shop has opened since it was published.
create or replace function public.scale_price_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'shop_id', s.id, 'confirmed_at', x.list -> 'prices_confirmed_at', 'prices', x.list -> 'prices', 'unchecked', x.list -> 'unchecked',
           'overdue', exists (select 1 from jsonb_array_elements(x.list -> 'prices') e
                               where private.opening_days_since(s.id, private.madrid_day((e.value ->> 'since')::timestamptz) - 1, private.madrid_day(now()) - 1) > 0))
           order by s.id), '[]'::jsonb)
    from public.shops s
   cross join lateral (select private.scale_prices_of(s.id) as list offset 0) x
   where s.is_active and not private.till_on(s.id, now())
$$;
comment on function public.scale_price_status() is
  'For each shop whose till is off: {shop_id, confirmed_at, prices, unchecked, overdue}. unchecked: older prices nobody ever compared '
  'with those scales. For the owner.';

revoke all on all functions in schema private from public;
revoke all on function public.till_snapshot(smallint) from public, anon, authenticated;
revoke all on function public.closing_info(smallint, date) from public, anon, authenticated;
revoke all on function public.scale_price_status() from public, anon, authenticated;
grant execute on function public.till_snapshot(smallint) to service_role;
grant execute on function public.closing_info(smallint, date) to service_role;
grant execute on function public.scale_price_status() to service_role;

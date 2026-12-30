-- =============================================================================
-- Where two features met and one of them was forgotten. Re-runnable.
--   private.till_part_days          a day is whole when every article of its scales was typed in, also if the till was tried for a minute
--   private.inventory_ledger_posted  crates counted without a price, then "Empezar de cero", then priced: they are stock
--   public.typed_against_tickets()  the card and Bizum totals somebody typed beside what the tickets say, and the opening money beside
--                                   what the evening before left. For the owner alone
-- =============================================================================

-- 1. Days on which the till was off for part of it -------------------------------------------------------------------------------
-- As in 20261229000300, but for its "where". src/lib/shop-facts.ts leaves the same days out.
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
   -- Every article its scales sold that day was typed in: with the tickets that is all of it, whatever the till was.
   where not exists (select 1 from public.scale_bookings b where b.shop_id = p_shop_id and b.replaced_at is null and b.has_products and b.day_from = t.day and b.day_to = t.day)
   group by t.day
  having coalesce(sum(t.minute - t.since) filter (where t.turned_on), 0)
         + coalesce(sum(21 * 60 + 30 - t.minute) filter (where t.is_last and not t.turned_on), 0) > 60;
end;
$$;

-- 2. Crates counted, the stock begun again, then their price ------------------------------------------------------------------------
-- As in 20261230000000, but for the condition on deliveries.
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
  -- whose price is published after a restart is new stock, as it always was; see below for one that was counted.)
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
             -- A restart puts away what was counted before it. Crates it did not see, as they had no price, are new stock when
             -- they get one, also those somebody had counted: as private.unpriced_crates() has always said of them.
             and not (n.movement_type = 'unloading' and n.corrects_id is null
                      and exists (select 1 from public.shop_stock_restarts r where r.shop_id = x.shop_id and r.restarted_at >= x.counted_at))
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

-- Where it has happened already, the crates are given back: only where nothing has put that stock right since the restart, a count or
-- another restart. Dated at the restart, so that a count that still arrives late, from any time after it, finds them in the record.
-- A row is balanced once (inventory_ledger_balancing_uidx), so running this again does nothing.
insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, note, happened_at, corrects_id)
select b.shop_id, b.product_id, -b.grams_delta, -b.units_delta, 'count', 'Arreglo: entró después de empezar de cero', r.at, b.id
  from public.inventory_ledger b
  join public.inventory_ledger u on u.id = b.corrects_id and u.movement_type = 'unloading' and u.corrects_id is null
  join public.stock_counts c on c.id = b.reference_id and c.voided_at is null
 cross join lateral (select max(x.restarted_at) as at from public.shop_stock_restarts x where x.shop_id = b.shop_id) r
 where b.movement_type = 'count'
   and r.at >= c.counted_at and r.at < u.created_at
   and not exists (select 1 from public.stock_counts x where x.shop_id = b.shop_id and x.product_id = b.product_id and x.voided_at is null and x.counted_at > r.at)
   and not exists (select 1 from public.inventory_ledger d where d.corrects_id = b.id)
 order by b.id;

-- 3. What was typed, beside the tickets ----------------------------------------------------------------------------------------------
-- The drawer goes by what the shop reads from its card terminal and its phone, and rightly: the tickets may have the wrong key. But
-- a total typed too high makes money that is missing disappear, and nobody was told. Every version of a count, with the tickets up
-- to the moment each figure is of (as in private.cash_result_of), and whether the owner made it. The same for the opening money, beside
-- what the evening before left (private.opening_float: null where nobody can say). scale: what was sold on it, which no ticket has.
create or replace function public.typed_against_tickets(p_shop_id smallint, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_shop(p_shop_id, false);
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 92 then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to, 93 días como máximo)');
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'count_id', k.id, 'day', k.day, 'made_at', k.made_at, 'voided', k.voided_at is not null,
             'by_owner', coalesce((select e.actor = 'owner' from public.till_events e where e.event_id = k.id), false),
             'card', k.card_total, 'card_tickets', t.card,
             -- "Según los tickets" is no figure of anybody's.
             'bizum', case when not k.bizum_by_tickets then k.bizum_total end, 'bizum_tickets', t.bizum, 'scale', d.scale,
             -- Nobody typed one that was filled in.
             'opening', case when not k.opening_filled then k.opening_float end,
             'opening_left', (d.before ->> 'amount')::numeric + coalesce((d.before ->> 'after_cash')::numeric, 0), 'opening_day', d.before ->> 'day') order by k.day, k.counted_at, k.made_at, k.seq), '[]'::jsonb)
      from public.cash_counts k
      join (select x.day, private.opening_float(p_shop_id, x.day) as before,
                   (select y.scale_amount from private.shop_days(x.day, x.day) y where y.shop_id = p_shop_id) as scale
              from (select distinct c.day from public.cash_counts c where c.shop_id = p_shop_id and c.day between p_from and p_to) x) d on d.day = k.day
     cross join lateral (
       select coalesce(sum(s.total_amount) filter (where s.payment_method = 'card' and s.created_at <= greatest(k.counted_at, k.card_at)), 0) as card,
              coalesce(sum(s.total_amount) filter (where s.payment_method = 'bizum' and s.created_at <= greatest(k.counted_at, k.bizum_at)), 0) as bizum
         from public.sales s
        where s.shop_id = k.shop_id and s.created_at >= private.start_of_business(k.day) and s.created_at < private.start_of_business(k.day + 1)) t
     where k.shop_id = p_shop_id and k.day between p_from and p_to
  );
end;
$$;
comment on function public.typed_against_tickets(smallint, date, date) is
  'Every count of a drawer: the card and Bizum totals that were typed (null: not known, or taken from the tickets) and what the tickets come to, '
  'what the scale sold, and the opening money that was typed beside what the evening before left: '
  '[{count_id, day, made_at, voided, by_owner, card, card_tickets, bizum, bizum_tickets, scale, opening, opening_left, opening_day}]. For the owner alone. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND.';

revoke all on all functions in schema private from public;
revoke all on function public.typed_against_tickets(smallint, date, date) from public, anon, authenticated;
grant execute on function public.typed_against_tickets(smallint, date, date) to service_role;

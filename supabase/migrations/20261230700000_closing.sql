-- =============================================================================
-- "Cerrar tienda": when a shop closed, what each step of its evening holds, and everything the tablet needs to show it
-- without asking again. Re-runnable.
--   private.apply_day_finish   the shop has closed, for submit_till_event
--   till_snapshot(shop)        the till's normal poll; for one shop it also carries its closing
--   closing_info(shop, day)    the same for the owner, any day of the last 30
--   closing_overview(day)      every shop's evening, for the owner
-- =============================================================================

comment on table public.shop_closings is
  'How far each shop''s closing got. finished_at: when the shop closed ("Terminar", or the last step still missing); finish_received_at: when that arrived.';

-- The latest time of that evening stands, in whatever order they arrive. A Bizum added the next morning does not move it; a
-- day finished only on a later one has the first of those times.
create or replace function private.apply_day_finish(p_event public.till_events)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_at timestamptz := p_event.occurred_at;
  v_over timestamptz := private.start_of_business(p_event.day + 1);
  v_before timestamptz;
begin
  -- One after the other: of two that arrive together only one is the first, and the message of the night goes out once.
  insert into public.shop_closings (shop_id, day) values (p_event.shop_id, p_event.day) on conflict do nothing;
  select c.finished_at into v_before from public.shop_closings c where c.shop_id = p_event.shop_id and c.day = p_event.day for update;
  if v_before is null
     or (v_at < v_over and (v_before >= v_over or v_at > v_before))
     or (v_before >= v_over and v_at < v_before) then
    update public.shop_closings c set finished_at = v_at, finish_received_at = p_event.received_at where c.shop_id = p_event.shop_id and c.day = p_event.day;
  end if;
  return jsonb_build_object('first', v_before is null);
end;
$$;

-- The change that should be in the drawer when a day begins: what the last count of the day before left, and what was put
-- in or taken out since then, on days off.
--   amount          null: that day was not counted, nobody said what was left, or more was taken out than there was
--   day             the day it should come from; null before the first count ever
--   after_cash      cash taken after that count, so also in the drawer
--   moved           what was put in (or, below zero, taken out) since that day; amount has it already
--   counted_before  false only before the first count ever
create or replace function private.opening_float(p_shop_id smallint, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day date;
  k public.cash_counts;
  v_moved numeric;
  v_left numeric;
begin
  if not exists (select 1 from public.cash_counts x where x.shop_id = p_shop_id and x.day < p_day and x.voided_at is null) then
    return '{"amount": null, "day": null, "after_cash": null, "moved": null, "counted_before": false}'::jsonb;
  end if;
  v_day := private.drawer_day_before(p_shop_id, p_day);
  k := private.standing_cash_count(p_shop_id, v_day);
  if k.float_left is not null then
    v_moved := (select coalesce(sum(case m.direction when 'in' then m.amount else -m.amount end), 0)
                  from private.standing_cash_movements(p_shop_id, v_day + 1, p_day - 1) m);
  end if;
  -- Money of the next day, or taken while it was counted, may be in what that count left: then nobody can say.
  v_left := case when private.count_in_doubt(k) is null then k.float_left + v_moved end;
  return jsonb_build_object(
    'amount', case when v_left >= 0 then v_left end, 'moved', v_moved, 'day', v_day,
    'after_cash', case when k.id is not null then (
      select coalesce(sum(s.total_amount), 0) from public.sales s
       where s.shop_id = p_shop_id and s.payment_method = 'cash' and s.created_at > k.counted_at
         and s.created_at < private.start_of_business(v_day + 1)) end,
    'counted_before', true);
end;
$$;

-- One shop's evening: what each step already holds. No costs, no margins, no other shop. Only the owner is told which
-- waste looked odd, was confirmed or came late.
create or replace function private.closing_day(p_shop_id smallint, p_day date, p_owner boolean)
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
                     when p_day in (private.madrid_day(now()), private.business_day(now())) then cardinality(private.count_candidates(p_shop_id, p_day)) end,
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

-- Everything the closing screens need, as of one day.
create or replace function private.closing_info(p_shop_id smallint, p_day date, p_owner boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_previous date := private.previous_business_day(p_shop_id, p_day);
begin
  return jsonb_build_object(
    'today', p_day,
    'previous_day', v_previous,
    'opening_days_set', (select s.closed_weekdays is not null from public.shops s where s.id = p_shop_id),
    'days', jsonb_build_array(private.closing_day(p_shop_id, v_previous, p_owner), private.closing_day(p_shop_id, p_day, p_owner)),
    'count_candidates', to_jsonb(private.count_candidates(p_shop_id, p_day)),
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

-- The tills' poll: stock, switches and, for one shop, its closing. One function and not an overload: an open till page
-- still calls it without a shop, and gets what it always got.
drop function if exists public.till_snapshot();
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
  -- Neither may ever stop the stock: the till keeps the last ones it had.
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
  return public.inventory_snapshot() || jsonb_build_object('features', v_features)
         || case when p_shop_id is null then '{}'::jsonb else jsonb_build_object('closing', v_closing, 'server_time', now()) end;
end;
$$;

comment on function public.till_snapshot(smallint) is
  'inventory_snapshot() plus features (null if they cannot be read) and, for a till that says its shop, closing (null if it '
  'cannot be read) and server_time. The route decides who may ask for which shop.';

-- A shop's closing as of one day, for the owner.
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
  return private.closing_info(p_shop_id, p_day, true);
end;
$$;

comment on function public.closing_info(smallint, date) is
  'ClosingInfo of one shop as of p_day (today or up to 30 days ago), for the owner. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND.';

create or replace function public.closing_overview(p_day date)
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
  return jsonb_build_object('day', p_day, 'shops', (
    select coalesce(jsonb_agg(private.closing_day(s.id, p_day, true) || jsonb_build_object(
             'shop_id', s.id, 'opening', private.opening_on(s.id, p_day),
             'till_on', private.till_on(s.id, least(now(), (p_day + 1)::timestamp at time zone 'Europe/Madrid'))) order by s.id), '[]'::jsonb)
      from public.shops s where s.is_active));
end;
$$;

comment on function public.closing_overview(date) is
  'Every active shop''s evening of p_day, for the owner: {day, shops: [ClosingDay + shop_id, opening, till_on]}. Errors: INVALID_PAYLOAD.';

revoke all on all functions in schema private from public;
revoke all on function public.till_snapshot(smallint) from public, anon, authenticated;
revoke all on function public.closing_info(smallint, date) from public, anon, authenticated;
revoke all on function public.closing_overview(date) from public, anon, authenticated;
grant execute on function public.till_snapshot(smallint) to service_role;
grant execute on function public.closing_info(smallint, date) to service_role;
grant execute on function public.closing_overview(date) to service_role;

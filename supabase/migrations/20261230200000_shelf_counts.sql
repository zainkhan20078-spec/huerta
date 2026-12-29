-- =============================================================================
-- Shelf counts from a tablet's queue: private.apply_counts, for submit_till_event; what the owner sees of
-- them, and taking them back. Re-runnable.
-- =============================================================================

-- "¿Seguro?" for a count: countQuestion() in src/lib/closing/questions.ts is the same rule, and
-- tests/fixtures/question-cases.ts holds the cases of both. p_most: the most there can be, which is the record plus
-- the crates left there without a price yet. p_before: it was counted there before; a first count is an opening
-- balance, and the shelf may hold what nobody ever recorded.
create or replace function private.count_is_odd(p_counted bigint, p_most bigint, p_known boolean, p_before boolean, p_till_on boolean, p_case bigint)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select case
           -- Where the scale sells, only more than can be there is odd. "Nada" never is.
           when not p_till_on or not p_known then
             p_counted > greatest(p_most, 0) + case when p_before then p_case / 4.0 else 10 * p_case end
             or (p_till_on and p_counted = 0 and p_most >= 2 * p_case)
           when p_counted > p_most and not p_before then p_counted > greatest(p_most, 0) + 10 * p_case
           else abs(p_counted - p_most) > p_case and abs(p_counted - p_most) * 2 > abs(p_most)
         end
$$;

-- What the ledger has of a product in a shop up to a moment, without one count's own rows.
create or replace function private.record_at(p_shop_id smallint, p_product_id uuid, p_at timestamptz, p_without uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(coalesce(l.grams_delta, l.units_delta)), 0)::bigint
    from public.inventory_ledger l
   where l.shop_id = p_shop_id and l.product_id = p_product_id and coalesce(l.happened_at, l.created_at) <= p_at
     and (p_without is null or l.movement_type <> 'count' or l.reference_id is distinct from p_without)
$$;

-- Crates that were at a shop at a moment and whose price was not published yet: on the shelf, not in the record.
create or replace function private.unpriced_at(p_shop_id smallint, p_product_id uuid, p_at timestamptz)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.confirmed_crates * coalesce(l.weight_per_crate_grams, l.units_per_case)), 0)::bigint
    from public.unloading_events e
    join public.invoice_lines l on l.id = e.invoice_line_id
   where e.shop_id = p_shop_id and l.product_id = p_product_id and e.created_at <= p_at
     and (e.posted_to_ledger_at is null or e.posted_to_ledger_at > p_at)
$$;

-- The first day an entry's writer may still write for: what submit_till_event asks of the entry's own day, for the days
-- and times inside it.
create or replace function private.first_day_of(p_event public.till_events)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_event.actor = 'owner' then private.madrid_day(p_event.occurred_at) - 30
              else private.previous_business_day(p_event.shop_id, private.madrid_day(p_event.occurred_at)) end
$$;

-- Payload (CountsPayloadSchema, src/lib/closing/events.ts): {context: closing | anytime, list?: [product ids shown], items: [{id,
-- product_id, counted_at, grams | units, quarters?, answers?: {far_off: 'yes'}}]}. Every count is stored: one that looks odd is
-- marked (stock_counts.doubtful) and must not keep the others waiting. The tablet is never told of the mark.
create or replace function private.apply_counts(p_event public.till_events)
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
  v_at timestamptz;
  v_quantity bigint;
  v_basis jsonb;
  v_till_on boolean;
  v_closing boolean := p_event.payload ->> 'context' = 'closing';
  v_first_day date := private.first_day_of(p_event);
  v_list uuid[];
  v_out jsonb := '[]';
begin
  if coalesce(p_event.payload ->> 'context', '') not in ('closing', 'anytime') then
    perform private.invalid_payload('context debe ser closing o anytime');
  end if;
  perform private.jsonb_array_len(p_event.payload -> 'items', 'items', 1, 500);
  -- Before reading any stock: what follows must not move under our feet.
  perform private.lock_shop_stock(array[p_event.shop_id]);
  -- Once for the whole list: whether the stock was known when it was counted.
  select coalesce(jsonb_object_agg(b.product_id, b.basis), '{}'::jsonb) into v_basis
    from private.stock_basis(p_event.occurred_at) b where b.shop_id = p_event.shop_id;

  for v_item, v_label in
    select e.value, format('items[%s]', e.ordinality - 1) from jsonb_array_elements(p_event.payload -> 'items') with ordinality as e (value, ordinality)
  loop
    perform private.jsonb_require_object(v_item, v_label);
    select p.* into v_product from public.products p where p.id = private.jsonb_uuid(v_item -> 'product_id', v_label || '.product_id');
    if not found then
      raise exception 'UNKNOWN_PRODUCT' using detail = v_label, errcode = 'P0001';
    end if;
    v_at := least(private.jsonb_text(v_item -> 'counted_at', v_label || '.counted_at', 40, true)::timestamptz + p_event.clock_offset, now());
    if private.madrid_day(v_at) < v_first_day then
      raise exception 'ENTRY_DAY_NOT_ALLOWED' using detail = format('%s: contado el %s', v_label, private.madrid_day(v_at)), errcode = 'P0001';
    end if;
    v_till_on := private.till_on(p_event.shop_id, v_at);
    v_quantity := case v_product.sold_by when 'unit' then private.jsonb_int(v_item -> 'units', v_label || '.units', 0, 100000)
                                         else private.jsonb_int(v_item -> 'grams', v_label || '.grams', 0, 5000000) end;

    if not private.post_count(
      private.jsonb_uuid(v_item -> 'id', v_label || '.id'), p_event.event_id, p_event.shop_id, v_product.id, v_at,
      case when v_closing then p_event.day end,
      case when v_product.sold_by = 'weight' then v_quantity end,
      case when v_product.sold_by = 'unit' then v_quantity::integer end,
      private.jsonb_int(v_item -> 'quarters', v_label || '.quarters', 0, 400, false)::smallint,
      private.count_is_odd(
        v_quantity,
        private.record_at(p_event.shop_id, v_product.id, v_at, null) + private.unpriced_at(p_event.shop_id, v_product.id, v_at),
        -- Never recorded there: none with the till on, unknown on a scale.
        coalesce(v_basis ->> v_product.id::text, case when v_till_on then 'current' else 'none' end) = 'current',
        exists (select 1 from public.stock_counts c where c.shop_id = p_event.shop_id and c.product_id = v_product.id and c.voided_at is null and c.counted_at <= v_at),
        v_till_on,
        private.case_size(v_product))) then
      -- Another count has this id: not stored, so never answered as if it were.
      raise exception 'EVENT_ID_CONFLICT' using detail = format('%s.id ya es de otro recuento', v_label), errcode = 'P0001';
    end if;
    v_out := v_out || jsonb_build_object('product_id', v_product.id);
  end loop;

  -- The list of the evening is the one the first count was made from: it never refills.
  if v_closing and jsonb_typeof(p_event.payload -> 'list') = 'array' then
    select array_agg(x::uuid order by n) into v_list from jsonb_array_elements_text(p_event.payload -> 'list') with ordinality as e (x, n);
    insert into public.shop_closings as c (shop_id, day, count_list) values (p_event.shop_id, p_event.day, v_list)
    on conflict (shop_id, day) do update set count_list = coalesce(c.count_list, excluded.count_list);
  end if;
  return jsonb_build_object('counted', v_out);
end;
$$;

-- "Qué queda": at most p_max products. Negative records first; then what the shop received in the last
-- 14 days, by its value since the last count, if that count is 3 or more opening days old. A product never
-- counted qualifies, by all it received in those 14 days. Same data, same list.
create or replace function private.count_candidates(p_shop_id smallint, p_day date, p_max integer default 8)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with third as (
    -- The third opening day back from p_day: what was last counted before it was counted three or more ago. Asked once, and
    -- not for every product and every day since its count: this is in each poll of a tablet.
    select min(x.day) as day
      from (select g.day::date as day from generate_series(p_day::timestamp, (p_day - 60)::timestamp, interval '-1 day') as g (day)
             where not private.shop_closed_on(p_shop_id, g.day::date)
             order by g.day desc
             limit 3) x
    having count(*) = 3
  ),
  last as (
    select distinct on (c.product_id) c.product_id, c.counted_at
      from public.stock_counts c
     where c.shop_id = p_shop_id and c.voided_at is null
     order by c.product_id, c.counted_at desc, c.seq desc
  ),
  received as (
    select l.product_id,
           sum(e.confirmed_crates * coalesce(l.weight_per_crate_grams * private.true_cost(l.cost_per_kg, coalesce(l.iva_percent, 4::smallint)) / 1000,
                                             l.units_per_case * private.true_cost(l.cost_per_unit, coalesce(l.iva_percent, 4::smallint)))) as value
      from public.unloading_events e
      join public.invoice_lines l on l.id = e.invoice_line_id
      left join last k on k.product_id = l.product_id
     where e.shop_id = p_shop_id
       and e.created_at >= ((p_day - 13)::timestamp at time zone 'Europe/Madrid')
       and e.created_at > coalesce(k.counted_at, '-infinity')
     group by l.product_id
  ),
  ranked as (
    select p.id,
           case when coalesce(s.grams, s.units) < 0 then 0 else 1 end as grp,
           case when coalesce(s.grams, s.units) < 0 then coalesce(s.grams, s.units)::numeric / private.case_size(p) else -r.value end as weight
      from public.products p
      left join public.stock_levels s on s.shop_id = p_shop_id and s.product_id = p.id
      left join received r on r.product_id = p.id
      left join last k on k.product_id = p.id
     where p.is_active
       and (coalesce(s.grams, s.units) < 0
            or (r.value > 0 and (k.counted_at is null or private.madrid_day(k.counted_at) < (select t.day from third t))))
     order by 2, 3, p.id
     limit p_max
  )
  select coalesce(array_agg(x.id order by x.grp, x.weight, x.id), '{}') from ranked x
$$;

-- Every count of some days, for the owner. Nothing here is stored: it is worked out at every look, because sales that
-- arrive later, or a scale's products typed the next day, change what was there before the count.
--   difference  counted less recorded; null unless that day's opening and sales are known, product by product
--   most        the most there could be then: the record plus crates without a price
create or replace function public.day_counts(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 30 then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to, 31 días como máximo)');
  end if;
  return (
    with counts as (
      select c.*, coalesce(c.closing_day, private.madrid_day(c.counted_at)) as day
        from public.stock_counts c
       where coalesce(c.closing_day, private.madrid_day(c.counted_at)) between p_from and p_to
    ),
    opening as materialized (
      select d.day, b.shop_id, b.product_id, b.basis
        from (select distinct k.day from counts k) d
       cross join lateral private.stock_basis(d.day::timestamp at time zone 'Europe/Madrid') b
    ),
    sales as materialized (
      select s.shop_id, s.day, s.state in ('detail', 'not_yet', 'closed') and not s.part_day as known from private.shop_days(p_from, p_to) s
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'count_id', c.id, 'shop_id', c.shop_id, 'product_id', c.product_id, 'day', c.day,
             'counted_at', c.counted_at, 'received_at', coalesce(e.received_at, c.created_at),
             'grams', c.grams, 'units', c.units, 'quarters', c.quarters,
             'difference', case when s.known
                                 -- Never recorded there before: with the till on there was none.
                                 and coalesce(o.basis, case when private.till_on(c.shop_id, c.counted_at) then 'current' end, 'none') = 'current'
                                 and not exists (select 1 from public.shop_stock_restarts r where r.shop_id = c.shop_id and r.day = c.day)
                                then coalesce(c.grams, c.units) - r.record end,
             'most', r.record + private.unpriced_at(c.shop_id, c.product_id, c.counted_at),
             'first', not exists (select 1 from public.stock_counts x where x.shop_id = c.shop_id and x.product_id = c.product_id
                                     and x.voided_at is null and (x.counted_at, x.seq) < (c.counted_at, c.seq)),
             'doubtful', c.doubtful,
             'asked', coalesce((select bool_or(i.value #>> '{answers,far_off}' = 'yes')
                                  from jsonb_array_elements(e.payload -> 'items') i where i.value ->> 'id' = c.id::text), false),
             'late', coalesce(e.late, false),
             'voided_at', c.voided_at) order by c.counted_at, c.seq), '[]'::jsonb)
      from counts c
     cross join lateral (select private.record_at(c.shop_id, c.product_id, c.counted_at, c.id) as record) r
      left join public.till_events e on e.event_id = c.event_id
      left join opening o on o.day = c.day and o.shop_id = c.shop_id and o.product_id = c.product_id
      left join sales s on s.day = c.day and s.shop_id = c.shop_id);
end;
$$;

comment on function public.day_counts(date, date) is
  'Shelf counts of p_from to p_to by the day they belong to, undone ones included: {count_id, shop_id, product_id, day, counted_at, '
  'received_at, grams | units, quarters, difference, most, first, doubtful, asked, late, voided_at}. For the owner. At most 31 days. '
  'Errors: INVALID_PAYLOAD.';

-- Takes counts back, together: undoing only the last answer would bring back an earlier "Nada".
create or replace function public.void_stock_counts(p_count_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_voided integer := 0;
  v_already integer := 0;
begin
  if p_count_ids is null or cardinality(p_count_ids) not between 1 and 500 then
    perform private.invalid_payload('p_count_ids: entre 1 y 500 recuentos');
  end if;
  -- Every shop's lock before the first row (docs/DATABASE.md, "Locking").
  perform private.lock_shop_stock(array(select distinct c.shop_id from public.stock_counts c where c.id = any (p_count_ids)));
  foreach v_id in array array(select distinct x from unnest(p_count_ids) x order by x) loop
    if private.void_count(v_id) then
      v_voided := v_voided + 1;
    else
      v_already := v_already + 1;
    end if;
  end loop;
  return jsonb_build_object('voided', v_voided, 'already_voided', v_already);
end;
$$;

comment on function public.void_stock_counts(uuid[]) is
  'Takes shelf counts back; both the count and its undoing stay visible. Returns {voided, already_voided}. For the owner. '
  'Errors: INVALID_PAYLOAD, COUNT_NOT_FOUND.';

revoke all on all functions in schema private from public;
revoke all on function public.day_counts(date, date) from public, anon, authenticated;
revoke all on function public.void_stock_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.day_counts(date, date) to service_role;
grant execute on function public.void_stock_counts(uuid[]) to service_role;

-- =============================================================================
-- A shelf count put right the same evening is no odd count: "Nada" and then 10 kg was judged against the "Nada", and the owner
-- read a false "Sin confirmar" with "at most 0". What a closing counts is judged against the record without that closing's own
-- counts. The two functions are those of 20261230200000 but for that. Re-runnable.
-- =============================================================================

-- What the ledger has of a product in a shop up to a moment, without anything the counts of one closing wrote.
create or replace function private.record_before_closing(p_shop_id smallint, p_product_id uuid, p_at timestamptz, p_closing_day date)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select private.record_at(p_shop_id, p_product_id, p_at, null) - coalesce((
    select sum(coalesce(l.grams_delta, l.units_delta))
      from public.inventory_ledger l
      join public.stock_counts k on k.id = l.reference_id and k.closing_day = p_closing_day
     where l.shop_id = p_shop_id and l.product_id = p_product_id and l.movement_type = 'count' and coalesce(l.happened_at, l.created_at) <= p_at), 0)::bigint
$$;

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
  v_first timestamptz;
  v_basis_before jsonb;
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

  -- A correction is judged as the first answer was: whether the stock was known, as it was before anybody counted this evening.
  if v_closing then
    select min(c.counted_at) into v_first from public.stock_counts c where c.shop_id = p_event.shop_id and c.closing_day = p_event.day and c.voided_at is null;
    if v_first is not null then
      select coalesce(jsonb_object_agg(b.product_id, b.basis), '{}'::jsonb) into v_basis_before
        from private.stock_basis(least(v_first, p_event.occurred_at) - interval '1 microsecond') b
       where b.shop_id = p_event.shop_id
         and b.product_id in (select c.product_id from public.stock_counts c where c.shop_id = p_event.shop_id and c.closing_day = p_event.day and c.voided_at is null);
      v_basis := v_basis || v_basis_before;
    end if;
  end if;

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
        private.record_before_closing(p_event.shop_id, v_product.id, v_at, case when v_closing then p_event.day end) + private.unpriced_at(p_event.shop_id, v_product.id, v_at),
        -- Never recorded there: none with the till on, unknown on a scale.
        coalesce(v_basis ->> v_product.id::text, case when v_till_on then 'current' else 'none' end) = 'current',
        exists (select 1 from public.stock_counts c where c.shop_id = p_event.shop_id and c.product_id = v_product.id and c.voided_at is null and c.counted_at <= v_at
                    and (not v_closing or c.closing_day is distinct from p_event.day)),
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

-- Crates that were at a shop at a moment and still have no price: what `most` adds to the record for the owner. Once
-- priced they are in the record at the hour they were unloaded, so unpriced_at() would count them a second time.
create or replace function private.unpriced_still(p_shop_id smallint, p_product_id uuid, p_at timestamptz)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.confirmed_crates * coalesce(l.weight_per_crate_grams, l.units_per_case)), 0)::bigint
    from public.unloading_events e
    join public.invoice_lines l on l.id = e.invoice_line_id
   where e.shop_id = p_shop_id and l.product_id = p_product_id and e.created_at <= p_at and e.posted_to_ledger_at is null
$$;

-- most: without the counts of the same closing. difference: against all of the record, so that those of an evening add up to
-- what they changed.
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
             'most', case when c.closing_day is null then r.record else private.record_before_closing(c.shop_id, c.product_id, c.counted_at, c.closing_day) end + private.unpriced_still(c.shop_id, c.product_id, c.counted_at),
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

revoke all on all functions in schema private from public;
revoke all on function public.day_counts(date, date) from public, anon, authenticated;
grant execute on function public.day_counts(date, date) to service_role;

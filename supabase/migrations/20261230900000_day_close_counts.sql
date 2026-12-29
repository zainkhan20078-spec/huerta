-- =============================================================================
-- The day close with shelf counts, goods by unit, scale totals and entries taken back. The released answer, with the same
-- keys and figures for a shop that uses none of it, plus:
--   days                     shop_day_sales() of the day: money and state of each shop, till and scale alike
--   products_sold            product_day_sales(): kilos and units
--   other_price_differences  unit lines and rows of a scale charged away from the published price
--   stock[].count_grams      what counts changed that day
--   stock[].units            the same columns for a product sold by unit; null for a weighed one
--   products[].sold_by
-- Re-runnable.
-- =============================================================================
create or replace function public.day_close(p_day date, p_report_time time default time '21:30')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
  v_reported timestamptz;
  v_result jsonb;
begin
  if p_day is null or p_report_time is null then
    perform private.invalid_payload('p_day y p_report_time son obligatorios');
  end if;

  v_start := p_day::timestamp at time zone 'Europe/Madrid';
  v_end := (p_day + 1)::timestamp at time zone 'Europe/Madrid';
  v_reported := (p_day + p_report_time) at time zone 'Europe/Madrid';

  -- One statement: every part of the answer reads the same snapshot.
  select jsonb_build_object(
    -- The nightly report's own functions, so its figures cannot differ.
    'sales', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.report_sales_by_product_shop(p_day) r),
    'daily', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.daily_shop_sales(p_day, p_day) r),
    'spoilage', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.daily_spoilage(p_day) r),
    'days', public.shop_day_sales(p_day, p_day),
    'products_sold', public.product_day_sales(p_day),
    -- Unit lines of the till and rows of the scale charged away from the published price: more than half a cent per
    -- operation, or 1 % when nobody knows how many there were. Weighed till lines stay in price_differences.
    'other_price_differences', (
      select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from (
        select 'till' as source, s.shop_id, si.product_id, null::bigint as grams, sum(si.units_sold)::integer as units,
               sum(si.line_total) as amount, sum(si.list_line_total) as list_amount, sum(si.line_total - si.list_line_total) as difference
          from public.sales s join public.sale_items si on si.sale_id = s.id
         where s.created_at >= v_start and s.created_at < v_end and si.line_total <> si.list_line_total
         group by s.shop_id, si.product_id
        union all
        select 'scale', x.shop_id, x.product_id, x.grams, x.units, x.amount, x.list_amount, x.amount - x.list_amount
          from (select b.shop_id, w.product_id, w.grams, w.units, w.amount, w.operations,
                       coalesce(round(w.grams * w.list_price_per_kg / 1000, 2), w.list_line_total) as list_amount
                  from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id join public.scale_report_rows w on w.report_id = r.id
                 where b.replaced_at is null and b.day_to = p_day) x
         where abs(x.amount - x.list_amount) > coalesce(0.005 * x.operations, 0.01 * x.list_amount)) d),
    'price_mismatches', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.daily_price_mismatches(p_day) r),
    'costed', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.daily_costed_sales(p_day, p_day) r),

    -- Off-list lines: what they took minus what the list price would have (line_total's rounding).
    'price_differences', (
      select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb)
        from (
          select s.shop_id, si.product_id, si.price_per_kg_snapshot as sold_price_per_kg, si.list_price_per_kg,
                 sum(si.line_total - round(si.grams_sold::numeric * si.list_price_per_kg / 1000, 2)) as difference
            from public.sales s
            join public.sale_items si on si.sale_id = s.id
           where s.created_at >= v_start and s.created_at < v_end
             and si.price_per_kg_snapshot <> si.list_price_per_kg
           group by s.shop_id, si.product_id, si.price_per_kg_snapshot, si.list_price_per_kg
        ) d
    ),

    -- Holidays on which the shops close (a shop with no sales that day is closed, not missing).
    'closures', (
      select coalesce(jsonb_agg(ce.event_name order by ce.event_name), '[]'::jsonb)
        from public.calendar_events ce
       where ce.event_date = p_day and ce.shops_closed
    ),

    -- What the till headers say was paid, to check against the sale lines.
    'payments', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select s.shop_id, s.payment_method, count(*)::integer as tickets, sum(s.total_amount) as total
            from public.sales s
           where s.created_at >= v_start and s.created_at < v_end
           group by s.shop_id, s.payment_method
           order by s.shop_id, s.payment_method
        ) g
    ),

    -- Tickets of the day that reached the server after the closing report was built.
    'late_sales', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select s.shop_id,
                 count(*)::integer as tickets,
                 sum(s.total_amount) as total,
                 (count(*) filter (where s.received_at >= v_end))::integer as later_day_tickets
            from public.sales s
           where s.created_at >= v_start and s.created_at < v_end
             and s.received_at >= v_reported
           group by s.shop_id
           order by s.shop_id
        ) g
    ),

    -- The ledger's side: stock per shop x product. closing_grams is summed on its
    -- own, not derived from the other columns.
    'stock', (
      -- By when it happened. A ticket is dated as before; everything else says it itself (rows older than
      -- 20261229000100 do not: they happened when they were posted). Deliveries count when their price was
      -- published, as always, and so does the row with which a count takes a late delivery back. What a closing count
      -- wrote belongs to its closing's day also when it was made after midnight.
      -- A sale is never posted before it is made and received_at is when its ledger rows were written, so
      -- only the tickets made by the day's end and received since its start need dating:
      -- joining every later row to its ticket took seconds on a year of data.
      with moves as (
        select l.shop_id, l.product_id, null::public.movement_type as movement_type, sum(l.grams_delta) as grams_delta,
               sum(l.units_delta) as units_delta, v_start - interval '1 second' as happened_at
          from public.inventory_ledger l
         where l.created_at < v_start
         group by l.shop_id, l.product_id
        union all
        -- "offset 0" keeps ticket -> lines -> ledger row as index lookups, whatever the statistics say.
        select l.shop_id, l.product_id, l.movement_type, l.grams_delta, l.units_delta, s.created_at
          from public.sales s
          cross join lateral (select x.id from public.sale_items x where x.sale_id = s.id offset 0) si
          cross join lateral (
            select x.shop_id, x.product_id, x.movement_type, x.grams_delta, x.units_delta, x.created_at
              from public.inventory_ledger x
             where x.movement_type = 'sale' and x.reference_id = si.id
            offset 0) l
         where s.created_at < v_end and s.received_at >= v_start and l.created_at >= v_start
        union all
        -- Everything else posted since the day began, however late it came: all but the sale rows that have a ticket (just above).
        select l.shop_id, l.product_id, l.movement_type, l.grams_delta, l.units_delta, d.at
          from public.inventory_ledger l
          left join public.inventory_ledger c on l.movement_type = 'count' and c.id = l.corrects_id
          left join public.stock_counts k on l.movement_type = 'count' and k.id = l.reference_id
         cross join lateral (
           select case when l.movement_type = 'unloading' or c.movement_type = 'unloading' then l.created_at
                       else least(coalesce(l.happened_at, l.created_at), (k.closing_day + 1)::timestamp at time zone 'Europe/Madrid' - interval '1 microsecond') end as at) d
         where l.created_at >= v_start and d.at < v_end
           and (l.movement_type <> 'sale' or (select 1 from public.sale_items si where si.id = l.reference_id limit 1) is null)
      ),
      totals as (
        select m.shop_id,
               m.product_id,
               coalesce(sum(m.grams_delta) filter (where m.happened_at < v_start), 0)::bigint as opening_grams,
               coalesce(sum(m.grams_delta) filter (
                 where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'unloading'), 0)::bigint as received_grams,
               coalesce(sum(m.grams_delta) filter (
                 where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'transfer_in'), 0)::bigint as transfer_in_grams,
               coalesce(-sum(m.grams_delta) filter (
                 where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'transfer_out'), 0)::bigint as transfer_out_grams,
               coalesce(-sum(m.grams_delta) filter (
                 where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'sale'), 0)::bigint as sold_grams,
               coalesce(-sum(m.grams_delta) filter (
                 where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'spoilage'), 0)::bigint as waste_grams,
               coalesce(sum(m.grams_delta) filter (where m.happened_at < v_end), 0)::bigint as closing_grams,
               coalesce(sum(m.grams_delta) filter (
                 where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'count'), 0)::bigint as count_grams,
               -- The same columns for what is sold by unit: null for a weighed product.
               case when bool_or(m.units_delta is not null) then jsonb_build_object(
                 'opening', coalesce(sum(m.units_delta) filter (where m.happened_at < v_start), 0),
                 'received', coalesce(sum(m.units_delta) filter (where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'unloading'), 0),
                 'transfer_in', coalesce(sum(m.units_delta) filter (where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'transfer_in'), 0),
                 'transfer_out', coalesce(-sum(m.units_delta) filter (where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'transfer_out'), 0),
                 'sold', coalesce(-sum(m.units_delta) filter (where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'sale'), 0),
                 'waste', coalesce(-sum(m.units_delta) filter (where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'spoilage'), 0),
                 'count', coalesce(sum(m.units_delta) filter (where m.happened_at >= v_start and m.happened_at < v_end and m.movement_type = 'count'), 0),
                 'closing', coalesce(sum(m.units_delta) filter (where m.happened_at < v_end), 0)) end as units,
               bool_or(m.happened_at >= v_start and m.happened_at < v_end) as moved
          from moves m
         group by m.shop_id, m.product_id
      )
      select coalesce(jsonb_agg(to_jsonb(t) - 'moved'), '[]'::jsonb)
        from totals t
       where t.moved or t.opening_grams <> 0 or t.closing_grams <> 0 or coalesce((t.units ->> 'closing')::bigint, 0) <> 0
    ),

    -- Movements of any other kind, apart. Counts are here, too, as they always were (a restart is one), dated as above:
    -- whoever adds up count_grams leaves the kind 'count' out.
    'other_movements', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select m.shop_id, m.product_id, m.kind, sum(m.grams_delta)::bigint as grams
            from (select l.shop_id, l.product_id, l.movement_type::text as kind, l.grams_delta,
                         case when c.movement_type = 'unloading' then l.created_at
                              else least(coalesce(l.happened_at, l.created_at), (k.closing_day + 1)::timestamp at time zone 'Europe/Madrid' - interval '1 microsecond') end as at
                    from public.inventory_ledger l
                    left join public.inventory_ledger c on c.id = l.corrects_id
                    left join public.stock_counts k on k.id = l.reference_id
                   where l.created_at >= v_start and l.units_delta is null
                     and l.movement_type::text not in ('unloading', 'sale', 'transfer_in', 'transfer_out', 'spoilage')) m
           where m.at >= v_start and m.at < v_end
           group by m.shop_id, m.product_id, m.kind
        ) g
    ),

    -- Deliveries: what the unloading events posted on the day should have added,
    -- with the publish apportioning (DATABASE.md §2).
    'received_records', (
      with posted as (
        select e.shop_id,
               l.product_id,
               e.posted_to_ledger_at,
               e.confirmed_crates * l.units_per_case as units,
               floor(sum(e.confirmed_crates) over w * l.total_weight_grams / l.crates_bought::numeric)
             - floor((sum(e.confirmed_crates) over w - e.confirmed_crates) * l.total_weight_grams / l.crates_bought::numeric) as grams
          from public.unloading_events e
          join public.invoice_lines l on l.id = e.invoice_line_id
         where e.posted_to_ledger_at is not null
           and e.invoice_line_id in (
             select x.invoice_line_id
               from public.unloading_events x
              where x.posted_to_ledger_at >= v_start and x.posted_to_ledger_at < v_end)
        window w as (partition by e.invoice_line_id order by e.created_at, e.id)
      )
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select p.shop_id, p.product_id, coalesce(sum(p.grams), 0)::bigint as grams, sum(p.units)::bigint as units
            from posted p
           where p.posted_to_ledger_at >= v_start and p.posted_to_ledger_at < v_end
           group by p.shop_id, p.product_id
          having coalesce(sum(p.grams), sum(p.units)) <> 0
        ) g
    ),

    -- Transfers: what the approved requests of the day should have moved. Units are null for a weighed product.
    'transfer_records', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select x.shop_id, x.product_id, coalesce(sum(x.in_grams), 0)::bigint as in_grams, coalesce(sum(x.out_grams), 0)::bigint as out_grams,
                 sum(x.in_units)::bigint as in_units, sum(x.out_units)::bigint as out_units
            from (
              select t.to_shop_id as shop_id, t.product_id, t.grams_amount as in_grams, 0::bigint as out_grams,
                     t.units_amount as in_units, case when t.units_amount is not null then 0 end as out_units
                from public.stock_transfers t
               where t.status = 'approved' and t.resolved_at >= v_start and t.resolved_at < v_end
              union all
              select t.from_shop_id, t.product_id, 0::bigint, t.grams_amount, case when t.units_amount is not null then 0 end, t.units_amount
                from public.stock_transfers t
               where t.status = 'approved' and t.resolved_at >= v_start and t.resolved_at < v_end
            ) x
           group by x.shop_id, x.product_id
        ) g
    ),

    -- Crates left at a shop that were not in stock at the end of the day (prices
    -- not published yet). They explain stock that looks too low.
    'unpublished', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select e.shop_id, l.product_id, sum(e.confirmed_crates)::integer as crates
            from public.unloading_events e
            join public.invoice_lines l on l.id = e.invoice_line_id
           where e.created_at < v_end
             and (e.posted_to_ledger_at is null or e.posted_to_ledger_at >= v_end)
           group by e.shop_id, l.product_id
        ) g
    ),

    'products', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category_bracket', p.category_bracket, 'sold_by', p.sold_by,
                                                   'default_crate_weight_grams', p.default_crate_weight_grams)), '[]'::jsonb)
        from public.products p
    )
  )
  into v_result;

  return v_result;
end;
$$;

comment on function public.day_close(date, time) is
  'Everything /admin/cierre shows for one Madrid day, in one snapshot: the nightly report''s row sets, payments, the ledger per '
  'shop x product (opening, movements, counts, closing; each when it happened, a delivery when its price was published), what each '
  'shop sold at the till and on its scale, and the independent records it is checked against (deliveries, approved transfers). '
  'p_report_time is the Madrid time of the closing message, for late_sales. Errors: INVALID_PAYLOAD.';

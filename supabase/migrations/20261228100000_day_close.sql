-- =============================================================================
-- Day close (/admin/cierre): one read-only function, no table, column or data changes.
-- Re-runnable, and independent of any other new migration.
--
-- One rule to keep in mind: a 'sale' ledger row is dated by the time of the SALE
-- (sales.created_at), not by its own created_at. record_sale stamps the ledger
-- with the server time, so a sale made offline and synced later would otherwise
-- move stock on a day when nothing was sold. Every other movement happens when it
-- is posted, so its own created_at is the time it happened.
--
-- A sale is never posted before it is made (record_sale caps sold_at at now()),
-- so only rows posted since a day began can belong to another time than they say:
-- that is why only those are joined to their sale.
--
-- The function answers with ONE jsonb value on purpose: PostgREST cuts any set of
-- rows at max_rows (1000), and 500 products in 3 shops are 1500 rows.
-- =============================================================================

-- The part of each day's sales with a known cost, unrounded: the base of margin %
-- (src/lib/margin.ts), for the dashboard, the day close and the closing message.
create or replace function public.daily_costed_sales(p_from date, p_to date)
returns table (
  day date,
  shop_id smallint,
  cost_known_revenue numeric,
  margin numeric,
  lines_without_cost integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_from is null or p_to is null or p_from > p_to then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to)');
  end if;

  return query
  select (s.created_at at time zone 'Europe/Madrid')::date as day,
         s.shop_id,
         coalesce(sum(si.line_total) filter (where si.cost_per_kg_snapshot is not null), 0),
         coalesce(sum((si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * si.grams_sold / 1000), 0),
         (count(*) filter (where si.cost_per_kg_snapshot is null))::integer
    from public.sales s
    join public.sale_items si on si.sale_id = s.id
   where s.created_at >= (p_from::timestamp at time zone 'Europe/Madrid')
     and s.created_at < ((p_to + 1)::timestamp at time zone 'Europe/Madrid')
   group by 1, 2
   order by 1, 2;
end;
$$;

comment on function public.daily_costed_sales(date, date) is
  'Per Madrid day and shop: the takings of the lines with a known cost, their unrounded margin and the number of lines '
  'without a cost. Errors: INVALID_PAYLOAD.';

revoke all on function public.daily_costed_sales(date, date) from public, anon, authenticated;
grant execute on function public.daily_costed_sales(date, date) to service_role;

-- day_close ---------------------------------------------------------------------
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
      -- A sale counts when it was made, everything else when it was posted. A sale is never
      -- posted before it is made and received_at is when its ledger rows were written, so
      -- only the tickets made by the day's end and received since its start need dating:
      -- joining every later row to its ticket took seconds on a year of data.
      with moves as (
        select l.shop_id, l.product_id, null::public.movement_type as movement_type, sum(l.grams_delta) as grams_delta,
               v_start - interval '1 second' as happened_at
          from public.inventory_ledger l
         where l.created_at < v_start
         group by l.shop_id, l.product_id
        union all
        -- "offset 0" keeps ticket -> lines -> ledger row as index lookups, whatever the statistics say.
        select l.shop_id, l.product_id, l.movement_type, l.grams_delta, s.created_at
          from public.sales s
          cross join lateral (select x.id from public.sale_items x where x.sale_id = s.id offset 0) si
          cross join lateral (
            select x.shop_id, x.product_id, x.movement_type, x.grams_delta, x.created_at
              from public.inventory_ledger x
             where x.movement_type = 'sale' and x.reference_id = si.id
            offset 0) l
         where s.created_at < v_end and s.received_at >= v_start and l.created_at >= v_start
        union all
        -- Posted on the day: everything but the sale rows that have a ticket (just above).
        select l.shop_id, l.product_id, l.movement_type, l.grams_delta, l.created_at
          from public.inventory_ledger l
         where l.created_at >= v_start and l.created_at < v_end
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
               bool_or(m.happened_at >= v_start and m.happened_at < v_end) as moved
          from moves m
         group by m.shop_id, m.product_id
      )
      select coalesce(jsonb_agg(to_jsonb(t) - 'moved'), '[]'::jsonb)
        from totals t
       where t.moved or t.opening_grams <> 0 or t.closing_grams <> 0
    ),

    -- Movements of a kind this function has no column for (a later migration may add
    -- one, e.g. a shelf count): listed apart, never folded in or left out.
    'other_movements', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select l.shop_id, l.product_id, l.movement_type::text as kind, sum(l.grams_delta)::bigint as grams
            from public.inventory_ledger l
           where l.created_at >= v_start and l.created_at < v_end
             and l.movement_type::text not in ('unloading', 'sale', 'transfer_in', 'transfer_out', 'spoilage')
           group by l.shop_id, l.product_id, l.movement_type
        ) g
    ),

    -- Deliveries: what the unloading events posted on the day should have added,
    -- with the publish apportioning (DATABASE.md §2).
    'received_records', (
      with posted as (
        select e.shop_id,
               l.product_id,
               e.posted_to_ledger_at,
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
          select p.shop_id, p.product_id, sum(p.grams)::bigint as grams
            from posted p
           where p.posted_to_ledger_at >= v_start and p.posted_to_ledger_at < v_end
           group by p.shop_id, p.product_id
          having sum(p.grams) <> 0
        ) g
    ),

    -- Transfers: what the approved requests of the day should have moved.
    'transfer_records', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
        from (
          select x.shop_id, x.product_id, sum(x.in_grams)::bigint as in_grams, sum(x.out_grams)::bigint as out_grams
            from (
              select t.to_shop_id as shop_id, t.product_id, t.grams_amount as in_grams, 0::bigint as out_grams
                from public.stock_transfers t
               where t.status = 'approved' and t.resolved_at >= v_start and t.resolved_at < v_end
              union all
              select t.from_shop_id, t.product_id, 0::bigint, t.grams_amount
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
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category_bracket', p.category_bracket,
                                                   'default_crate_weight_grams', p.default_crate_weight_grams)), '[]'::jsonb)
        from public.products p
    )
  )
  into v_result;

  return v_result;
end;
$$;

comment on function public.day_close(date, time) is
  'Everything /admin/cierre shows for one Madrid day, in one snapshot: the nightly report''s row sets, payments, '
  'the ledger per shop x product (opening, movements, closing; a sale counts at the time of the sale), movements of '
  'any other kind apart, and the independent records it is checked against (deliveries, approved transfers). '
  'p_report_time is the Madrid time of the closing message, for late_sales. Errors: INVALID_PAYLOAD.';

revoke all on function public.day_close(date, time) from public, anon, authenticated;
grant execute on function public.day_close(date, time) to service_role;


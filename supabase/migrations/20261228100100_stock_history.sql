-- =============================================================================
-- Stock history for the buying screen (/admin/compra): stock per shop x product now
-- and day by day, so the screen can say when a shop had none left. One read-only
-- function: no table, column or data changes. Re-runnable, and independent of any
-- other new migration.
--
-- A 'sale' ledger row is dated by the time of the sale, as in day_close
-- (20261228100000). One jsonb value, so PostgREST's row cap does not apply.
-- =============================================================================

-- stock_history -----------------------------------------------------------------
create or replace function public.stock_history(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 61 then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to, 62 días como máximo)');
  end if;

  v_start := p_from::timestamp at time zone 'Europe/Madrid';
  v_end := (p_to + 1)::timestamp at time zone 'Europe/Madrid';

  -- A sale counts when it was made (as in day_close): the only ledger rows posted since
  -- p_from that need dating are those of tickets received since then.
  return (
    with late as (
      -- "offset 0" keeps ticket -> lines -> ledger row as index lookups, whatever the statistics say.
      select l.shop_id, l.product_id, l.movement_type, l.grams_delta, s.created_at as happened_at
        from public.sales s
        cross join lateral (select x.id from public.sale_items x where x.sale_id = s.id offset 0) si
        cross join lateral (
          select x.shop_id, x.product_id, x.movement_type, x.grams_delta, x.created_at
            from public.inventory_ledger x
           where x.movement_type = 'sale' and x.reference_id = si.id
          offset 0) l
       where s.created_at < v_end and s.received_at >= v_start and l.created_at >= v_start
    ),
    -- Movements dated in [p_from, p_to].
    ranged as (
      select * from late where late.happened_at >= v_start
      union all
      select l.shop_id, l.product_id, l.movement_type, l.grams_delta, l.created_at
        from public.inventory_ledger l
       where l.created_at >= v_start and l.created_at < v_end
         and (l.movement_type <> 'sale' or (select 1 from public.sale_items si where si.id = l.reference_id limit 1) is null)
    )
    select jsonb_build_object(
      -- Stock right now.
      'current', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select l.shop_id, l.product_id, sum(l.grams_delta)::bigint as grams
                  from public.inventory_ledger l group by l.shop_id, l.product_id) g
      ),
      -- Stock at the start of p_from: what was posted before it, and earlier sales that arrived later.
      'opening', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select m.shop_id, m.product_id, sum(m.grams_delta)::bigint as grams
                  from (select l.shop_id, l.product_id, l.grams_delta from public.inventory_ledger l where l.created_at < v_start
                        union all
                        select shop_id, product_id, grams_delta from late where late.happened_at < v_start) m
                 group by m.shop_id, m.product_id) g
      ),
      -- Days with movement in [p_from, p_to].
      'days', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select m.shop_id,
                       m.product_id,
                       (m.happened_at at time zone 'Europe/Madrid')::date as day,
                       sum(m.grams_delta)::bigint as net_grams,
                       coalesce(-sum(m.grams_delta) filter (where m.movement_type = 'sale'), 0)::bigint as sold_grams
                  from ranged m
                 group by m.shop_id, m.product_id, 3) g
      ),
      -- Crates unloaded and still not in stock.
      'unpublished', (
        select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
          from (select e.shop_id, l.product_id, sum(e.confirmed_crates)::integer as crates
                  from public.unloading_events e
                  join public.invoice_lines l on l.id = e.invoice_line_id
                 where e.posted_to_ledger_at is null
                 group by e.shop_id, l.product_id) g
      )
    )
  );
end;
$$;

comment on function public.stock_history(date, date) is
  'Stock per shop x product for the buying screen: now, at the start of p_from, the net and sold grams of each '
  'Madrid day of [p_from, p_to] that had movement (a sale counts at the time of the sale), and the crates not yet '
  'published. Errors: INVALID_PAYLOAD.';

revoke all on function public.stock_history(date, date) from public, anon, authenticated;
grant execute on function public.stock_history(date, date) to service_role;

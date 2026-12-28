-- =============================================================================
-- When a shop's recorded stock can be shown as current stock: every opening day
-- since the product's first delivery needs sales per product (agreed rule R2;
-- shelf counts, when they exist, will restart it). Without that, the ledger still
-- holds goods that may have been sold without a record. Read-only, re-runnable,
-- and independent of any other new migration.
-- =============================================================================

-- A day the shop does not open. Holidays today; a later migration may add weekly
-- closing days by replacing this function alone.
create or replace function private.shop_closed_on(p_shop_id smallint, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.calendar_events ce where ce.event_date = p_day and ce.shops_closed)
$$;

comment on function private.shop_closed_on(smallint, date) is
  'True when the shop does not open on that Madrid day (holidays of calendar_events).';

revoke all on function private.shop_closed_on(smallint, date) from public;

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
    with since as (
      -- "Its first delivery": the first unloading or transfer in, else the first movement.
      select l.shop_id,
             l.product_id,
             (coalesce(min(l.created_at) filter (where l.movement_type in ('unloading', 'transfer_in')), min(l.created_at))
               at time zone 'Europe/Madrid')::date as day
        from public.inventory_ledger l
       group by l.shop_id, l.product_id
    ),
    shop_start as (
      select shop_id, min(day) as day from since group by shop_id
    ),
    -- Opening days with no till ticket, from the shop's first delivery to p_day.
    gaps as (
      select st.shop_id, st.day + n as day
        from shop_start st
        cross join lateral generate_series(0, p_day - st.day) as n
       where not private.shop_closed_on(st.shop_id, st.day + n)
         -- A scalar lookup by index, not NOT EXISTS: the planner turns that into an anti join
         -- over every sale of the shop, which takes seconds on a year of data.
         and (select 1 from public.sales s
               where s.shop_id = st.shop_id
                 and s.created_at >= (st.day + n)::timestamp at time zone 'Europe/Madrid'
                 and s.created_at < (st.day + n + 1)::timestamp at time zone 'Europe/Madrid'
               limit 1) is null
    )
    select jsonb_build_object(
      'shops', (
        select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
          from (select st.shop_id,
                       (select max(g.day) from gaps g where g.shop_id = st.shop_id and g.day < p_day) as gap_before,
                       exists (select 1 from gaps g where g.shop_id = st.shop_id and g.day = p_day) as gap_on_day
                  from shop_start st) x
      ),
      'since', (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from since d)
    )
  );
end;
$$;

comment on function public.stock_currency(date) is
  'For each shop, the last opening day before p_day without sales per product, and whether p_day itself is one; and '
  'per shop x product the day of its first delivery. The stock of a product in a shop is current only if no such gap '
  'lies on or after that day (src/lib/stock-currency.ts). Errors: INVALID_PAYLOAD.';

revoke all on function public.stock_currency(date) from public, anon, authenticated;
grant execute on function public.stock_currency(date) to service_role;

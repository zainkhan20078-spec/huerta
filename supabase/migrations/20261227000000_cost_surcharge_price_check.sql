-- =============================================================================
-- True cost of goods and list-price check on every sale line. Re-runnable.
--
-- 1. The shops are under recargo de equivalencia and sell 4 % IVA produce, so
--    what a kilo costs them is the invoice price × 1.045 (4 % IVA + 0,5 %
--    recargo). invoice_lines.cost_per_kg stays as printed (ex tax);
--    sale_items.cost_per_kg_snapshot now holds the tax-inclusive cost.
--    NOT handled: products at 10 % IVA (1,4 % recargo).
-- 2. record_sale accepts the till's price (an offline till may sell at an older
--    one), so each line also records the list price at insert time and
--    daily_price_mismatches() lets the owner see the differences.
--
-- Both are filled by one BEFORE INSERT trigger, so record_sale is unchanged and
-- an idempotent replay (which inserts nothing) keeps the first figures. Rows
-- recorded before this migration are NOT rewritten: their cost stays ex tax and
-- their list price null.
-- =============================================================================

-- Must agree with COST_SURCHARGE_PERCENT / trueCostPerKg() in src/lib/money.ts
-- (tests/sql/true-cost.test.ts).
create or replace function private.true_cost_per_kg(p_cost_per_kg numeric)
returns numeric
language sql
immutable
security definer
set search_path = ''
as $$
  select round(p_cost_per_kg * 1.045, 4)
$$;

comment on function private.true_cost_per_kg(numeric) is
  'Invoice cost €/kg (ex tax) -> cost with 4 % IVA + 0,5 % recargo de equivalencia, 4 decimals.';

alter table public.sale_items add column if not exists list_price_per_kg numeric(10, 2);

comment on column public.sale_items.cost_per_kg_snapshot is
  'Latest published invoice cost at sale time plus IVA + recargo (private.true_cost_per_kg); null if the product was never '
  'costed. Rows recorded before 20261227000000 hold the ex-tax cost.';
comment on column public.sale_items.list_price_per_kg is
  'products.current_retail_price_per_kg when the line was inserted (server time, not the time of an offline sale). '
  'Null when the product had no price (0) and on rows recorded before 20261227000000.';

create or replace function private.sale_items_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.cost_per_kg_snapshot := private.true_cost_per_kg(new.cost_per_kg_snapshot);
  select nullif(p.current_retail_price_per_kg, 0)
    into new.list_price_per_kg
    from public.products p
   where p.id = new.product_id;
  return new;
end;
$$;

create or replace trigger sale_items_snapshot
  before insert on public.sale_items
  for each row execute function private.sale_items_snapshot();

revoke all on function private.true_cost_per_kg(numeric) from public;
revoke all on function private.sale_items_snapshot() from public;

-- daily_price_mismatches --------------------------------------------------------
create or replace function public.daily_price_mismatches(p_day date)
returns table (
  shop_id smallint,
  product_id uuid,
  product_name text,
  sold_price_per_kg numeric,
  list_price_per_kg numeric,
  lines integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_day is null then
    perform private.invalid_payload('p_day es obligatorio');
  end if;

  return query
  select s.shop_id,
         p.id,
         p.name,
         si.price_per_kg_snapshot,
         si.list_price_per_kg,
         count(*)::integer
    from public.sales s
    join public.sale_items si on si.sale_id = s.id
    join public.products p on p.id = si.product_id
   where s.created_at >= (p_day::timestamp at time zone 'Europe/Madrid')
     and s.created_at < ((p_day + 1)::timestamp at time zone 'Europe/Madrid')
     -- A null list price compares as unknown: never a mismatch.
     and si.price_per_kg_snapshot <> si.list_price_per_kg
   group by s.shop_id, p.id, p.name, si.price_per_kg_snapshot, si.list_price_per_kg
   order by s.shop_id, p.name, si.price_per_kg_snapshot, si.list_price_per_kg;
end;
$$;

comment on function public.daily_price_mismatches(date) is
  'Sale lines of one Madrid day charged at another price than the list price recorded with them, grouped by shop x product '
  'x both prices. Errors: INVALID_PAYLOAD.';

revoke all on function public.daily_price_mismatches(date) from public, anon, authenticated;
grant execute on function public.daily_price_mismatches(date) to service_role;

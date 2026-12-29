-- =============================================================================
-- Products sold by unit, IVA and recargo per product, offers, price history, and the
-- sale function that understands all of it. Re-runnable.
--
-- Rule for every table: what does not apply to a product is NULL, never 0. A product
-- is sold by weight or by unit for good once it has been published (products_guard).
-- Objects created by an earlier migration keep their return type and columns: re-running
-- that migration must still work (tests/sql/migration.test.ts).
-- =============================================================================

-- 1. Tax: the pairs live here and in src/lib/money.ts, checked against each other ---------
create or replace function private.tax_per_mille(p_iva_percent smallint)
returns integer
language sql
immutable
security definer
set search_path = ''
as $$
  -- IVA + recargo de equivalencia: 4 + 0,5 · 10 + 1,4 · 21 + 5,2
  select case p_iva_percent when 4 then 45 when 10 then 114 when 21 then 262 end
$$;

create or replace function private.true_cost(p_cost numeric, p_iva_percent smallint)
returns numeric
language sql
immutable
security definer
set search_path = ''
as $$
  select round(p_cost * (1000 + private.tax_per_mille(p_iva_percent)) / 1000, 4)
$$;

-- 2. Products ----------------------------------------------------------------------------
alter table public.products
  add column if not exists sold_by text not null default 'weight',
  add column if not exists iva_percent smallint not null default 4,
  add column if not exists units_per_case integer,
  add column if not exists min_units integer,
  add column if not exists unit_price numeric(10, 2),
  add column if not exists offer_units smallint,
  add column if not exists offer_price numeric(10, 2);

alter table public.products drop constraint if exists products_sold_by_check;
alter table public.products add constraint products_sold_by_check check (sold_by in ('weight', 'unit'));
alter table public.products drop constraint if exists products_iva_percent_check;
alter table public.products add constraint products_iva_percent_check check (iva_percent in (4, 10, 21));
alter table public.products drop constraint if exists products_unit_fields_check;
alter table public.products add constraint products_unit_fields_check check (
  case sold_by
    when 'weight' then num_nonnulls(units_per_case, min_units, unit_price, offer_units, offer_price) = 0
    else current_retail_price_per_kg = 0
         and coalesce(units_per_case between 1 and 10000, true)
         and coalesce(min_units between 0 and 100000, true)
         and coalesce(unit_price between 0.01 and 999.99, true)
  end);
alter table public.products drop constraint if exists products_offer_check;
alter table public.products add constraint products_offer_check check (
  (offer_units is null and offer_price is null)
  or (offer_units is not null and offer_price is not null and unit_price is not null
      and offer_units between 2 and 100 and offer_price > 0 and offer_price <= offer_units * unit_price));

comment on column public.products.sold_by is 'weight: grams and €/kg. unit: whole units, cases and unit_price; the €/kg price stays 0.';
comment on column public.products.unit_price is 'Price of one unit. Null = no price yet (never 0).';
comment on column public.products.offer_units is 'Offer "offer_units por offer_price": groups of N at that price, the rest at unit_price.';

-- Once published, a product keeps its unit: its past rows are in it. A draft waiting for its price holds it too: kilos
-- published into the stock of a product sold by unit would refuse every later sale of it.
create or replace function private.products_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sold_by is distinct from old.sold_by and (
       old.is_active
       or exists (select 1 from public.inventory_ledger l where l.product_id = old.id)
       or exists (select 1 from public.sale_items si where si.product_id = old.id)
       or exists (select 1 from public.invoice_lines il where il.product_id = old.id and il.status = 'published')) then
    raise exception 'PRODUCT_UNIT_FIXED'
      using detail = format('El producto %s ya se ha publicado: no puede pasar de peso a unidades ni al revés', old.id), errcode = 'P0001';
  end if;
  if new.sold_by is distinct from old.sold_by
     and exists (select 1 from public.invoice_lines il where il.product_id = old.id and il.status = 'draft' and il.sold_by <> new.sold_by) then
    raise exception 'PRODUCT_UNIT_IN_DRAFT'
      using detail = format('El producto %s tiene un borrador vendido como %s', old.id, old.sold_by), errcode = 'P0001';
  end if;
  return new;
end;
$$;
create or replace trigger products_guard
  before update of sold_by on public.products
  for each row execute function private.products_guard();

-- 3. Price history: every published price, whoever changed it (publish, or N directly) ------
create table if not exists public.product_prices (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  valid_from timestamptz not null default now(),
  price_per_kg numeric(10, 2),
  unit_price numeric(10, 2),
  offer_units smallint,
  offer_price numeric(10, 2),
  source text not null,
  constraint product_prices_source_check check (source in ('publish', 'direct', 'offer', 'start')),
  constraint product_prices_one_price check (num_nonnulls(price_per_kg, unit_price) = 1)
);
comment on table public.product_prices is
  'Prices in force, newest last: the previous row is the old price. source: publish (an invoice), direct (the owner '
  'changed it), offer, start (the price when this table was created).';
create index if not exists product_prices_product_from_idx on public.product_prices (product_id, valid_from desc, id desc);

create or replace function private.products_log_price()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_active and coalesce(new.unit_price, nullif(new.current_retail_price_per_kg, 0)) is not null and (
       tg_op = 'INSERT' or not old.is_active
       or (new.current_retail_price_per_kg, new.unit_price, new.offer_units, new.offer_price)
          is distinct from (old.current_retail_price_per_kg, old.unit_price, old.offer_units, old.offer_price)) then
    insert into public.product_prices (product_id, price_per_kg, unit_price, offer_units, offer_price, source)
    values (new.id, nullif(new.current_retail_price_per_kg, 0), new.unit_price, new.offer_units, new.offer_price,
            coalesce(nullif(current_setting('huerta.price_source', true), ''), 'publish'));
  end if;
  return null;
end;
$$;
create or replace trigger products_log_price
  after insert or update of current_retail_price_per_kg, unit_price, offer_units, offer_price, is_active on public.products
  for each row execute function private.products_log_price();

-- The price in force at a moment.
create or replace function private.price_at(p_product_id uuid, p_at timestamptz)
returns public.product_prices
language sql
stable
security definer
set search_path = ''
as $$
  select x from public.product_prices x where x.product_id = p_product_id and x.valid_from <= p_at order by x.valid_from desc, x.id desc limit 1
$$;

insert into public.product_prices (product_id, valid_from, price_per_kg, unit_price, offer_units, offer_price, source)
select p.id, p.updated_at, nullif(p.current_retail_price_per_kg, 0), p.unit_price, p.offer_units, p.offer_price, 'start'
  from public.products p
 where p.is_active
   and coalesce(p.unit_price, nullif(p.current_retail_price_per_kg, 0)) is not null
   and not exists (select 1 from public.product_prices x where x.product_id = p.id);

-- 4. Offers: groups of N at X, the rest at the unit price. Mirrors offerTotal() in money.ts ---
create or replace function private.offer_total(p_units integer, p_unit_price numeric, p_offer_units integer, p_offer_price numeric)
returns numeric
language sql
immutable
security definer
set search_path = ''
as $$
  select case
           when p_offer_units is null then p_units * p_unit_price
           else (p_units / p_offer_units) * p_offer_price + (p_units % p_offer_units) * p_unit_price
         end
$$;

-- 5. Invoice lines -----------------------------------------------------------------------
alter table public.invoice_lines
  add column if not exists sold_by text not null default 'weight',
  add column if not exists iva_percent smallint default 4,
  add column if not exists iva_printed numeric(4, 1),
  add column if not exists units_per_case integer,
  add column if not exists line_amount numeric(10, 2),
  add column if not exists cost_per_unit numeric(10, 4),
  add column if not exists final_unit_price numeric(10, 2),
  add column if not exists leftover_closed_at timestamptz,
  add column if not exists leftover_closed_reason text,
  -- PostgREST cannot compare two columns.
  add column if not exists crates_left integer generated always as (crates_bought - crates_unloaded) stored;
comment on column public.invoice_lines.iva_percent is
  'The rate its cost is worked out with. Null on a draft = nobody has said: a product never published, not fruit, vegetables or greens. Such a line is not published.';
comment on column public.invoice_lines.iva_printed is 'What the paper says, whatever it is; null = nothing. Kept to ask about it: it never changes iva_percent.';
comment on column public.invoice_lines.crates_left is 'Crates bought and not left at any shop.';
alter table public.invoice_lines alter column total_weight_grams drop not null;
alter table public.invoice_lines alter column weight_per_crate_grams drop not null;
alter table public.invoice_lines alter column cost_per_kg drop not null;
alter table public.invoice_lines alter column final_retail_price_per_kg drop not null;

alter table public.invoice_lines drop constraint if exists invoice_lines_iva_percent_check;
alter table public.invoice_lines add constraint invoice_lines_iva_percent_check check (
  iva_percent in (4, 10, 21) and (status <> 'published' or iva_percent is not null));
alter table public.invoice_lines drop constraint if exists invoice_lines_iva_printed_check;
alter table public.invoice_lines add constraint invoice_lines_iva_printed_check check (iva_printed >= 0);
alter table public.invoice_lines drop constraint if exists invoice_lines_kind_check;
alter table public.invoice_lines add constraint invoice_lines_kind_check check (
  case sold_by
    when 'weight' then num_nonnulls(total_weight_grams, cost_per_kg, final_retail_price_per_kg) = 3
                       and num_nonnulls(units_per_case, line_amount, cost_per_unit, final_unit_price) = 0
    when 'unit' then num_nonnulls(total_weight_grams, cost_per_kg, final_retail_price_per_kg) = 0
                     and coalesce(units_per_case between 1 and 10000, true)
                     and coalesce(line_amount >= 0, true) and coalesce(cost_per_unit >= 0, true)
                     and coalesce(final_unit_price between 0.01 and 999.99, true)
                     -- Published = everything is known. A draft may still miss the case size.
                     and (status <> 'published' or num_nonnulls(units_per_case, cost_per_unit, final_unit_price) = 3)
    else false
  end);
alter table public.invoice_lines drop constraint if exists invoice_lines_leftover_check;
alter table public.invoice_lines add constraint invoice_lines_leftover_check check (
  (leftover_closed_at is null) = (leftover_closed_reason is null)
  and coalesce(leftover_closed_reason in ('not_arrived', 'entry_error', 'cleared'), true));
create index if not exists invoice_lines_leftover_idx on public.invoice_lines (published_at desc)
  where status = 'published' and crates_unloaded < crates_bought and leftover_closed_at is null;

-- "A published line is final" (invoice_lines_guard, the baseline) also for what makes its cost and its units.
create or replace function private.invoice_lines_guard_cost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'published' and (new.sold_by, new.iva_percent, new.units_per_case, new.line_amount, new.cost_per_unit)
       is distinct from (old.sold_by, old.iva_percent, old.units_per_case, old.line_amount, old.cost_per_unit) then
    raise exception 'INVOICE_LINE_PUBLISHED'
      using detail = format('La línea %s ya está publicada: unidades, IVA y coste son definitivos', old.id), errcode = 'P0001';
  end if;
  return new;
end;
$$;
create or replace trigger invoice_lines_guard_cost
  before update of sold_by, iva_percent, units_per_case, line_amount, cost_per_unit on public.invoice_lines
  for each row execute function private.invoice_lines_guard_cost();

-- 6. Sale lines ----------------------------------------------------------------------------
alter table public.sale_items
  add column if not exists units_sold integer,
  add column if not exists unit_price_snapshot numeric(10, 2),
  add column if not exists offer_units smallint,
  add column if not exists offer_price numeric(10, 2),
  add column if not exists cost_per_unit_snapshot numeric(10, 4),
  add column if not exists list_line_total numeric(10, 2);
alter table public.sale_items alter column grams_sold drop not null;
alter table public.sale_items alter column price_per_kg_snapshot drop not null;
alter table public.sale_items drop constraint if exists sale_items_kind_check;
-- Each kind first counts what it must have: a comparison with null alone is not false, and a check lets it pass.
alter table public.sale_items add constraint sale_items_kind_check check (
  (num_nonnulls(grams_sold, price_per_kg_snapshot) = 2
   and num_nonnulls(units_sold, unit_price_snapshot, offer_units, offer_price, cost_per_unit_snapshot, list_line_total) = 0)
  or (num_nonnulls(units_sold, unit_price_snapshot) = 2
      and num_nonnulls(grams_sold, price_per_kg_snapshot, cost_per_kg_snapshot, list_price_per_kg) = 0
      and units_sold > 0 and unit_price_snapshot >= 0 and num_nonnulls(offer_units, offer_price) in (0, 2)));
comment on column public.sale_items.offer_units is 'The offer as charged, saved with the ticket: a later change of the offer never touches it.';
comment on column public.sale_items.list_line_total is 'What the units would have cost at the list price and offer (private.sale_items_snapshot).';

-- The list price only. record_sale stores the cost with its own tax (the rate of the
-- invoice line it comes from), so nothing is taxed twice.
-- The list price is the one in force when the line reaches the server, as it always was; but a price the owner
-- has changed directly since the sale was made (set_product_price, in the middle of a day) does not count
-- against a ticket that was waiting for Wi-Fi: then it is the one in force at the sale.
create or replace function private.sale_items_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kg numeric;
  v_unit numeric;
  v_offer_units integer;
  v_offer_price numeric;
  v_then public.product_prices;
begin
  select nullif(p.current_retail_price_per_kg, 0), p.unit_price, p.offer_units, p.offer_price
    into v_kg, v_unit, v_offer_units, v_offer_price
    from public.products p where p.id = new.product_id;
  if (select bool_and(x.source in ('direct', 'offer')) from public.product_prices x where x.product_id = new.product_id and x.valid_from > new.created_at) then
    v_then := private.price_at(new.product_id, new.created_at);
    if v_then.id is not null then
      v_kg := v_then.price_per_kg;
      v_unit := v_then.unit_price;
      v_offer_units := v_then.offer_units;
      v_offer_price := v_then.offer_price;
    end if;
  end if;
  if new.units_sold is null then
    new.list_price_per_kg := v_kg;
  else
    new.list_line_total := private.offer_total(new.units_sold, v_unit, v_offer_units, v_offer_price);
  end if;
  return new;
end;
$$;

-- 7. Transfers ----------------------------------------------------------------------------
alter table public.stock_transfers add column if not exists units_amount integer;
alter table public.stock_transfers alter column grams_amount drop not null;
alter table public.stock_transfers drop constraint if exists stock_transfers_one_quantity;
alter table public.stock_transfers add constraint stock_transfers_one_quantity check (
  num_nonnulls(grams_amount, units_amount) = 1 and coalesce(grams_amount, units_amount) > 0);

-- 8. Deliveries -------------------------------------------------------------------------------------
-- As in the baseline, plus: a delivery happened when the crates were left, also when its price is
-- published later (so a count in between already has it), and whole cases need no apportioning.
create or replace function private.post_unloading_events(
  p_invoice_line_id uuid,
  out ledger_rows integer,
  out grams_posted bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_line record;
  v_event record;
  v_cum_before bigint;
  v_cum_after bigint;
  v_grams bigint;
begin
  ledger_rows := 0;
  grams_posted := 0;

  select l.id, l.product_id, l.crates_bought, l.total_weight_grams, l.status, l.sold_by, l.units_per_case
    into v_line
    from public.invoice_lines l
   where l.id = p_invoice_line_id;
  if not found or v_line.status <> 'published' then
    raise exception 'INVOICE_LINE_NOT_PUBLISHED'
      using detail = format('La línea %s no está publicada', p_invoice_line_id), errcode = 'P0001';
  end if;

  select coalesce(sum(e.confirmed_crates), 0)
    into v_cum_after
    from public.unloading_events e
   where e.invoice_line_id = p_invoice_line_id
     and e.posted_to_ledger_at is not null;

  for v_event in
    select e.id, e.shop_id, e.confirmed_crates, e.created_at
      from public.unloading_events e
     where e.invoice_line_id = p_invoice_line_id
       and e.posted_to_ledger_at is null
     order by e.created_at, e.id
       for update
  loop
    v_cum_before := v_cum_after;
    v_cum_after := v_cum_before + v_event.confirmed_crates;
    if v_line.sold_by = 'unit' then
      insert into public.inventory_ledger (shop_id, product_id, units_delta, movement_type, reference_id, note, happened_at)
      values (v_event.shop_id, v_line.product_id, v_event.confirmed_crates * v_line.units_per_case, 'unloading', v_event.id,
              format('invoice_line:%s', v_line.id), least(v_event.created_at, now()));
      ledger_rows := ledger_rows + 1;
    else
      v_grams := floor(v_cum_after::numeric * v_line.total_weight_grams / v_line.crates_bought)::bigint
               - floor(v_cum_before::numeric * v_line.total_weight_grams / v_line.crates_bought)::bigint;
      -- Zero only for absurd inputs (fewer grams than crates): nothing to post.
      if v_grams > 0 then
        insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, note, happened_at)
        values (v_event.shop_id, v_line.product_id, v_grams, 'unloading', v_event.id, format('invoice_line:%s', v_line.id),
                least(v_event.created_at, now()));
        ledger_rows := ledger_rows + 1;
        grams_posted := grams_posted + v_grams;
      end if;
    end if;
    update public.unloading_events set posted_to_ledger_at = now() where id = v_event.id;
  end loop;
end;
$$;

-- 9. record_sale -----------------------------------------------------------------------------
-- p_items holds weighed lines, exactly as before, {product_id, grams_sold, price_per_kg}
-- (every ticket queued by an older till), and unit lines
-- {product_id, units_sold, unit_price, offer_units?, offer_price?}.
create or replace function public.record_sale(
  p_shop_id smallint,
  p_payment_method public.payment_method,
  p_items jsonb,
  p_sale_id uuid default gen_random_uuid(),
  p_sold_at timestamptz default now(),
  p_device_id text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_sold_at timestamptz;
  v_device_id text;
  v_existing record;
  v_inserted_id uuid;
  v_item jsonb;
  v_idx integer;
  v_label text;
  v_product_ids uuid[] := '{}';
  v_grams bigint[] := '{}';
  v_units integer[] := '{}';
  v_prices numeric[] := '{}';
  v_offer_units integer[] := '{}';
  v_offer_prices numeric[] := '{}';
  v_totals numeric[] := '{}';
  v_total numeric := 0;
  v_missing text;
begin
  if p_sale_id is null then
    perform private.invalid_payload('p_sale_id es obligatorio');
  end if;
  if p_payment_method is null then
    perform private.invalid_payload('p_payment_method es obligatorio');
  end if;
  -- Any existing shop (even inactive): an offline-queued sale must never be lost.
  perform private.require_shop(p_shop_id, false);

  -- Idempotent replay: checked before age/payload so an already-recorded sale is always acknowledged.
  select s.id, s.shop_id, s.total_amount into v_existing from public.sales s where s.id = p_sale_id;
  if found then
    if v_existing.shop_id <> p_shop_id then
      raise exception 'SALE_ID_CONFLICT'
        using detail = format('El ticket %s ya existe en otra tienda', p_sale_id), errcode = 'P0001';
    end if;
    return jsonb_build_object('sale_id', v_existing.id, 'total_amount', v_existing.total_amount, 'duplicate', true);
  end if;

  v_sold_at := least(coalesce(p_sold_at, v_now), v_now);
  if v_sold_at < v_now - interval '30 days' then
    raise exception 'SALE_TOO_OLD'
      using detail = format('La venta es de %s, hace más de 30 días', v_sold_at), errcode = 'P0001';
  end if;
  v_device_id := private.clean_text(p_device_id, 'p_device_id', 128, false);

  perform private.jsonb_array_len(p_items, 'p_items', 1, 200);
  for v_item, v_idx in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_items) with ordinality as e (value, ordinality)
  loop
    v_label := format('p_items[%s]', v_idx - 1);
    perform private.jsonb_require_object(v_item, v_label);
    v_product_ids := v_product_ids || private.jsonb_uuid(v_item -> 'product_id', v_label || '.product_id');
    if v_item ? 'units_sold' then
      if v_item ? 'grams_sold' or v_item ? 'price_per_kg' then
        perform private.invalid_payload(format('%s mezcla peso y unidades', v_label));
      end if;
      v_grams := array_append(v_grams, null::bigint);
      v_units := v_units || private.jsonb_int(v_item -> 'units_sold', v_label || '.units_sold', 1, 1000)::integer;
      v_prices := v_prices || private.jsonb_num(v_item -> 'unit_price', v_label || '.unit_price', 0, 999.99, 2);
      v_offer_units := array_append(v_offer_units, private.jsonb_int(v_item -> 'offer_units', v_label || '.offer_units', 2, 100, false)::integer);
      v_offer_prices := array_append(v_offer_prices, private.jsonb_num(v_item -> 'offer_price', v_label || '.offer_price', 0, 99999.99, 2, false));
      if (v_offer_units[v_idx] is null) <> (v_offer_prices[v_idx] is null) then
        perform private.invalid_payload(format('%s: la oferta necesita unidades y precio', v_label));
      end if;
      v_totals := v_totals || private.offer_total(v_units[v_idx], v_prices[v_idx], v_offer_units[v_idx], v_offer_prices[v_idx]);
    else
      if v_item ? 'offer_units' or v_item ? 'offer_price' then
        perform private.invalid_payload(format('%s: una oferta por unidades no vale para lo que se pesa', v_label));
      end if;
      v_grams := v_grams || private.jsonb_int(v_item -> 'grams_sold', v_label || '.grams_sold', 1, 100000);
      v_units := array_append(v_units, null::integer);
      v_prices := v_prices || private.jsonb_num(v_item -> 'price_per_kg', v_label || '.price_per_kg', 0, 999.99, 2);
      v_offer_units := array_append(v_offer_units, null::integer);
      v_offer_prices := array_append(v_offer_prices, null::numeric);
      -- Server-authoritative line total: round(grams × €/kg / 1000, 2), half away from zero.
      v_totals := v_totals || round(v_grams[v_idx]::numeric * v_prices[v_idx] / 1000, 2);
    end if;
    v_total := v_total + v_totals[v_idx];
  end loop;

  select string_agg(distinct x.id::text, ', ')
    into v_missing
    from unnest(v_product_ids) as x (id)
   where not exists (select 1 from public.products p where p.id = x.id);
  if v_missing is not null then
    raise exception 'UNKNOWN_PRODUCT' using detail = format('Productos desconocidos: %s', v_missing), errcode = 'P0001';
  end if;
  -- Impossible for a real ticket: a product's unit is fixed before a till can sell it.
  if exists (select 1 from unnest(v_product_ids, v_units) as x (id, units)
               join public.products p on p.id = x.id
              where (p.sold_by = 'unit') <> (x.units is not null)) then
    perform private.invalid_payload('Un producto por peso se vende en gramos y uno por unidades en unidades');
  end if;

  -- A concurrent replay of the same id waits on the PK, then does nothing.
  insert into public.sales (id, shop_id, total_amount, payment_method, device_id, created_at, received_at)
  values (p_sale_id, p_shop_id, v_total, p_payment_method, v_device_id, v_sold_at, v_now)
  on conflict (id) do nothing
  returning id into v_inserted_id;

  if v_inserted_id is null then
    select s.id, s.shop_id, s.total_amount into v_existing from public.sales s where s.id = p_sale_id;
    if v_existing.shop_id <> p_shop_id then
      raise exception 'SALE_ID_CONFLICT'
        using detail = format('El ticket %s ya existe en otra tienda', p_sale_id), errcode = 'P0001';
    end if;
    return jsonb_build_object('sale_id', v_existing.id, 'total_amount', v_existing.total_amount, 'duplicate', true);
  end if;

  with items as (
    insert into public.sale_items (sale_id, product_id, grams_sold, price_per_kg_snapshot, cost_per_kg_snapshot,
                                   units_sold, unit_price_snapshot, offer_units, offer_price, cost_per_unit_snapshot, line_total, created_at)
    select p_sale_id,
           t.product_id,
           t.grams,
           case when t.units is null then t.price end,
           case when t.units is null then private.true_cost(c.cost_per_kg, c.iva_percent) end,
           t.units,
           case when t.units is not null then t.price end,
           t.offer_units,
           t.offer_price,
           case when t.units is not null then private.true_cost(c.cost_per_unit, c.iva_percent) end,
           t.total,
           v_sold_at
      from unnest(v_product_ids, v_grams, v_units, v_prices, v_offer_units, v_offer_prices, v_totals)
             with ordinality as t (product_id, grams, units, price, offer_units, offer_price, total, n)
      left join lateral (
        select il.cost_per_kg, il.cost_per_unit, il.iva_percent
          from public.invoice_lines il
         where il.product_id = t.product_id and il.status = 'published'
         order by il.published_at desc, il.created_at desc, il.id desc
         limit 1) c on true
     order by t.n
    returning id, product_id, grams_sold, units_sold
  )
  insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, happened_at)
  select p_shop_id, items.product_id, -items.grams_sold, -items.units_sold, 'sale', items.id, v_sold_at
    from items;

  return jsonb_build_object('sale_id', p_sale_id, 'total_amount', v_total, 'duplicate', false);
end;
$$;

-- Beside private.shop_product_grams(): the units of a product sold by unit.
create or replace function private.shop_product_units(p_shop_id smallint, p_product_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(l.units_delta), 0)::bigint
    from public.inventory_ledger l
   where l.shop_id = p_shop_id and l.product_id = p_product_id
$$;

-- 10. Waste: units, and the time it happened -------------------------------------------------------
-- Old callers (an open till page) send p_event_id, p_shop_id, p_product_id, p_grams, p_note.
drop function if exists public.record_spoilage(uuid, smallint, uuid, integer, text);
drop function if exists private.spoilage_replay(uuid, smallint, uuid, integer);
-- {ledger_id, duplicate, remaining_grams} for a weighed product, as before; remaining_units for one sold by unit.
create or replace function private.spoilage_result(p_ledger_id bigint, p_duplicate boolean, p_shop_id smallint, p_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('ledger_id', p_ledger_id, 'duplicate', p_duplicate)
         || case when p.sold_by = 'unit' then jsonb_build_object('remaining_units', private.shop_product_units(p_shop_id, p_product_id))
                 else jsonb_build_object('remaining_grams', private.shop_product_grams(p_shop_id, p_product_id)) end
    from public.products p
   where p.id = p_product_id
$$;

create or replace function private.spoilage_replay(p_event_id uuid, p_shop_id smallint, p_product_id uuid, p_grams integer, p_units integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  select l.id, l.shop_id, l.product_id, l.grams_delta, l.units_delta
    into v_row
    from public.inventory_ledger l
   where l.reference_id = p_event_id and l.movement_type = 'spoilage' and l.corrects_id is null;
  if not found then
    return null;
  end if;
  if v_row.shop_id is distinct from p_shop_id
     or v_row.product_id is distinct from p_product_id
     or -v_row.grams_delta is distinct from p_grams::bigint
     or -v_row.units_delta is distinct from p_units then
    raise exception 'SPOILAGE_ID_CONFLICT'
      using detail = format('La merma %s ya está registrada con otra tienda, producto o cantidad', p_event_id), errcode = 'P0001';
  end if;
  return private.spoilage_result(v_row.id, true, v_row.shop_id, v_row.product_id);
end;
$$;

create or replace function public.record_spoilage(
  p_event_id uuid,
  p_shop_id smallint,
  p_product_id uuid,
  p_grams integer default null,
  p_note text default null,
  p_units integer default null,
  p_happened_at timestamptz default now()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_note text;
  v_sold_by text;
  v_ledger_id bigint;
begin
  if p_event_id is null then
    perform private.invalid_payload('p_event_id es obligatorio');
  end if;
  v_replay := private.spoilage_replay(p_event_id, p_shop_id, p_product_id, p_grams, p_units);
  if v_replay is not null then
    return v_replay;
  end if;

  if num_nonnulls(p_grams, p_units) <> 1 then
    perform private.invalid_payload('Indica los gramos o las unidades, solo uno de los dos');
  end if;
  if p_grams < 1 or p_grams > 100000 then
    perform private.invalid_payload('p_grams debe ser un entero entre 1 y 100000');
  end if;
  if p_units < 1 or p_units > 1000 then
    perform private.invalid_payload('p_units debe ser un entero entre 1 y 1000');
  end if;
  v_note := private.clean_text(p_note, 'p_note', 200, false);
  perform private.require_shop(p_shop_id, true);
  if p_product_id is null then
    perform private.invalid_payload('p_product_id es obligatorio');
  end if;
  select p.sold_by into v_sold_by from public.products p where p.id = p_product_id;
  if not found then
    raise exception 'UNKNOWN_PRODUCT' using detail = format('No existe el producto %s', p_product_id), errcode = 'P0001';
  end if;
  if (v_sold_by = 'unit') <> (p_units is not null) then
    perform private.invalid_payload('La merma va en gramos o en unidades según el producto');
  end if;

  insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at)
  values (p_shop_id, p_product_id, -p_grams::bigint, -p_units, 'spoilage', p_event_id, v_note, least(coalesce(p_happened_at, now()), now()))
  on conflict do nothing
  returning id into v_ledger_id;
  if v_ledger_id is null then
    return private.spoilage_replay(p_event_id, p_shop_id, p_product_id, p_grams, p_units);
  end if;

  return private.spoilage_result(v_ledger_id, false, p_shop_id, p_product_id);
end;
$$;

-- The owner takes a waste entry back: a compensating row at the same time, so it leaves that
-- day's total and the stock returns, unless a count came after it.
create or replace function public.void_spoilage(p_event_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  select l.id into v_id
    from public.inventory_ledger l
   where l.reference_id = p_event_id and l.movement_type = 'spoilage' and l.corrects_id is null;
  if not found then
    raise exception 'SPOILAGE_NOT_FOUND' using detail = format('No existe la merma %s', p_event_id), errcode = 'P0001';
  end if;
  return jsonb_build_object('event_id', p_event_id, 'already_voided', not private.reverse_ledger_row(v_id, 'Merma anulada'));
end;
$$;

-- 11. Transfers by case ---------------------------------------------------------------------------
create or replace function private.transfer_result(p_transfer_id uuid, p_already_resolved boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'transfer_id', t.id,
    'status', t.status,
    'from_shop_id', t.from_shop_id,
    'to_shop_id', t.to_shop_id,
    'product_id', t.product_id,
    'product_name', p.name,
    'crates_requested', t.crates_requested,
    'grams_amount', t.grams_amount,
    'units_amount', t.units_amount,
    'already_resolved', p_already_resolved,
    -- 0 (not null) for a weighed product without rows, as before.
    'from_remaining_grams', case when p.sold_by = 'weight' then private.shop_product_grams(t.from_shop_id, t.product_id) end,
    'to_remaining_grams', case when p.sold_by = 'weight' then private.shop_product_grams(t.to_shop_id, t.product_id) end,
    'from_remaining_units', case when p.sold_by = 'unit' then private.shop_product_units(t.from_shop_id, t.product_id) end,
    'to_remaining_units', case when p.sold_by = 'unit' then private.shop_product_units(t.to_shop_id, t.product_id) end
  )
  from public.stock_transfers t
  join public.products p on p.id = t.product_id
  where t.id = p_transfer_id
$$;

create or replace function public.approve_stock_transfer(transfer_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_transfer record;
begin
  if approve_stock_transfer.transfer_id is null then
    perform private.invalid_payload('transfer_id es obligatorio');
  end if;

  select t.id, t.status, t.from_shop_id, t.to_shop_id, t.product_id, t.grams_amount, t.units_amount
    into v_transfer
    from public.stock_transfers t
   where t.id = approve_stock_transfer.transfer_id
     for update;
  if not found then
    raise exception 'TRANSFER_NOT_FOUND'
      using detail = format('No existe el traspaso %s', approve_stock_transfer.transfer_id), errcode = 'P0001';
  end if;
  if v_transfer.status = 'rejected' then
    raise exception 'TRANSFER_ALREADY_REJECTED'
      using detail = format('El traspaso %s ya fue rechazado', v_transfer.id), errcode = 'P0001';
  end if;
  if v_transfer.status = 'approved' then
    return private.transfer_result(v_transfer.id, true);
  end if;

  -- Two shops: both locks before any row, in id order.
  perform private.lock_shop_stock(array[v_transfer.from_shop_id, v_transfer.to_shop_id]);
  update public.stock_transfers set status = 'approved', resolved_at = now() where id = v_transfer.id;

  insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note)
  values
    (v_transfer.from_shop_id, v_transfer.product_id, -v_transfer.grams_amount, -v_transfer.units_amount, 'transfer_out', v_transfer.id,
     format('Traspaso a tienda %s', v_transfer.to_shop_id)),
    (v_transfer.to_shop_id, v_transfer.product_id, v_transfer.grams_amount, v_transfer.units_amount, 'transfer_in', v_transfer.id,
     format('Traspaso desde tienda %s', v_transfer.from_shop_id));

  return private.transfer_result(v_transfer.id, false);
end;
$$;

create or replace function public.request_stock_transfer(
  p_from_shop_id smallint,
  p_to_shop_id smallint,
  p_product_id uuid,
  p_crates_requested integer,
  p_requested_by text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_product record;
  v_requested_by text;
  v_transfer public.stock_transfers;
begin
  perform private.require_shop(p_from_shop_id, true);
  perform private.require_shop(p_to_shop_id, true);
  if p_from_shop_id = p_to_shop_id then
    perform private.invalid_payload('La tienda que da y la que recibe deben ser distintas');
  end if;
  if p_product_id is null then
    perform private.invalid_payload('p_product_id es obligatorio');
  end if;
  if p_crates_requested is null or p_crates_requested < 1 or p_crates_requested > 1000 then
    perform private.invalid_payload('p_crates_requested debe ser un entero entre 1 y 1000');
  end if;
  v_requested_by := private.clean_text(p_requested_by, 'p_requested_by', 120, false);

  select p.default_crate_weight_grams, p.sold_by, p.units_per_case into v_product from public.products p where p.id = p_product_id;
  if not found then
    raise exception 'UNKNOWN_PRODUCT' using detail = format('No existe el producto %s', p_product_id), errcode = 'P0001';
  end if;
  if v_product.sold_by = 'unit' and v_product.units_per_case is null then
    perform private.invalid_payload('Falta saber cuántas unidades trae la caja');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(format('stock_transfer:%s:%s:%s', p_from_shop_id, p_to_shop_id, p_product_id), 0));
  select t.* into v_transfer
    from public.stock_transfers t
   where t.status = 'pending'
     and t.from_shop_id = p_from_shop_id
     and t.to_shop_id = p_to_shop_id
     and t.product_id = p_product_id
     and t.crates_requested = p_crates_requested
     and t.requested_at > now() - interval '2 minutes'
   order by t.requested_at desc
   limit 1;
  if found then
    return jsonb_build_object('transfer', to_jsonb(v_transfer), 'duplicate', true);
  end if;

  insert into public.stock_transfers (from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, units_amount, requested_by)
  values (p_from_shop_id, p_to_shop_id, p_product_id, p_crates_requested,
          case when v_product.sold_by = 'weight' then p_crates_requested::bigint * v_product.default_crate_weight_grams end,
          case when v_product.sold_by = 'unit' then p_crates_requested * v_product.units_per_case end,
          v_requested_by)
  returning * into v_transfer;
  return jsonb_build_object('transfer', to_jsonb(v_transfer), 'duplicate', false);
end;
$$;

-- "A transfer never takes a shop below zero" (20261228220000), now also for goods by unit. The approval holds
-- the lock of both shops by now (approve_stock_transfer), so nothing leaves the shop between this check and its rows.
-- A shop without a till records no sales: its stock is not known, and there is nothing to check against.
create or replace function private.stock_transfers_stock_check()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_available bigint;
begin
  if not private.till_is_on(new.from_shop_id) then
    return new;
  end if;
  v_available := case when new.units_amount is null then private.shop_product_grams(new.from_shop_id, new.product_id)
                      else private.shop_product_units(new.from_shop_id, new.product_id) end;
  if v_available < coalesce(new.grams_amount, new.units_amount) then
    raise exception 'TRANSFER_EXCEEDS_STOCK'
      using detail = (
              select (jsonb_build_object('shop', s.name, 'product', p.name)
                      || case when new.units_amount is null then jsonb_build_object(
                                'available_grams', greatest(v_available, 0), 'requested_grams', new.grams_amount, 'crate_grams', p.default_crate_weight_grams)
                              else jsonb_build_object(
                                'available_units', greatest(v_available, 0), 'requested_units', new.units_amount, 'units_per_case', p.units_per_case) end)::text
                from public.shops s, public.products p
               where s.id = new.from_shop_id and p.id = new.product_id),
            errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- 12. Security --------------------------------------------------------------------------------------
alter table public.product_prices enable row level security;
revoke all on public.product_prices from public, anon, authenticated, service_role;
grant select on public.product_prices to service_role;
revoke all on sequence public.product_prices_id_seq from public, anon, authenticated, service_role;
revoke all on all functions in schema private from public;
revoke all on function public.record_spoilage(uuid, smallint, uuid, integer, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.void_spoilage(uuid) from public, anon, authenticated;
grant execute on function public.record_spoilage(uuid, smallint, uuid, integer, text, integer, timestamptz) to service_role;
grant execute on function public.void_spoilage(uuid) to service_role;

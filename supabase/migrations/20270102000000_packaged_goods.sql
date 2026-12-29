-- =============================================================================
-- Packaged goods, ready to be received, priced and bought (features I and J). Re-runnable.
--   1  sold by unit = category "Envasados", both ways
--   2  the switch "Envasados por unidades": off by default where every till is off
--   3  offers: one that saves nothing is none; the price and offer in force when something was sold
--   4  publishing, invoices and the form by hand take offer and minimum; a new line without a weight is "Envasados"
--   5  set_min_units; set_draft_sold_by puts right a line that was read the wrong way
--   6  the lists of a tablet leave them out while the switch is off
-- A payload written before this migration gives the same result.
-- =============================================================================

-- 1. Sold by unit = "Envasados" -----------------------------------------------------------------------------------------------
-- A till page that knows no units leaves this category out, and would give any other a tile at "0,00 €/kg".
-- No screen has made either of these; a row written by hand must not stop the migration.
update public.products set category_bracket = 'Otros' where sold_by = 'weight' and category_bracket = 'Envasados';
update public.products set category_bracket = 'Envasados' where sold_by = 'unit' and category_bracket <> 'Envasados';
alter table public.products drop constraint if exists products_unit_category_check;
alter table public.products add constraint products_unit_category_check check ((sold_by = 'unit') = (category_bracket = 'Envasados'));

-- The product of that name, made if there is none: as private.upsert_product, but by unit or by weight from its first moment.
-- The name decides, whatever its case and spaces, and an existing product keeps the way it is sold: the caller settles that.
-- Weighed goods read as "Envasados" go to "Otros".
create or replace function private.upsert_goods(
  p_name text, p_category public.product_category, p_unit boolean, p_crate_weight_grams integer, p_price_per_kg numeric,
  out product_id uuid, out is_new boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  is_new := false;
  select p.id into product_id from public.products p where lower(btrim(p.name)) = lower(p_name);
  if found then
    return;
  end if;
  insert into public.products (name, category_bracket, sold_by, default_crate_weight_grams, current_retail_price_per_kg, is_active)
  values (p_name, case when p_unit then 'Envasados' when p_category = 'Envasados' then 'Otros' else p_category end,
          case when p_unit then 'unit' else 'weight' end, p_crate_weight_grams, case when p_unit then 0 else p_price_per_kg end, false)
  on conflict do nothing
  returning id into product_id;
  is_new := product_id is not null;
  if not is_new then
    -- Another request made it in this same moment.
    select p.id into product_id from public.products p where lower(btrim(p.name)) = lower(p_name);
  end if;
end;
$$;

-- 2. "Envasados por unidades" ------------------------------------------------------------------------------------------------
-- defaultOf() of src/lib/features/resolve.ts: until the owner (or this installation) chooses, on where some shop has its till
-- on (DECISIONS 49). Whether the feature is finished only the app knows: until it is, no product is sold by unit.
create or replace function private.packaged_goods_on(p_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.shop_switch_on('packaged_goods', null, p_at, coalesce((select bool_or(private.till_on(s.id, p_at)) from public.shops s), false))
$$;

-- When they began to be used, once and for all (DECISIONS 90 and 94): the first moment they were on with a packaged product to
-- sell. Every till off for a minute, or the switch off for a month, begins nothing again. Null = they are off now.
create index if not exists product_prices_unit_from_idx on public.product_prices (valid_from) where unit_price is not null;
create or replace function private.packaged_goods_since()
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_first constant timestamptz := (select x.valid_from from public.product_prices x where x.unit_price is not null order by x.valid_from limit 1);
  v_at timestamptz;
begin
  if not private.packaged_goods_on(now()) then
    return null;
  end if;
  for v_at in
    select v_first where v_first is not null
    union
    select c.changed_at from public.feature_setting_changes c where c.key in ('packaged_goods', 'till') and c.changed_at > v_first and c.changed_at <= now()
    order by 1
  loop
    -- As it was once everything of that moment was done.
    if private.packaged_goods_on(v_at) then
      return v_at;
    end if;
  end loop;
  return '-infinity';
end;
$$;

-- 3. Offers --------------------------------------------------------------------------------------------------------------------------
-- offerSaves() in src/lib/money.ts. No offer: false.
create or replace function private.offer_saves(p_unit_price numeric, p_offer_units integer, p_offer_price numeric)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select coalesce(p_offer_price < p_offer_units * p_unit_price, false)
$$;

-- "offer_units" and "offer_price" of a payload: both or neither, null = no offer, and never dearer than single units.
create or replace function private.check_offer(p_item jsonb, p_label text, p_unit_price numeric)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_units integer := private.jsonb_int(p_item -> 'offer_units', p_label || '.offer_units', 2, 100, false)::integer;
  v_price numeric := private.jsonb_num(p_item -> 'offer_price', p_label || '.offer_price', 0.01, 99999.99, 2, false);
begin
  if (p_item ? 'offer_units') <> (p_item ? 'offer_price') or (v_units is null) <> (v_price is null) then
    perform private.invalid_payload(format('%s: la oferta necesita unidades y precio', p_label));
  end if;
  if v_units is not null and p_unit_price is null then
    perform private.invalid_payload(format('%s: una oferta es solo para lo que se vende por unidades', p_label));
  end if;
  if v_price > v_units * p_unit_price then
    raise exception 'OFFER_DEARER' using detail = format('%s: la oferta sale más cara que las unidades sueltas', p_label), errcode = 'P0001';
  end if;
end;
$$;

-- The price of a product by unit at a moment, without its offer if offers were switched off then. No price then: all null.
create or replace function private.unit_price_then(p_product_id uuid, p_at timestamptz)
returns public.product_prices
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_price public.product_prices := private.price_at(p_product_id, p_at);
begin
  if v_price.offer_units is not null and not private.shop_switch_on('offers', null, p_at, true) then
    v_price.offer_units := null;
    v_price.offer_price := null;
  end if;
  return v_price;
end;
$$;

-- An offer made with the goods waits on their line until the price is published: with the old price in the shops it could be dearer.
alter table public.invoice_lines
  add column if not exists offer_said boolean not null default false,
  add column if not exists offer_units smallint,
  add column if not exists offer_price numeric(10, 2);
alter table public.invoice_lines drop constraint if exists invoice_lines_offer_check;
alter table public.invoice_lines add constraint invoice_lines_offer_check check (
  num_nonnulls(offer_units, offer_price) in (0, 2)
  and (offer_units is null or (offer_said and sold_by = 'unit' and offer_units between 2 and 100 and offer_price > 0)));
comment on column public.invoice_lines.offer_said is
  'The owner has said something of the offer with these goods: the one beside it, or none (null). False: the product keeps its own.';


-- What a line would have cost at the list price, for "Precios distintos".
--   by unit    at the price and the offer that were in force when it was sold (private.unit_price_then): an offer changed, ended or
--              published while the tablet was without a network is not held against its tickets. No price then: nothing to compare
--   by weight  as in 20261229000200: the price in force when the line reaches the server, except for direct changes since the sale
create or replace function private.sale_items_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_then public.product_prices;
begin
  if new.units_sold is not null then
    v_then := private.unit_price_then(new.product_id, new.created_at);
    new.list_line_total := private.offer_total(new.units_sold, v_then.unit_price, v_then.offer_units, v_then.offer_price);
    return new;
  end if;
  select nullif(p.current_retail_price_per_kg, 0) into new.list_price_per_kg from public.products p where p.id = new.product_id;
  if (select bool_and(x.source in ('direct', 'offer')) from public.product_prices x where x.product_id = new.product_id and x.valid_from > new.created_at) then
    v_then := private.price_at(new.product_id, new.created_at);
    if v_then.id is not null then
      new.list_price_per_kg := v_then.price_per_kg;
    end if;
  end if;
  return new;
end;
$$;

-- 4. Publishing, invoices and the form by hand (20261229000400): offers, minimum, "Envasados" ------------------------------------
-- Item, as before, plus offer_units + offer_price and min_units for goods by unit: left out = as they are, null = none.
create or replace function public.publish_invoice_lines(p_items jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_item jsonb;
  v_idx integer;
  v_label text;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_markups numeric[] := '{}';
  v_prices numeric[] := '{}';
  v_unit_prices numeric[] := '{}';
  v_ivas integer[] := '{}';
  v_cases integer[] := '{}';
  v_promos boolean[] := '{}';
  v_compared boolean[] := '{}';
  v_was numeric[] := '{}';
  v_offer_said boolean[] := '{}';
  v_offer_units integer[] := '{}';
  v_offer_prices numeric[] := '{}';
  v_min_said boolean[] := '{}';
  v_mins integer[] := '{}';
  v_line record;
  v_pos integer;
  v_post record;
  v_published jsonb := '[]';
  v_skipped jsonb := '[]';
  v_published_ids uuid[] := '{}';
begin
  perform private.jsonb_array_len(p_items, 'p_items', 1, 500);
  for v_item, v_idx in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_items) with ordinality as e (value, ordinality)
  loop
    v_label := format('p_items[%s]', v_idx - 1);
    perform private.jsonb_require_object(v_item, v_label);
    v_id := private.jsonb_uuid(v_item -> 'invoice_line_id', v_label || '.invoice_line_id');
    if v_id = any (v_ids) then
      perform private.invalid_payload(format('%s.invoice_line_id está repetido', v_label));
    end if;
    v_ids := v_ids || v_id;
    v_markups := v_markups || private.jsonb_num(v_item -> 'markup_percent', v_label || '.markup_percent', -99.99, 999.99, 2);
    -- €/kg for a weighed line, € per unit for the others: exactly one.
    if num_nonnulls(nullif(v_item -> 'final_retail_price_per_kg', 'null'), nullif(v_item -> 'final_unit_price', 'null')) <> 1 then
      perform private.invalid_payload(format('%s: falta el precio (por kilo o por unidad)', v_label));
    end if;
    v_prices := array_append(v_prices, private.jsonb_num(
      v_item -> 'final_retail_price_per_kg', v_label || '.final_retail_price_per_kg', 0, 999.99, 2, false));
    v_unit_prices := array_append(v_unit_prices, private.jsonb_num(v_item -> 'final_unit_price', v_label || '.final_unit_price', 0.01, 999.99, 2, false));
    v_ivas := array_append(v_ivas, private.jsonb_int(v_item -> 'iva_percent', v_label || '.iva_percent', 4, 21, false)::integer);
    v_cases := array_append(v_cases, private.jsonb_int(v_item -> 'units_per_case', v_label || '.units_per_case', 1, 10000, false)::integer);
    v_promos := v_promos || private.jsonb_bool(v_item -> 'is_promo', v_label || '.is_promo');
    -- The price the screen showed when he decided; null = it had none. Left out = nothing to compare.
    v_compared := v_compared || (v_item ? 'price_was');
    v_was := array_append(v_was, private.jsonb_num(v_item -> 'price_was', v_label || '.price_was', 0, 999.99, 2, false));
    -- An offer and a minimum: left out = as they are, null = none.
    perform private.check_offer(v_item, v_label, v_unit_prices[v_idx]);
    v_offer_said := v_offer_said || (v_item ? 'offer_units');
    v_offer_units := array_append(v_offer_units, (v_item ->> 'offer_units')::numeric::integer);
    v_offer_prices := array_append(v_offer_prices, (v_item ->> 'offer_price')::numeric);
    v_min_said := v_min_said || (v_item ? 'min_units');
    v_mins := array_append(v_mins, private.jsonb_int(v_item -> 'min_units', v_label || '.min_units', 0, 100000, false)::integer);
    if v_unit_prices[v_idx] is null and v_mins[v_idx] is not null then
      perform private.invalid_payload(format('%s.min_units: solo para lo que se vende por unidades', v_label));
    end if;
  end loop;

  -- Lock every requested line in a deterministic order (by id) to avoid deadlocks
  -- with concurrent publishes / unloadings.
  perform 1 from public.invoice_lines l where l.id = any (v_ids) order by l.id for update;

  -- Then their products, in id order as well: neither the price nor the way they are sold changes until these lines are in.
  -- FOR NO KEY UPDATE does not block concurrent sales (their FK checks take FOR KEY SHARE).
  perform 1
     from public.products p
    where p.id in (select l.product_id from public.invoice_lines l where l.id = any (v_ids))
    order by p.id
      for no key update;

  -- Then every shop these lines will post to, in id order: a line's own order would let two publishes,
  -- or a publish and a transfer, each hold the shop the other needs.
  perform private.lock_shop_stock(array(
    select distinct e.shop_id from public.unloading_events e where e.invoice_line_id = any (v_ids) and e.posted_to_ledger_at is null));

  select coalesce(jsonb_agg(jsonb_build_object('invoice_line_id', x.id, 'reason', 'NOT_FOUND') order by x.n), '[]'::jsonb)
    into v_skipped
    from unnest(v_ids) with ordinality as x (id, n)
   where not exists (select 1 from public.invoice_lines l where l.id = x.id);

  for v_line in
    select l.id, l.product_id, l.status, l.sold_by, l.units_per_case, l.line_amount, l.crates_bought, l.cost_per_unit, l.iva_percent,
           p.sold_by as product_sold_by,
           -- The price in the shops. A product nobody has published has none, whatever was proposed for it (shopPriceOf, src/lib/admin/drafts.ts).
           case when p.is_active then coalesce(p.unit_price, nullif(p.current_retail_price_per_kg, 0)) end as price
      from public.invoice_lines l join public.products p on p.id = l.product_id where l.id = any (v_ids) order by l.id
  loop
    if v_line.status <> 'draft' then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'ALREADY_PUBLISHED');
      continue;
    end if;

    v_pos := array_position(v_ids, v_line.id);
    -- Kilos of a product that is sold by unit by now, or the other way round, never reach the stock (private.products_guard).
    if v_line.sold_by <> v_line.product_sold_by then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'UNIT_CHANGED');
      continue;
    end if;
    if (v_line.sold_by = 'unit') <> (v_unit_prices[v_pos] is not null) then
      perform private.invalid_payload(format('p_items[%s]: el precio no corresponde a cómo se vende', v_pos - 1));
    end if;
    -- A case size nobody gave is never guessed: the line stays a draft.
    if v_line.sold_by = 'unit' and (coalesce(v_cases[v_pos], v_line.units_per_case) is null or coalesce(v_line.line_amount, v_line.cost_per_unit) is null) then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'CASE_SIZE_MISSING');
      continue;
    end if;
    -- Nor is a rate.
    if coalesce(v_ivas[v_pos], v_line.iva_percent) is null then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'IVA_MISSING');
      continue;
    end if;
    -- The price was changed while his screen was open: he decides again with the new one in front of him.
    if v_compared[v_pos] and nullif(v_was[v_pos], 0) is distinct from v_line.price then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'PRICE_CHANGED');
      continue;
    end if;
    update public.invoice_lines
       set markup_percent = v_markups[v_pos],
           final_retail_price_per_kg = v_prices[v_pos],
           final_unit_price = v_unit_prices[v_pos],
           iva_percent = coalesce(v_ivas[v_pos]::smallint, iva_percent),
           units_per_case = case when sold_by = 'unit' then coalesce(v_cases[v_pos], units_per_case) end,
           cost_per_unit = case when sold_by = 'unit' then coalesce(round(line_amount / (crates_bought * coalesce(v_cases[v_pos], units_per_case)), 4), cost_per_unit) end,
           is_promo = v_promos[v_pos],
           offer_said = offer_said or v_offer_said[v_pos],
           offer_units = case when v_offer_said[v_pos] then v_offer_units[v_pos] else offer_units end,
           offer_price = case when v_offer_said[v_pos] then v_offer_prices[v_pos] else offer_price end,
           status = 'published',
           published_at = v_now
     where id = v_line.id;

    select * into v_post from private.post_unloading_events(v_line.id);

    v_published := v_published || jsonb_build_object(
      'invoice_line_id', v_line.id,
      'product_id', v_line.product_id,
      'ledger_rows', v_post.ledger_rows,
      'grams_posted', v_post.grams_posted
    );
    v_published_ids := v_published_ids || v_line.id;
  end loop;

  if cardinality(v_published_ids) > 0 then
    -- If a product appears on several lines, the most recently created line sets
    -- price and promo; offer and minimum come from the last one that says anything of them. The photo comes from the most recently created line that HAS
    -- one (the crate crop may have been confirmed against an older line).
    update public.products p
       set current_retail_price_per_kg = coalesce(w.final_retail_price_per_kg, 0),
           unit_price = w.final_unit_price,
           units_per_case = w.units_per_case,
           min_units = case when w.min_said then w.min_units else p.min_units end,
           iva_percent = w.iva_percent,
           -- An offer that saves nothing at the new price ends, whoever made it.
           offer_units = case when w.offer_said then case when private.offer_saves(w.final_unit_price, w.offer_units, w.offer_price) then w.offer_units end
                              when private.offer_saves(w.final_unit_price, p.offer_units, p.offer_price) then p.offer_units end,
           offer_price = case when w.offer_said then case when private.offer_saves(w.final_unit_price, w.offer_units, w.offer_price) then w.offer_price end
                              when private.offer_saves(w.final_unit_price, p.offer_units, p.offer_price) then p.offer_price end,
           is_promo = w.is_promo,
           image_url = coalesce(
             (select l2.proposed_image_url
                from public.invoice_lines l2
               where l2.id = any (v_published_ids)
                 and l2.product_id = w.product_id
                 and l2.proposed_image_url is not null
               order by l2.created_at desc, l2.id desc
               limit 1),
             p.image_url),
           is_active = true
      from (
        select distinct on (l.product_id) l.product_id, l.final_retail_price_per_kg, l.final_unit_price, l.units_per_case, l.iva_percent, l.is_promo,
               o.id is not null as offer_said, o.offer_units, o.offer_price, m.id is not null as min_said, m.min_units
          from public.invoice_lines l
          left join lateral (
            select x.id, x.offer_units, x.offer_price from public.invoice_lines x
             where x.id = any (v_published_ids) and x.product_id = l.product_id and x.offer_said
             order by x.created_at desc, x.id desc limit 1) o on true
          left join lateral (
            select x.id, y.min_units from public.invoice_lines x join unnest(v_ids, v_min_said, v_mins) as y (id, said, min_units) on y.id = x.id and y.said
             where x.id = any (v_published_ids) and x.product_id = l.product_id
             order by x.created_at desc, x.id desc limit 1) m on true
         where l.id = any (v_published_ids)
         order by l.product_id, l.created_at desc, l.id desc
      ) w
     where p.id = w.product_id;

    update public.invoices i
       set status = 'published'
     where i.status = 'draft'
       and i.id in (select l.invoice_id from public.invoice_lines l where l.id = any (v_published_ids))
       and not exists (select 1 from public.invoice_lines l2 where l2.invoice_id = i.id and l2.status <> 'published');
  end if;

  return jsonb_build_object('published', v_published, 'skipped', v_skipped);
end;
$$;

create or replace function public.ingest_parsed_invoice(p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_supplier_name text;
  v_tax_id text;
  v_invoice_number text;
  v_invoice_date date;
  v_paths text[];
  v_line jsonb;
  v_idx integer;
  v_label text;
  v_raw text[] := '{}';
  v_names text[] := '{}';
  v_categories public.product_category[] := '{}';
  v_brands text[] := '{}';
  v_crates integer[] := '{}';
  v_weights bigint[] := '{}';
  v_costs numeric[] := '{}';
  v_markups numeric[] := '{}';
  v_prices numeric[] := '{}';
  v_reviews boolean[] := '{}';
  v_ivas integer[] := '{}';
  v_asked boolean[] := '{}';
  v_printed numeric[] := '{}';
  v_cases integer[] := '{}';
  v_amounts numeric[] := '{}';
  v_unit_prices numeric[] := '{}';
  v_product public.products;
  v_new boolean;
  v_supplier_id uuid;
  v_invoice_id uuid;
  v_product_id uuid;
  v_ts timestamptz := '-infinity';
begin
  -- 1. Validate the whole payload before writing anything.
  perform private.jsonb_require_object(p_payload, 'p_payload');
  v_supplier_name := private.normalize_name(private.jsonb_text(p_payload -> 'supplier_name', 'supplier_name', 120, true));
  v_tax_id := nullif(upper(regexp_replace(
    coalesce(private.jsonb_text(p_payload -> 'supplier_tax_id', 'supplier_tax_id', 20, false), ''),
    '[^0-9A-Za-z]', '', 'g')), '');
  v_invoice_number := private.jsonb_text(p_payload -> 'invoice_number', 'invoice_number', 60, false);
  v_invoice_date := private.jsonb_date(p_payload -> 'invoice_date', 'invoice_date', false);
  v_paths := private.jsonb_text_array(p_payload -> 'source_image_paths', 'source_image_paths', 16, 512);
  perform private.jsonb_array_len(p_payload -> 'lines', 'lines', 1, 200);

  for v_line, v_idx in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_payload -> 'lines') with ordinality as e (value, ordinality)
  loop
    v_label := format('lines[%s]', v_idx - 1);
    perform private.jsonb_require_object(v_line, v_label);
    v_raw := v_raw || coalesce(private.jsonb_text(v_line -> 'raw_product_name', v_label || '.raw_product_name', 200, false), '');
    v_names := v_names || private.normalize_name(
      private.jsonb_text(v_line -> 'normalized_product_name', v_label || '.normalized_product_name', 120, true));
    v_categories := v_categories || private.jsonb_category(v_line -> 'category_bracket', v_label || '.category_bracket');
    v_brands := array_append(v_brands, private.jsonb_text(v_line -> 'brand_on_invoice', v_label || '.brand_on_invoice', 120, false));
    v_crates := v_crates || private.jsonb_int(v_line -> 'crates_bought', v_label || '.crates_bought', 1, 10000)::integer;
    -- A line without a weight is sold by unit: cases, units per case (when printed) and what the line cost.
    v_weights := array_append(v_weights, private.jsonb_int(v_line -> 'total_weight_grams', v_label || '.total_weight_grams', 1, 100000000, false));
    v_costs := array_append(v_costs, private.jsonb_num(v_line -> 'cost_per_kg', v_label || '.cost_per_kg', 0, 999.9999, 4, v_weights[v_idx] is not null));
    v_cases := array_append(v_cases, private.jsonb_int(v_line -> 'units_per_case', v_label || '.units_per_case', 1, 10000, false)::integer);
    v_amounts := array_append(v_amounts, private.jsonb_num(v_line -> 'line_amount', v_label || '.line_amount', 0, 99999999.99, 2, v_weights[v_idx] is null));
    v_unit_prices := array_append(v_unit_prices, private.jsonb_num(v_line -> 'final_unit_price', v_label || '.final_unit_price', 0.01, 999.99, 2, false));
    -- The rate printed on the line, if it is one of the three. Null = the caller asked and there is none, and then a new
    -- product may have no rate until the owner says. A caller that knows nothing of rates leaves the key out.
    v_ivas := array_append(v_ivas, private.jsonb_int(v_line -> 'iva_percent', v_label || '.iva_percent', 4, 21, false)::integer);
    v_asked := v_asked || (v_line ? 'iva_percent');
    v_printed := array_append(v_printed, private.jsonb_num(v_line -> 'iva_printed', v_label || '.iva_printed', 0, 99.9, 1, false));
    v_markups := v_markups || coalesce(
      private.jsonb_num(v_line -> 'markup_percent', v_label || '.markup_percent', -99.99, 999.99, 2, false), 35.00);
    v_prices := array_append(v_prices, private.jsonb_num(
      v_line -> 'final_retail_price_per_kg', v_label || '.final_retail_price_per_kg', 0, 999.99, 2, v_weights[v_idx] is not null));
    v_reviews := v_reviews || private.jsonb_bool(v_line -> 'needs_review', v_label || '.needs_review', false);
    if v_weights[v_idx] < v_crates[v_idx] then
      perform private.invalid_payload(format('%s.total_weight_grams no puede ser menor que crates_bought', v_label));
    end if;
  end loop;

  -- 2. Supplier, then re-scan detection on (supplier, invoice_number).
  v_supplier_id := private.upsert_supplier(v_supplier_name, v_tax_id);

  -- Unidentified facturas all share the placeholder supplier, so their numbers say nothing
  -- about re-scans (two unrelated tickets can both be "125"). A CIF that resolved to a real
  -- supplier keeps its number, and with it the duplicate check.
  if exists (select 1 from public.suppliers s
              where s.id = v_supplier_id and private.is_placeholder_supplier_name(s.name)) then
    v_invoice_number := null;
  end if;

  if v_invoice_number is not null then
    select i.id into v_invoice_id
      from public.invoices i
     where i.supplier_id = v_supplier_id and lower(i.invoice_number) = lower(v_invoice_number);
    if found then
      return private.invoice_summary(v_invoice_id, true);
    end if;
  end if;

  insert into public.invoices (supplier_id, invoice_number, invoice_date, source, source_image_paths)
  values (v_supplier_id, v_invoice_number, coalesce(v_invoice_date, (now() at time zone 'Europe/Madrid')::date), 'ai', v_paths)
  on conflict do nothing
  returning id into v_invoice_id;

  if v_invoice_id is null then
    -- A concurrent request ingested the same factura first.
    select i.id into v_invoice_id
      from public.invoices i
     where i.supplier_id = v_supplier_id and lower(i.invoice_number) = lower(v_invoice_number);
    return private.invoice_summary(v_invoice_id, true);
  end if;

  -- 3. Products + draft lines. created_at strictly increases so payload order is preserved.
  for v_idx in 1 .. coalesce(array_length(v_names, 1), 0) loop
    -- New without a weight: sold by unit, and so in "Envasados", whatever the reader made of it.
    select g.product_id, g.is_new into v_product_id, v_new from private.upsert_goods(
      v_names[v_idx],
      v_categories[v_idx],
      v_weights[v_idx] is null,
      coalesce(round(v_weights[v_idx]::numeric / v_crates[v_idx])::integer, 1000),
      coalesce(v_prices[v_idx], 0)
    ) g;
    if v_new then
      update public.products
         set units_per_case = case when v_weights[v_idx] is null then v_cases[v_idx] end,
             iva_percent = coalesce(v_ivas[v_idx], 4)
       where id = v_product_id;
    end if;
    select p.* into v_product from public.products p where p.id = v_product_id;
    -- "Revisar" only when it matters: a case size that is missing or not the usual one, or a line that contradicts how
    -- the product is sold. A doubtful rate is not in it: iva_printed and iva_percent say that, and it ends with the answer.
    v_reviews[v_idx] := v_reviews[v_idx]
      or (v_product.sold_by = 'unit' and (v_weights[v_idx] is not null or coalesce(v_cases[v_idx], v_product.units_per_case) is null or coalesce(v_cases[v_idx] <> v_product.units_per_case, false)))
      or (v_product.sold_by = 'weight' and v_weights[v_idx] is null)
      -- "Envasados" and weighed: one of the two was read wrong.
      or (v_product.sold_by = 'weight' and v_categories[v_idx] = 'Envasados');
    if v_product.sold_by = 'weight' and v_weights[v_idx] is null then
      -- The product is sold by weight and the paper gives none: its usual crate, flagged above.
      v_weights[v_idx] := v_crates[v_idx]::bigint * v_product.default_crate_weight_grams;
      v_costs[v_idx] := least(round(v_amounts[v_idx] * 1000 / v_weights[v_idx], 4), 999.9999);
      v_prices[v_idx] := v_product.current_retail_price_per_kg;
    elsif v_product.sold_by = 'unit' and v_weights[v_idx] is not null then
      v_amounts[v_idx] := round(v_weights[v_idx] * v_costs[v_idx] / 1000, 2);
    end if;
    v_ts := greatest(clock_timestamp(), v_ts + interval '1 microsecond');
    insert into public.invoice_lines (
      invoice_id, supplier_id, product_id, raw_product_name, brand_name, crates_bought, total_weight_grams,
      cost_per_kg, markup_percent, final_retail_price_per_kg, needs_review, created_at, updated_at,
      sold_by, iva_percent, iva_printed, units_per_case, line_amount, cost_per_unit, final_unit_price
    )
    values (
      v_invoice_id, v_supplier_id, v_product_id, v_raw[v_idx], v_brands[v_idx], v_crates[v_idx], case when v_product.sold_by = 'weight' then v_weights[v_idx] end,
      case when v_product.sold_by = 'weight' then v_costs[v_idx] end, v_markups[v_idx],
      case when v_product.sold_by = 'weight' then v_prices[v_idx] end, v_reviews[v_idx], v_ts, v_ts,
      v_product.sold_by,
      coalesce(v_ivas[v_idx]::smallint, case when v_asked[v_idx] and private.iva_unknown(v_product) then null else v_product.iva_percent end),
      v_printed[v_idx],
      case when v_product.sold_by = 'unit' then coalesce(v_cases[v_idx], v_product.units_per_case) end,
      case when v_product.sold_by = 'unit' then v_amounts[v_idx] end,
      case when v_product.sold_by = 'unit' then round(v_amounts[v_idx] / (v_crates[v_idx] * coalesce(v_cases[v_idx], v_product.units_per_case)), 4) end,
      case when v_product.sold_by = 'unit' then coalesce(v_unit_prices[v_idx], v_product.unit_price) end
    );
  end loop;

  return private.invoice_summary(v_invoice_id, false);
end;
$$;

create or replace function public.create_manual_item(p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_category public.product_category;
  v_cost numeric;
  v_total_weight bigint;
  v_crate_weight bigint;
  v_markup numeric;
  v_price numeric;
  v_is_promo boolean;
  v_supplier_name text;
  v_key text;
  v_value jsonb;
  v_shop_id smallint;
  v_shop_ids smallint[] := '{}';
  v_shop_crates integer[] := '{}';
  v_total_crates integer := 0;
  v_supplier_id uuid;
  v_product_id uuid;
  v_invoice_id uuid;
  v_line_id uuid;
  v_ts timestamptz := '-infinity';
  v_crates integer;
  v_iva smallint;
  v_case integer;
  v_unit_cost numeric;
  v_unit_price numeric;
  v_case_cost numeric;
  v_min integer;
  v_product public.products;
  v_unit boolean := coalesce(p_payload ->> 'sold_by', 'weight') = 'unit';
begin
  perform private.jsonb_require_object(p_payload, 'p_payload');
  v_name := private.normalize_name(private.jsonb_text(p_payload -> 'product_name', 'product_name', 120, true));
  if coalesce(p_payload ->> 'sold_by', 'weight') not in ('weight', 'unit') then
    perform private.invalid_payload('sold_by debe ser weight o unit');
  end if;
  -- By unit there is nothing to choose: it is "Envasados".
  v_category := case when v_unit and nullif(p_payload -> 'category_bracket', 'null') is null then 'Envasados'
                     else private.jsonb_category(p_payload -> 'category_bracket', 'category_bracket') end;
  if v_unit <> (v_category = 'Envasados') then
    perform private.invalid_payload('category_bracket: Envasados es lo que se vende por unidades, y solo eso');
  end if;
  v_cost := private.jsonb_num(p_payload -> 'cost_per_kg', 'cost_per_kg', 0, 999.9999, 4, not v_unit);
  v_total_weight := private.jsonb_int(p_payload -> 'total_weight_grams', 'total_weight_grams', 1, 100000000, not v_unit);
  v_case := private.jsonb_int(p_payload -> 'units_per_case', 'units_per_case', 1, 10000, v_unit)::integer;
  -- The cost of a case, as the invoice has it, or that of one unit.
  v_unit_cost := private.jsonb_num(p_payload -> 'cost_per_unit', 'cost_per_unit', 0, 999999.9999, 4, false);
  v_case_cost := private.jsonb_num(p_payload -> 'cost_per_case', 'cost_per_case', 0, 99999.99, 2, false);
  if num_nonnulls(v_unit_cost, v_case_cost) <> v_unit::integer then
    perform private.invalid_payload('El coste de una caja o el de una unidad: uno de los dos, y solo por unidades');
  end if;
  v_unit_cost := coalesce(v_unit_cost, round(v_case_cost / v_case, 4));
  v_unit_price := private.jsonb_num(p_payload -> 'final_unit_price', 'final_unit_price', 0.01, 999.99, 2, v_unit);
  perform private.check_offer(p_payload, 'offer', v_unit_price);
  v_min := private.jsonb_int(p_payload -> 'min_units', 'min_units', 0, 100000, false)::integer;
  if v_min is not null and not v_unit then
    perform private.invalid_payload('min_units: solo para lo que se vende por unidades');
  end if;
  v_iva := private.jsonb_int(p_payload -> 'iva_percent', 'iva_percent', 4, 21, false)::smallint;
  v_crate_weight := private.jsonb_int(p_payload -> 'crate_weight_grams', 'crate_weight_grams', 1, 1000000, false);
  v_markup := private.jsonb_num(p_payload -> 'markup_percent', 'markup_percent', -99.99, 999.99, 2);
  v_price := private.jsonb_num(p_payload -> 'final_retail_price_per_kg', 'final_retail_price_per_kg', 0, 999.99, 2, not v_unit);
  v_is_promo := private.jsonb_bool(p_payload -> 'is_promo', 'is_promo');
  v_supplier_name := private.normalize_name(private.jsonb_text(p_payload -> 'supplier_name', 'supplier_name', 120, false));

  perform private.jsonb_require_object(p_payload -> 'crates_by_shop', 'crates_by_shop');
  for v_key, v_value in
    select e.key, e.value from jsonb_each(p_payload -> 'crates_by_shop') as e (key, value) order by e.key
  loop
    if v_key !~ '^[0-9]{1,4}$' then
      perform private.invalid_payload(format('crates_by_shop: "%s" no es un id de tienda', v_key));
    end if;
    v_shop_id := v_key::smallint;
    v_crates := private.jsonb_int(v_value, format('crates_by_shop.%s', v_key), 0, 10000)::integer;
    if v_crates > 0 then
      perform private.require_shop(v_shop_id, true);
      v_shop_ids := v_shop_ids || v_shop_id;
      v_shop_crates := v_shop_crates || v_crates;
      v_total_crates := v_total_crates + v_crates;
    end if;
  end loop;
  if v_total_crates < 1 then
    perform private.invalid_payload('Indica al menos 1 caja en alguna tienda');
  end if;
  if v_total_weight < v_total_crates then
    perform private.invalid_payload('total_weight_grams no puede ser menor que el total de cajas');
  end if;
  v_crate_weight := coalesce(v_crate_weight, round(v_total_weight::numeric / v_total_crates)::bigint, 1000);

  if v_supplier_name is not null then
    v_supplier_id := private.upsert_supplier(v_supplier_name, null);
  end if;

  select g.product_id into v_product_id from private.upsert_goods(v_name, v_category, v_unit, v_crate_weight::integer, coalesce(v_price, 0)) g;
  -- Another form that is saving this product right now is waited for: its draft decides how it is sold.
  perform 1 from public.products p where p.id = v_product_id for no key update;
  -- Refused for a product already published in the other unit (PRODUCT_UNIT_FIXED) or with a draft in it (PRODUCT_UNIT_IN_DRAFT).
  update public.products
     set sold_by = case when v_unit then 'unit' else 'weight' end,
         category_bracket = v_category,
         current_retail_price_per_kg = case when v_unit then 0 else v_price end,
         units_per_case = null, min_units = null, unit_price = null, offer_units = null, offer_price = null
   where id = v_product_id and (sold_by = 'unit') <> v_unit;
  -- What tills never show may be set at once; the offer waits on the line for its price.
  update public.products set units_per_case = v_case where id = v_product_id and v_unit and not is_active;
  update public.products set min_units = v_min where id = v_product_id and p_payload ? 'min_units' and min_units is distinct from v_min;
  update public.products set iva_percent = v_iva where id = v_product_id and v_iva is not null and iva_percent <> v_iva and not is_active;
  -- The owner typed these explicitly: they override what the catalog had.
  update public.products
     set default_crate_weight_grams = v_crate_weight::integer,
         category_bracket = v_category
   where id = v_product_id
     and not v_unit
     and (default_crate_weight_grams <> v_crate_weight or category_bracket <> v_category);
  select p.* into v_product from public.products p where p.id = v_product_id;

  insert into public.invoices (supplier_id, source, invoice_date)
  values (v_supplier_id, 'manual', (now() at time zone 'Europe/Madrid')::date)
  returning id into v_invoice_id;

  insert into public.invoice_lines (
    invoice_id, supplier_id, product_id, raw_product_name, crates_bought, total_weight_grams,
    cost_per_kg, markup_percent, final_retail_price_per_kg, is_promo,
    sold_by, iva_percent, units_per_case, line_amount, cost_per_unit, final_unit_price, offer_said, offer_units, offer_price
  )
  values (
    v_invoice_id, v_supplier_id, v_product_id, v_name, v_total_crates, v_total_weight,
    v_cost, v_markup, v_price, v_is_promo,
    case when v_unit then 'unit' else 'weight' end,
    -- As in ingest_parsed_invoice: null for "he was asked and has not said", absent for a form that does not ask.
    coalesce(v_iva, case when p_payload ? 'iva_percent' and private.iva_unknown(v_product) then null else v_product.iva_percent end),
    v_case, v_case_cost * v_total_crates, v_unit_cost, v_unit_price,
    p_payload ? 'offer_units', (p_payload ->> 'offer_units')::numeric::integer, (p_payload ->> 'offer_price')::numeric
  )
  returning id into v_line_id;

  -- One event per shop, created_at strictly increasing (deterministic posting order).
  for v_n in 1 .. cardinality(v_shop_ids) loop
    v_ts := greatest(clock_timestamp(), v_ts + interval '1 microsecond');
    insert into public.unloading_events (invoice_line_id, shop_id, ai_detected_crates, confirmed_crates, created_at)
    values (v_line_id, v_shop_ids[v_n], null, v_shop_crates[v_n], v_ts);
  end loop;

  return jsonb_build_object('invoice_id', v_invoice_id, 'invoice_line_id', v_line_id, 'product_id', v_product_id);
end;
$$;


-- As in 20261229000400, but a price changed on its own ends such an offer, instead of refusing or leaving it.
create or replace function public.set_product_price(p_product_id uuid, p_price jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_product public.products;
  v_kg numeric;
  v_unit numeric;
  v_promo boolean := null;
begin
  perform private.jsonb_require_object(p_price, 'p_price');
  select p.* into v_product from public.products p where p.id = p_product_id for no key update;
  if not found or not v_product.is_active then
    raise exception 'UNKNOWN_PRODUCT' using detail = 'El producto no está publicado', errcode = 'P0001';
  end if;
  v_kg := private.jsonb_num(p_price -> 'price_per_kg', 'price_per_kg', 0.01, 999.99, 2, false);
  v_unit := private.jsonb_num(p_price -> 'unit_price', 'unit_price', 0.01, 999.99, 2, false);
  if p_price ? 'is_promo' then
    v_promo := private.jsonb_bool(p_price -> 'is_promo', 'is_promo');
  end if;
  if (v_kg is not null and v_product.sold_by <> 'weight') or (v_unit is not null and v_product.sold_by <> 'unit')
     or (p_price ? 'offer' and v_product.sold_by <> 'unit')
     or (v_kg is null and v_unit is null and v_promo is null and not p_price ? 'offer') then
    perform private.invalid_payload('El precio no corresponde a cómo se vende el producto');
  end if;
  if p_price ? 'offer' then
    v_product.offer_units := private.jsonb_int(p_price #> '{offer,units}', 'offer.units', 2, 100, jsonb_typeof(p_price -> 'offer') = 'object');
    v_product.offer_price := private.jsonb_num(p_price #> '{offer,price}', 'offer.price', 0.01, 99999.99, 2, jsonb_typeof(p_price -> 'offer') = 'object');
  end if;
  v_product.unit_price := coalesce(v_unit, v_product.unit_price);
  -- As when a price is published: an offer he is not typing now ends if it saves nothing at the new price.
  if v_unit is not null and not p_price ? 'offer' and not private.offer_saves(v_unit, v_product.offer_units, v_product.offer_price) then
    v_product.offer_units := null;
    v_product.offer_price := null;
  end if;
  if v_product.offer_price > v_product.offer_units * v_product.unit_price then
    raise exception 'OFFER_DEARER' using detail = 'La oferta sale más cara que las unidades sueltas', errcode = 'P0001';
  end if;
  perform set_config('huerta.price_source', case when v_kg is null and v_unit is null then 'offer' else 'direct' end, true);
  update public.products
     set current_retail_price_per_kg = coalesce(v_kg, current_retail_price_per_kg),
         unit_price = v_product.unit_price, offer_units = v_product.offer_units, offer_price = v_product.offer_price,
         is_promo = coalesce(v_promo, is_promo)
   where id = p_product_id;
  perform set_config('huerta.price_source', '', true);
  return (select to_jsonb(x) - 'id' from public.product_prices x where x.product_id = p_product_id order by x.id desc limit 1);
end;
$$;

-- 5. The minimum, and a line read the wrong way ------------------------------------------------------------------------------------
create or replace function public.set_min_units(p_product_id uuid, p_min_units integer)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sold_by text;
begin
  if p_min_units not between 0 and 100000 then
    perform private.invalid_payload('p_min_units: de 0 a 100000, o null para quitarlo');
  end if;
  select p.sold_by into v_sold_by from public.products p where p.id = p_product_id for no key update;
  if not found then
    raise exception 'UNKNOWN_PRODUCT' using detail = format('No existe el producto %s', p_product_id), errcode = 'P0001';
  end if;
  if v_sold_by <> 'unit' then
    perform private.invalid_payload('Solo lo que se vende por unidades tiene mínimo');
  end if;
  update public.products set min_units = p_min_units where id = p_product_id and min_units is distinct from p_min_units;
end;
$$;
comment on function public.set_min_units(uuid, integer) is
  'The units at or below which a shop needs more ("Compra"); null takes the minimum away. For the owner. Errors: UNKNOWN_PRODUCT, INVALID_PAYLOAD.';

-- What a line proposes to charge: its cost with tax and its markup, as applyMarkup() in src/lib/money.ts. Null without a cost or
-- a rate, or where no price can be that.
create or replace function private.proposed_price(p_cost numeric, p_iva_percent smallint, p_markup_percent numeric)
returns numeric
language sql
immutable
security definer
set search_path = ''
as $$
  select case when x.price between 0.01 and 999.99 then x.price end
    from (select round(private.true_cost(p_cost, p_iva_percent) * (100 + p_markup_percent) / 100, 2) as price) x
$$;

-- "Se vende por peso" / "Se vende por unidades" on a draft that was read the wrong way. What the line cost stays; the rest is
-- worked out again. A product nobody has published goes with it, and so do its other drafts, which would otherwise hold it
-- back for ever: of those nobody has said the case or the weight, so they ask for it ("Revisar").
create or replace function public.set_draft_sold_by(
  p_invoice_line_id uuid, p_sold_by text, p_units_per_case integer default null, p_total_weight_grams bigint default null,
  p_category_bracket public.product_category default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unit boolean := p_sold_by = 'unit';
  v_line public.invoice_lines;
  v_product public.products;
  v_product_id uuid;
  v_crate integer;
  v_weight bigint;
  v_case integer;
  v_amount numeric;
  v_cost numeric;
  v_iva smallint;
  v_changed jsonb := '[]';
begin
  if p_sold_by is null or p_sold_by not in ('weight', 'unit') then
    perform private.invalid_payload('p_sold_by debe ser weight o unit');
  end if;
  if p_units_per_case not between 1 and 10000 or p_total_weight_grams not between 1 and 100000000 then
    perform private.invalid_payload('Unidades por caja (1 a 10000) o peso total en gramos (1 a 100000000)');
  end if;
  if (v_unit and num_nonnulls(p_total_weight_grams, p_category_bracket) > 0) or (not v_unit and p_units_per_case is not null) or p_category_bracket = 'Envasados' then
    perform private.invalid_payload('El peso y la categoría son de lo que se pesa; las unidades por caja, de los envasados');
  end if;

  select l.product_id into v_product_id from public.invoice_lines l where l.id = p_invoice_line_id;
  if not found then
    raise exception 'INVOICE_LINE_NOT_FOUND' using detail = format('No existe la línea %s', p_invoice_line_id), errcode = 'P0001';
  end if;
  -- As publish_invoice_lines: lines in id order, then the product.
  perform 1 from public.invoice_lines l where l.id = p_invoice_line_id or (l.product_id = v_product_id and l.status = 'draft') order by l.id for update;
  select p.* into v_product from public.products p where p.id = v_product_id for no key update;
  select l.* into v_line from public.invoice_lines l where l.id = p_invoice_line_id;
  if v_product.sold_by <> p_sold_by and (v_product.is_active or v_line.status = 'published') then
    raise exception 'PRODUCT_UNIT_FIXED' using detail = format('%s ya se ha publicado', v_product.name), errcode = 'P0001';
  end if;
  if v_line.status = 'published' then
    raise exception 'INVOICE_LINE_PUBLISHED' using detail = format('La línea %s ya está publicada', v_line.id), errcode = 'P0001';
  end if;
  if v_line.sold_by = 'weight' and not v_unit then
    -- A retry after a lost answer. Another weight for a weighed line is not this function's.
    if v_line.total_weight_grams is distinct from coalesce(p_total_weight_grams, v_line.total_weight_grams) then
      perform private.invalid_payload('Esa línea ya se vende por peso');
    end if;
    return jsonb_build_object('invoice_line_id', v_line.id, 'product_id', v_product_id, 'sold_by', p_sold_by, 'changed', v_changed);
  end if;
  if not v_unit and coalesce(p_total_weight_grams, 0) < v_line.crates_bought then
    perform private.invalid_payload('Falta el peso total, y no puede ser menor que el número de cajas');
  end if;
  v_crate := round(p_total_weight_grams::numeric / v_line.crates_bought)::integer;

  for v_line in
    select l.* from public.invoice_lines l
     where l.id = p_invoice_line_id or (v_product.sold_by <> p_sold_by and l.product_id = v_product_id and l.status = 'draft' and l.sold_by <> p_sold_by)
     order by l.id
  loop
    v_amount := coalesce(v_line.line_amount, round(v_line.total_weight_grams * v_line.cost_per_kg / 1000, 2),
                         round(v_line.cost_per_unit * v_line.crates_bought * v_line.units_per_case, 2));
    -- A rate somebody said stays; the 4 % that fruit gets without being asked does not follow into goods that must be asked about.
    v_iva := case when v_line.iva_percent <> 4 or v_line.iva_printed = v_line.iva_percent then v_line.iva_percent
                  when v_product.is_active or (not v_unit and coalesce(p_category_bracket, 'Otros') in ('Fruta', 'Verdura', 'Hortaliza')) then v_product.iva_percent end;
    if v_unit then
      -- A line that is by unit already and names no case keeps the one it has.
      v_case := case when v_line.id = p_invoice_line_id then coalesce(p_units_per_case, v_line.units_per_case, case when v_product.sold_by = 'unit' then v_product.units_per_case end) end;
      v_cost := round(v_amount / (v_line.crates_bought * v_case), 4);
      if v_line.sold_by = 'unit' then
        v_iva := v_line.iva_percent;
      end if;
      update public.invoice_lines
         set sold_by = 'unit', total_weight_grams = null, cost_per_kg = null, final_retail_price_per_kg = null,
             units_per_case = v_case, line_amount = v_amount, cost_per_unit = v_cost, iva_percent = v_iva,
             final_unit_price = case when v_line.sold_by = 'unit' then final_unit_price else private.proposed_price(v_cost, v_iva, markup_percent) end,
             needs_review = v_case is null
       where id = v_line.id;
    else
      v_weight := case when v_line.id = p_invoice_line_id then p_total_weight_grams else v_line.crates_bought::bigint * v_crate end;
      v_cost := round(v_amount * 1000 / v_weight, 4);
      if v_cost is null or v_cost > 999.9999 then
        perform private.invalid_payload('No se sabe lo que costó, o con ese peso el kilo costaría más de 999,99 €');
      end if;
      update public.invoice_lines
         set sold_by = 'weight', units_per_case = null, line_amount = null, cost_per_unit = null, final_unit_price = null,
             offer_said = false, offer_units = null, offer_price = null,
             total_weight_grams = v_weight, cost_per_kg = v_cost, iva_percent = v_iva,
             -- 0 = no price yet, as for every line whose rate nobody has said.
             final_retail_price_per_kg = coalesce(private.proposed_price(v_cost, v_iva, markup_percent), 0),
             needs_review = v_line.id <> p_invoice_line_id
       where id = v_line.id;
    end if;
    v_changed := v_changed || to_jsonb(v_line.id);
  end loop;

  if v_product.sold_by <> p_sold_by then
    -- private.products_guard refuses it if anything was stocked, sold or published meanwhile, or a draft of the other way came in.
    update public.products
       set sold_by = p_sold_by,
           category_bracket = case when v_unit then 'Envasados' else coalesce(p_category_bracket, 'Otros') end,
           default_crate_weight_grams = case when v_unit then default_crate_weight_grams else v_crate end,
           current_retail_price_per_kg = 0,
           units_per_case = p_units_per_case, min_units = null, unit_price = null, offer_units = null, offer_price = null
     where id = v_product_id;
  end if;
  return jsonb_build_object('invoice_line_id', p_invoice_line_id, 'product_id', v_product_id, 'sold_by', p_sold_by, 'changed', v_changed);
end;
$$;
comment on function public.set_draft_sold_by(uuid, text, integer, bigint, public.product_category) is
  'Turns a draft line, and its product with its other drafts if nothing of it was ever published, into goods by weight '
  '(p_total_weight_grams, p_category_bracket: "Otros" if not said) or by unit (p_units_per_case, null = still to be said). Returns '
  '{invoice_line_id, product_id, sold_by, changed: [line ids]}. For the owner. Errors: INVALID_PAYLOAD, INVOICE_LINE_NOT_FOUND, '
  'INVOICE_LINE_PUBLISHED, PRODUCT_UNIT_FIXED, PRODUCT_UNIT_IN_DRAFT, CRATE_WEIGHT_INVALID.';


-- 6. Lists that leave packaged goods out while they are not used -----------------------------------------------------------------
-- As in 20261231000000, but for packaged goods: their default hangs on the tills, and private.scale_prices asks here since when
-- they are used. Whatever version of that function is current gets the answer; p_default counts for nothing then.
create or replace function private.switch_times(p_key text, p_default boolean)
returns table (from_at timestamptz, until_at timestamptz, is_on boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with standard as (
    select coalesce((select f.enabled from public.feature_settings f where f.key = p_key and f.shop_id is null and f.baseline), p_default) as enabled
  ),
  c as (
    select x.changed_at, x.id, x.old_enabled, x.new_enabled from public.feature_setting_changes x where x.key = p_key and x.shop_id is null
  ),
  states as (
    (select '-infinity'::timestamptz as at, 0::bigint as id, c.old_enabled as enabled from c order by c.changed_at, c.id limit 1)
    union all
    select c.changed_at, c.id, c.new_enabled from c
    union all
    select '-infinity', 0, (select f.enabled from public.feature_settings f where f.key = p_key and f.shop_id is null and not f.baseline)
     where not exists (select 1 from c)
  )
  select s.at, lead(s.at, 1, 'infinity') over (order by s.at, s.id), coalesce(s.enabled, d.enabled) from states s, standard d
   where p_key <> 'packaged_goods'
  union all
  -- Off before they began, and as they are now since then: a break in between is no new beginning.
  select '-infinity'::timestamptz, coalesce(g.since, 'infinity'), false from (select private.packaged_goods_since() as since) g where p_key = 'packaged_goods' and g.since is distinct from '-infinity'
  union all
  select g.since, 'infinity'::timestamptz, true from (select private.packaged_goods_since() as since) g where p_key = 'packaged_goods' and g.since is not null
$$;

-- As in 20261230200000, without packaged goods while they are not used.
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
       -- Packaged goods only while they are used: a tablet cannot show them otherwise, and the list would never be done.
       and (p.sold_by = 'weight' or (select private.packaged_goods_on(now())))
       and (coalesce(s.grams, s.units) < 0
            or (r.value > 0 and (k.counted_at is null or private.madrid_day(k.counted_at) < (select t.day from third t))))
     order by 2, 3, p.id
     limit p_max
  )
  select coalesce(array_agg(x.id order by x.grp, x.weight, x.id), '{}') from ranked x
$$;

revoke all on all functions in schema private from public;
revoke all on function public.set_min_units(uuid, integer) from public, anon, authenticated;
revoke all on function public.set_draft_sold_by(uuid, text, integer, bigint, public.product_category) from public, anon, authenticated;
grant execute on function public.set_min_units(uuid, integer) to service_role;
grant execute on function public.set_draft_sold_by(uuid, text, integer, bigint, public.product_category) to service_role;

-- =============================================================================
-- Invoices, the manual form and publishing with IVA per line and goods by the case; leftover
-- crates that stay listed until closed; a price changed without an invoice. The three functions keep their
-- names and arguments; a payload written before this migration gives the same result.
-- Publishing now locks its shops in id order before it posts anything. Re-runnable.
-- =============================================================================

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
  end loop;

  -- Lock every requested line in a deterministic order (by id) to avoid deadlocks
  -- with concurrent publishes / unloadings.
  perform 1 from public.invoice_lines l where l.id = any (v_ids) order by l.id for update;

  -- Then every shop these lines will post to, in id order: a line's own order would let two publishes,
  -- or a publish and a transfer, each hold the shop the other needs.
  perform private.lock_shop_stock(array(
    select distinct e.shop_id from public.unloading_events e where e.invoice_line_id = any (v_ids) and e.posted_to_ledger_at is null));

  select coalesce(jsonb_agg(jsonb_build_object('invoice_line_id', x.id, 'reason', 'NOT_FOUND') order by x.n), '[]'::jsonb)
    into v_skipped
    from unnest(v_ids) with ordinality as x (id, n)
   where not exists (select 1 from public.invoice_lines l where l.id = x.id);

  for v_line in
    select l.id, l.product_id, l.status, l.sold_by, l.units_per_case, l.line_amount, l.crates_bought, l.cost_per_unit
      from public.invoice_lines l where l.id = any (v_ids) order by l.id
  loop
    if v_line.status <> 'draft' then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'ALREADY_PUBLISHED');
      continue;
    end if;

    v_pos := array_position(v_ids, v_line.id);
    if (v_line.sold_by = 'unit') <> (v_unit_prices[v_pos] is not null) then
      perform private.invalid_payload(format('p_items[%s]: el precio no corresponde a cómo se vende', v_pos - 1));
    end if;
    -- A case size nobody gave is never guessed: the line stays a draft.
    if v_line.sold_by = 'unit' and (coalesce(v_cases[v_pos], v_line.units_per_case) is null or coalesce(v_line.line_amount, v_line.cost_per_unit) is null) then
      v_skipped := v_skipped || jsonb_build_object('invoice_line_id', v_line.id, 'reason', 'CASE_SIZE_MISSING');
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
    -- Product rows locked in id order as well; FOR NO KEY UPDATE does not block
    -- concurrent sales (their FK checks take FOR KEY SHARE).
    perform 1
       from public.products p
      where p.id in (select l.product_id from public.invoice_lines l where l.id = any (v_published_ids))
      order by p.id
        for no key update;

    -- If a product appears on several lines, the most recently created line sets
    -- price and promo. The photo comes from the most recently created line that HAS
    -- one (the crate crop may have been confirmed against an older line).
    update public.products p
       set current_retail_price_per_kg = coalesce(w.final_retail_price_per_kg, 0),
           unit_price = w.final_unit_price,
           units_per_case = w.units_per_case,
           iva_percent = w.iva_percent,
           -- A new price below what the offer saves would make the offer dearer than single units.
           offer_units = case when p.offer_price <= p.offer_units * w.final_unit_price then p.offer_units end,
           offer_price = case when p.offer_price <= p.offer_units * w.final_unit_price then p.offer_price end,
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
        select distinct on (l.product_id) l.product_id, l.final_retail_price_per_kg, l.final_unit_price, l.units_per_case, l.iva_percent, l.is_promo
          from public.invoice_lines l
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
    -- The rate printed on the line, if any.
    v_ivas := array_append(v_ivas, private.jsonb_int(v_line -> 'iva_percent', v_label || '.iva_percent', 4, 21, false)::integer);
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
    v_new := not exists (select 1 from public.products p where lower(btrim(p.name)) = lower(v_names[v_idx]));
    v_product_id := private.upsert_product(
      v_names[v_idx],
      v_categories[v_idx],
      coalesce(round(v_weights[v_idx]::numeric / v_crates[v_idx])::integer, 1000),
      coalesce(v_prices[v_idx], 0)
    );
    if v_new then
      update public.products
         set sold_by = case when v_weights[v_idx] is null then 'unit' else 'weight' end,
             units_per_case = case when v_weights[v_idx] is null then v_cases[v_idx] end,
             iva_percent = coalesce(v_ivas[v_idx], 4)
       where id = v_product_id and not is_active;
    end if;
    select p.* into v_product from public.products p where p.id = v_product_id;
    -- "Revisar" only when it matters: another rate than the product's, or a new product, not fruit or greens,
    -- whose rate nobody printed; and a case size that is missing or not the usual one.
    v_reviews[v_idx] := v_reviews[v_idx]
      or coalesce(v_ivas[v_idx] <> v_product.iva_percent, v_new and v_product.category_bracket::text not in ('Fruta', 'Verdura', 'Hortaliza'))
      or (v_product.sold_by = 'unit' and (v_weights[v_idx] is not null or coalesce(v_cases[v_idx], v_product.units_per_case) is null or coalesce(v_cases[v_idx] <> v_product.units_per_case, false)))
      or (v_product.sold_by = 'weight' and v_weights[v_idx] is null);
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
      sold_by, iva_percent, units_per_case, line_amount, cost_per_unit, final_unit_price
    )
    values (
      v_invoice_id, v_supplier_id, v_product_id, v_raw[v_idx], v_brands[v_idx], v_crates[v_idx], case when v_product.sold_by = 'weight' then v_weights[v_idx] end,
      case when v_product.sold_by = 'weight' then v_costs[v_idx] end, v_markups[v_idx],
      case when v_product.sold_by = 'weight' then v_prices[v_idx] end, v_reviews[v_idx], v_ts, v_ts,
      v_product.sold_by, coalesce(v_ivas[v_idx]::smallint, v_product.iva_percent),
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
  v_unit boolean := coalesce(p_payload ->> 'sold_by', 'weight') = 'unit';
begin
  perform private.jsonb_require_object(p_payload, 'p_payload');
  v_name :=private.normalize_name(private.jsonb_text(p_payload -> 'product_name', 'product_name', 120, true));
  v_category := private.jsonb_category(p_payload -> 'category_bracket', 'category_bracket');
  if coalesce(p_payload ->> 'sold_by', 'weight') not in ('weight', 'unit') then
    perform private.invalid_payload('sold_by debe ser weight o unit');
  end if;
  v_cost := private.jsonb_num(p_payload -> 'cost_per_kg', 'cost_per_kg', 0, 999.9999, 4, not v_unit);
  v_total_weight := private.jsonb_int(p_payload -> 'total_weight_grams', 'total_weight_grams', 1, 100000000, not v_unit);
  v_case := private.jsonb_int(p_payload -> 'units_per_case', 'units_per_case', 1, 10000, v_unit)::integer;
  v_unit_cost := private.jsonb_num(p_payload -> 'cost_per_unit', 'cost_per_unit', 0, 999999.9999, 4, v_unit);
  v_unit_price := private.jsonb_num(p_payload -> 'final_unit_price', 'final_unit_price', 0.01, 999.99, 2, v_unit);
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

  v_product_id := private.upsert_product(v_name, v_category, v_crate_weight::integer, coalesce(v_price, 0));
  -- Refused (PRODUCT_UNIT_FIXED) for a product already published in the other unit.
  update public.products
     set sold_by = case when v_unit then 'unit' else 'weight' end,
         current_retail_price_per_kg = case when v_unit then 0 else current_retail_price_per_kg end
   where id = v_product_id and (sold_by = 'unit') <> v_unit;
  update public.products set iva_percent = v_iva where id = v_product_id and v_iva is not null and iva_percent <> v_iva and not is_active;
  -- The owner typed these explicitly: they override what the catalog had.
  update public.products
     set default_crate_weight_grams = v_crate_weight::integer,
         category_bracket = v_category
   where id = v_product_id
     and not v_unit
     and (default_crate_weight_grams <> v_crate_weight or category_bracket <> v_category);

  insert into public.invoices (supplier_id, source, invoice_date)
  values (v_supplier_id, 'manual', (now() at time zone 'Europe/Madrid')::date)
  returning id into v_invoice_id;

  insert into public.invoice_lines (
    invoice_id, supplier_id, product_id, raw_product_name, crates_bought, total_weight_grams,
    cost_per_kg, markup_percent, final_retail_price_per_kg, is_promo,
    sold_by, iva_percent, units_per_case, cost_per_unit, final_unit_price
  )
  values (
    v_invoice_id, v_supplier_id, v_product_id, v_name, v_total_crates, v_total_weight,
    v_cost, v_markup, v_price, v_is_promo,
    case when v_unit then 'unit' else 'weight' end, coalesce(v_iva, (select p.iva_percent from public.products p where p.id = v_product_id)),
    v_case, v_unit_cost, v_unit_price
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

-- "No llegaron" / "Error al apuntar", or null to open the line again. Never touches stock.
create or replace function public.close_leftover_line(p_invoice_line_id uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_reason is not null and p_reason not in ('not_arrived', 'entry_error') then
    perform private.invalid_payload('p_reason debe ser not_arrived, entry_error o null');
  end if;
  update public.invoice_lines
     set leftover_closed_at = case when p_reason is null then null else now() end, leftover_closed_reason = p_reason
   where id = p_invoice_line_id and status = 'published' and crates_unloaded < crates_bought;
  if not found then
    raise exception 'INVOICE_LINE_NOT_FOUND' using detail = format('No hay cajas por descargar en la línea %s', p_invoice_line_id), errcode = 'P0001';
  end if;
end;
$$;

-- Changes a published price without an invoice. Never touches stock; product_prices keeps the old one.
-- p_price: {price_per_kg} | {unit_price} | {offer: {units, price} | null}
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
begin
  perform private.jsonb_require_object(p_price, 'p_price');
  select p.* into v_product from public.products p where p.id = p_product_id for no key update;
  if not found or not v_product.is_active then
    raise exception 'UNKNOWN_PRODUCT' using detail = 'El producto no está publicado', errcode = 'P0001';
  end if;
  v_kg := private.jsonb_num(p_price -> 'price_per_kg', 'price_per_kg', 0.01, 999.99, 2, false);
  v_unit := private.jsonb_num(p_price -> 'unit_price', 'unit_price', 0.01, 999.99, 2, false);
  if (v_kg is not null and v_product.sold_by <> 'weight') or (v_unit is not null and v_product.sold_by <> 'unit')
     or (p_price ? 'offer' and v_product.sold_by <> 'unit')
     or (v_kg is null and v_unit is null and not p_price ? 'offer') then
    perform private.invalid_payload('El precio no corresponde a cómo se vende el producto');
  end if;
  if p_price ? 'offer' then
    v_product.offer_units := private.jsonb_int(p_price #> '{offer,units}', 'offer.units', 2, 100, jsonb_typeof(p_price -> 'offer') = 'object');
    v_product.offer_price := private.jsonb_num(p_price #> '{offer,price}', 'offer.price', 0.01, 99999.99, 2, jsonb_typeof(p_price -> 'offer') = 'object');
  end if;
  v_product.unit_price := coalesce(v_unit, v_product.unit_price);
  if v_product.offer_price > v_product.offer_units * v_product.unit_price then
    raise exception 'OFFER_DEARER' using detail = 'La oferta sale más cara que las unidades sueltas', errcode = 'P0001';
  end if;
  perform set_config('huerta.price_source', case when v_kg is null and v_unit is null then 'offer' else 'direct' end, true);
  update public.products
     set current_retail_price_per_kg = coalesce(v_kg, current_retail_price_per_kg),
         unit_price = v_product.unit_price, offer_units = v_product.offer_units, offer_price = v_product.offer_price
   where id = p_product_id;
  perform set_config('huerta.price_source', '', true);
  return (select to_jsonb(x) - 'id' from public.product_prices x where x.product_id = p_product_id order by x.id desc limit 1);
end;
$$;

revoke all on all functions in schema private from public;
revoke all on function public.close_leftover_line(uuid, text) from public, anon, authenticated;
revoke all on function public.set_product_price(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.close_leftover_line(uuid, text) to service_role;
grant execute on function public.set_product_price(uuid, jsonb) to service_role;

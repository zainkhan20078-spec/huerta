-- =============================================================================
-- The products of a shop's own scale ("Añadir productos", feature E3) and the prices it may still have had (K3). Re-runnable.
--
-- A scale in the payload of 'scale_sales' may carry `products` (ScaleProductsSchema, src/lib/closing/events.ts):
--   { articles, grams?, amount, no_product?, returns?, discounts?,
--     rows: [ { product_id?, code?, plu?, name?, grams | units, amount, operations? } ] }
-- They are booked only if they are the takings of that scale:
--   rows + no_product - returns - discounts = printed_total, and rows = amount, grams and articles as printed.
-- Up to 1 % may be missing of each sum, and is asked about ('unexplained'); more is SCALE_TOTALS_MISMATCH and nothing is stored.
-- Only the owner types them, for a paper of one day. A day is known product by product (has_products) only when every scale
-- that was used has them, and no more than a tenth of its money has no product, rows without one included: 20 EUR under a total of
-- 592 EUR never make a day known (DECISIONS 24).
-- =============================================================================

-- 1. Rows ---------------------------------------------------------------------------------------------------------------------------
-- A paper that still held another day has no products: they would be of both.
alter table public.scale_reports drop constraint if exists scale_reports_products_one_day;
alter table public.scale_reports add constraint scale_reports_products_one_day check (deducts_day is null or printed_amount is null);

create or replace function private.booking_has_rows(p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.scale_reports r where r.booking_id = p_booking_id and r.printed_amount is not null)
$$;

-- A booking that no longer stands gives back what its rows took: a row against each, at the same time (docs/DATABASE.md §2).
create or replace function private.unpost_scale_rows(p_booking_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform private.reverse_ledger_row(l.id, 'Balanza corregida')
     from public.scale_reports r
     join public.scale_report_rows w on w.report_id = r.id
     join public.inventory_ledger l on l.movement_type = 'sale' and l.reference_id = w.id and l.corrects_id is null
    where r.booking_id = p_booking_id
    order by l.id;
end;
$$;

-- What units come to on a scale. It gives a price per unit from offer_units on (scaleOfferPrice in src/lib/money.ts), ticket by
-- ticket, and a day's row does not say how many tickets there were: so anything between all at the offer and all single is
-- right. Returns the right amount nearest to p_amount: p_amount itself if it is one. scaleAmountRange() in src/lib/money.ts.
create or replace function private.scale_list_total(p_units integer, p_unit_price numeric, p_offer_units integer, p_offer_price numeric, p_amount numeric)
returns numeric
language sql
immutable
security definer
set search_path = ''
as $$
  select greatest(least(p_amount, p_units * p_unit_price),
                  p_units * case when p_units >= p_offer_units and floor(p_offer_price * 100 / p_offer_units) > 0
                                 then floor(p_offer_price * 100 / p_offer_units) / 100 else p_unit_price end)
   where p_unit_price is not null
$$;

-- Stores the products of a report and links the codes. Returns what is missing of the paper: {amount, grams, takings}.
create or replace function private.book_scale_rows(p_report_id uuid, p_products jsonb, p_label text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_report public.scale_reports;
  v_booking public.scale_bookings;
  v_articles integer;
  v_grams bigint;
  v_amount numeric;
  v_no_product numeric;
  v_returns numeric;
  v_discounts numeric;
  v_row jsonb;
  v_row_label text;
  v_n integer;
  v_code text;
  v_codes text[] := '{}';
  v_later text[];
  v_product public.products;
  v_row_grams bigint;
  v_row_units integer;
  v_row_amount numeric;
  v_sum_grams bigint := 0;
  v_sum_amount numeric := 0;
  v_price public.product_prices;
  v_cost record;
  v_day_end timestamptz;
  v_missing numeric;
  v_refused text;
begin
  select r.* into v_report from public.scale_reports r where r.id = p_report_id;
  select b.* into v_booking from public.scale_bookings b where b.id = v_report.booking_id;
  v_day_end := (v_booking.day_to + 1)::timestamp at time zone 'Europe/Madrid';
  -- The codes of later evenings that stand: what they mean now is said there.
  v_later := array(select distinct w.code from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id join public.scale_report_rows w on w.report_id = r.id
                    where b.shop_id = v_booking.shop_id and b.replaced_at is null and b.day_to > v_booking.day_to and w.code is not null);
  perform private.jsonb_require_object(p_products, p_label);
  v_articles := private.jsonb_int(p_products -> 'articles', p_label || '.articles', 1, 1000)::integer;
  v_grams := private.jsonb_int(p_products -> 'grams', p_label || '.grams', 0, 100000000, false);
  v_amount := private.jsonb_num(p_products -> 'amount', p_label || '.amount', 0, 99999.99, 2);
  v_no_product := private.jsonb_num(p_products -> 'no_product', p_label || '.no_product', 0, 99999.99, 2, false);
  v_returns := private.jsonb_num(p_products -> 'returns', p_label || '.returns', 0, 99999.99, 2, false);
  v_discounts := private.jsonb_num(p_products -> 'discounts', p_label || '.discounts', 0, 99999.99, 2, false);
  update public.scale_reports
     set printed_articles = v_articles, printed_grams = v_grams, printed_amount = v_amount,
         no_product_amount = v_no_product, returns_amount = v_returns, discounts_amount = v_discounts
   where id = p_report_id;

  perform private.jsonb_array_len(p_products -> 'rows', p_label || '.rows', 1, 1000);
  for v_row, v_n in select e.value, e.ordinality::integer from jsonb_array_elements(p_products -> 'rows') with ordinality as e (value, ordinality) loop
    v_row_label := format('%s.rows[%s]', p_label, v_n - 1);
    perform private.jsonb_require_object(v_row, v_row_label);
    v_row_grams := private.jsonb_int(v_row -> 'grams', v_row_label || '.grams', 1, 100000000, false);
    v_row_units := private.jsonb_int(v_row -> 'units', v_row_label || '.units', 1, 100000, false)::integer;
    v_row_amount := private.jsonb_num(v_row -> 'amount', v_row_label || '.amount', 0, 99999.99, 2);
    if num_nonnulls(v_row_grams, v_row_units) <> 1 then
      perform private.invalid_payload(v_row_label || ': el peso o las unidades, uno de los dos');
    end if;
    -- The paper has each article once: the same code twice is a line typed twice.
    v_code := private.jsonb_text(v_row -> 'code', v_row_label || '.code', 20, false);
    if v_code = any (v_codes) then
      perform private.invalid_payload(format('%s: el código %s está dos veces', v_row_label, v_code));
    end if;
    v_codes := v_codes || v_code;

    v_product := null;
    v_price := null;
    v_cost := null;
    if nullif(v_row -> 'product_id', 'null') is not null then
      select x.* into v_product from public.products x where x.id = private.jsonb_uuid(v_row -> 'product_id', v_row_label || '.product_id');
      if not found then
        raise exception 'UNKNOWN_PRODUCT' using detail = v_row_label, errcode = 'P0001';
      end if;
      if (v_product.sold_by = 'unit') <> (v_row_units is not null) then
        perform private.invalid_payload(format('%s: %s se vende %s', v_row_label, v_product.name, case v_product.sold_by when 'unit' then 'por unidades' else 'por peso' end));
      end if;
      -- The price when the shop shut: one published later that evening is tomorrow's.
      v_price := private.unit_price_then(v_product.id, private.day_over_at(v_booking.day_to));
      -- The cost of that day; for goods sold before their price was published, the first one after it.
      select il.cost_per_kg, il.cost_per_unit, il.iva_percent into v_cost
        from public.invoice_lines il
       where il.product_id = v_product.id and il.status = 'published'
       order by (il.published_at < v_day_end) desc, case when il.published_at < v_day_end then il.published_at end desc,
                il.published_at, il.created_at desc, il.id desc
       limit 1;
      if not found then
        select null::numeric as cost_per_kg, null::numeric as cost_per_unit, null::smallint as iva_percent into v_cost;
      end if;
    else
      -- Huerta does not know what it is: money of the day, no product and no stock.
      select null::numeric as cost_per_kg, null::numeric as cost_per_unit, null::smallint as iva_percent into v_cost;
    end if;
    insert into public.scale_report_rows (report_id, line_no, code, plu, printed_name, product_id, operations, grams, units, amount,
                                          list_price_per_kg, list_line_total, cost_per_kg_snapshot, cost_per_unit_snapshot)
    values (p_report_id, v_n, v_code, private.jsonb_text(v_row -> 'plu', v_row_label || '.plu', 20, false),
            private.jsonb_text(v_row -> 'name', v_row_label || '.name', 80, false), v_product.id,
            private.jsonb_int(v_row -> 'operations', v_row_label || '.operations', 1, 100000, false)::integer, v_row_grams, v_row_units, v_row_amount,
            v_price.price_per_kg, private.scale_list_total(v_row_units, v_price.unit_price, v_price.offer_units, v_price.offer_price, v_row_amount),
            private.true_cost(v_cost.cost_per_kg, v_cost.iva_percent), private.true_cost(v_cost.cost_per_unit, v_cost.iva_percent));
    v_sum_amount := v_sum_amount + v_row_amount;
    v_sum_grams := v_sum_grams + coalesce(v_row_grams, 0);

    -- A code means one product in a shop, until somebody says another, or that it is none of Huerta's, of this evening or a later one.
    if v_code is null or v_code = any (v_later) then
      continue;
    elsif v_product.id is not null then
      insert into public.scale_codes as c (shop_id, code, product_id) values (v_booking.shop_id, v_code, v_product.id)
      on conflict (shop_id, code) do update set product_id = excluded.product_id, linked_at = now() where c.product_id <> excluded.product_id;
    else
      delete from public.scale_codes c where c.shop_id = v_booking.shop_id and c.code = v_code;
    end if;
  end loop;

  -- productsProblem() and restOf() in src/lib/closing/questions.ts.
  v_missing := v_report.printed_total - (v_sum_amount + coalesce(v_no_product, 0) - coalesce(v_returns, 0) - coalesce(v_discounts, 0));
  v_refused := case when v_n <> v_articles then 'articles'
                    when 100 * abs(v_amount - v_sum_amount) > v_amount or 100 * abs(v_missing) > v_report.printed_total then 'amount'
                    when 100 * abs(v_grams - v_sum_grams) > v_grams then 'weight' end;
  if v_refused is not null then
    raise exception 'SCALE_TOTALS_MISMATCH'
      using detail = jsonb_build_object('scale_no', v_report.scale_no, 'what', v_refused)::text, errcode = 'P0001';
  end if;
  return jsonb_build_object('amount', v_amount - v_sum_amount, 'grams', coalesce(v_grams - v_sum_grams, 0), 'takings', v_missing);
end;
$$;

-- 2. The prices the scale may still have had --------------------------------------------------------------------------------------
-- What a day's row of a scale would have come to at each price that was in force in the 14 days before it or earlier that day,
-- and was not the one when the shop shut; the last to go first. With offers switched on or off a price counts as it was then
-- (private.switch_times, as in the list of prices for the scale). For units the amount nearest to the one charged, as above.
create or replace function private.old_prices(p_product_id uuid, p_day date, p_grams bigint, p_units integer, p_amount numeric)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with published as (
    select x.price_per_kg, x.unit_price, x.offer_units, x.offer_price, x.valid_from, lead(x.valid_from, 1, 'infinity') over (order by x.valid_from, x.id) as until
      from public.product_prices x
     where x.product_id = p_product_id and x.valid_from <= private.day_over_at(p_day)
  ),
  history as (
    select x.price_per_kg, x.unit_price, case when o.is_on then x.offer_units end as offer_units, case when o.is_on then x.offer_price end as offer_price,
           greatest(x.valid_from, o.from_at) as valid_from, least(x.until, o.until_at) as until
      from published x join private.switch_times('offers', true) o on o.from_at < x.until and o.until_at > x.valid_from
     where o.from_at <= private.day_over_at(p_day)
  ),
  now_in_force as (select h.* from history h where h.until > private.day_over_at(p_day) and h.until > h.valid_from),
  old as (
    select h.price_per_kg, h.unit_price, h.offer_units, h.offer_price, max(h.until) as until
      from history h join now_in_force n on (h.price_per_kg, h.unit_price, h.offer_units, h.offer_price) is distinct from (n.price_per_kg, n.unit_price, n.offer_units, n.offer_price)
     where h.until > ((p_day - 14)::timestamp at time zone 'Europe/Madrid') and h.until > h.valid_from
     group by 1, 2, 3, 4
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'price', coalesce(o.price_per_kg, o.unit_price), 'offer_units', o.offer_units, 'offer_price', o.offer_price,
           'amount', coalesce(round(p_grams * o.price_per_kg / 1000, 2), private.scale_list_total(p_units, o.unit_price, o.offer_units, o.offer_price, p_amount)))
           order by o.until desc), '[]'::jsonb)
    from old o
$$;


-- 3. private.apply_scale_sales (20261230300000), now with products --------------------------------------------------------------
create or replace function private.apply_scale_sales(p_event public.till_events)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p jsonb := p_event.payload;
  v_shop smallint := p_event.shop_id;
  v_from date;
  v_to date := p_event.day;
  v_old public.scale_bookings;
  v_last public.scale_bookings;
  v_last_takings numeric;
  v_highest numeric;
  v_lowest numeric;
  v_bookings integer;
  v_scale jsonb;
  v_label text;
  v_no smallint;
  v_seen smallint[] := '{}';
  v_total numeric;
  v_takings numeric := 0;
  v_deducts boolean;
  v_deducting boolean := false;
  v_deducts_day date;
  v_prev record;
  v_next record;
  v_day date;
  v_without date[];
  v_other record;
  v_day_end timestamptz := (p_event.day + 1)::timestamp at time zone 'Europe/Madrid';
  v_with_products boolean := false;
  v_detail boolean := true;
  v_used boolean := false;
  v_report_id uuid;
  v_rest jsonb;
begin
  v_from := private.jsonb_date(p -> 'day_from', 'day_from', true);
  if v_from > v_to or v_from < v_to - 6 then
    perform private.invalid_payload('day_from no es válido');
  end if;
  perform private.jsonb_array_len(p -> 'scales', 'scales', 1, 9);
  v_with_products := exists (select 1 from jsonb_array_elements(p -> 'scales') s where nullif(s.value -> 'products', 'null') is not null);
  if v_with_products then
    if p_event.actor <> 'owner' then
      raise exception 'OWNER_ONLY' using detail = 'Los productos de la balanza los apunta el encargado', errcode = 'P0001';
    end if;
    if v_from <> v_to then
      perform private.invalid_payload('Los productos de varios días juntos no se pueden separar');
    end if;
    -- Before the shop's lock, as publish_invoice_lines, and in id order: nobody turns kilos into units while they are being booked.
    perform 1 from public.products x
      where x.id in (select (r.value ->> 'product_id')::uuid
                       from jsonb_array_elements(p -> 'scales') s
                      cross join lateral jsonb_array_elements(case jsonb_typeof(s.value #> '{products,rows}') when 'array' then s.value #> '{products,rows}' else '[]'::jsonb end) r
                      where r.value ->> 'product_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
      order by x.id for share;
  end if;
  perform private.lock_shop_stock(array[v_shop]);

  -- 1. The tablet sold that day: only the owner may add the scale, saying they are other sales.
  if exists (select 1 from public.sales s where s.shop_id = v_shop
                and s.created_at >= (v_from::timestamp at time zone 'Europe/Madrid') and s.created_at < v_day_end) then
    if p_event.actor <> 'owner' then
      raise exception 'SCALE_DAY_HAS_TICKETS' using detail = format('La tablet tiene ventas entre %s y %s', v_from, v_to), errcode = 'P0001';
    elsif coalesce(p #>> '{answers,mixed}', '') <> 'different_sales' then
      perform private.ask('mixed', jsonb_build_object('day', v_to));
    end if;
  end if;

  -- 2. Something is booked already: it is replaced, never added to by accident. Only by one that ends on the same day: a
  -- Saturday typed alone must not take away a total of Saturday and Monday.
  if exists (select 1 from public.scale_bookings b where b.shop_id = v_shop and b.replaced_at is null
                and b.day_from <= v_to and b.day_to >= v_from and b.day_to <> v_to) then
    perform private.invalid_payload('Ese periodo pisa otro cierre ya guardado');
  end if;
  select b.* into v_old from public.scale_bookings b where b.shop_id = v_shop and b.replaced_at is null and b.day_to = v_to;
  if found then
    if p ->> 'replaces' is distinct from v_old.id::text then
      perform private.ask('replace', jsonb_build_object('booking_id', v_old.id, 'day', v_old.day_to, 'takings', private.booking_takings(v_old.id)));
    end if;
    -- Staff put right what was saved the same evening, which ends at 06:00.
    if p_event.actor <> 'owner' and private.business_day(v_old.made_at) <> private.business_day(p_event.occurred_at) then
      raise exception 'OWNER_ONLY' using detail = format('Se guardó el %s', private.business_day(v_old.made_at)), errcode = 'P0001';
    end if;
    -- Nor do they throw away, with another total, the products the owner has typed.
    if p_event.actor <> 'owner' and private.booking_has_rows(v_old.id) then
      raise exception 'OWNER_ONLY' using detail = 'Ese total ya tiene sus productos', errcode = 'P0001';
    end if;
  end if;

  select b.* into v_last from public.scale_bookings b
   where b.shop_id = v_shop and b.replaced_at is null and b.day_to < v_from
   order by b.day_to desc limit 1;

  -- 3. Evenings without a total before this one: is their money in it?
  if v_last.id is not null and v_from = v_to and p #>> '{answers,skipped_day}' is distinct from 'only_today' then
    v_without := private.days_without_total(v_shop, v_from);
    if v_without is null then
      -- Nobody has said when the shop opens: only the last day with anything recorded can be told.
      v_day := private.previous_business_day(v_shop, v_from);
      if v_day > v_last.day_to and not exists (
           select 1 from public.sales s where s.shop_id = v_shop
              and s.created_at >= (v_day::timestamp at time zone 'Europe/Madrid') and s.created_at < ((v_day + 1)::timestamp at time zone 'Europe/Madrid')) then
        v_without := array[v_day];
      end if;
    end if;
    if cardinality(v_without) > 0 then
      perform private.ask('skipped_day', jsonb_build_object('day', v_without[1], 'days', to_jsonb(v_without)));
    end if;
  end if;

  if v_old.id is not null then
    update public.scale_bookings set replaced_at = now(), replaced_by = p_event.event_id where id = v_old.id;
    perform private.unpost_scale_rows(v_old.id);
  end if;
  insert into public.scale_bookings (id, shop_id, day_from, day_to, has_products, answers, made_at)
  values (p_event.event_id, v_shop, v_from, v_to, false, coalesce(p -> 'answers', '{}'), p_event.occurred_at);
  -- "No abrió" was wrong.
  delete from public.shop_closed_days d where d.shop_id = v_shop and d.day in (v_from, v_to);

  -- 4. Each scale.
  for v_scale, v_label in
    select e.value, format('scales[%s]', e.ordinality - 1) from jsonb_array_elements(p -> 'scales') with ordinality as e (value, ordinality)
  loop
    perform private.jsonb_require_object(v_scale, v_label);
    v_no := private.jsonb_int(v_scale -> 'scale_no', v_label || '.scale_no', 1, 9)::smallint;
    if v_no = any (v_seen) then
      perform private.invalid_payload(v_label || ': esa balanza está repetida');
    end if;
    v_seen := v_seen || v_no;
    if private.jsonb_bool(v_scale -> 'unused', v_label || '.unused', false) then
      if num_nonnulls(nullif(v_scale -> 'printed_total', 'null'), nullif(v_scale -> 'products', 'null')) > 0 then
        perform private.invalid_payload(v_label || ': una balanza sin usar no lleva total');
      end if;
      insert into public.scale_reports (booking_id, scale_no, unused) values (p_event.event_id, v_no, true);
      continue;
    end if;
    v_used := true;
    v_total := private.jsonb_num(v_scale -> 'printed_total', v_label || '.printed_total', 0, 99999.99, 2);

    -- Did the paper still hold an earlier day?
    select b.day_to, r.printed_total, r.was_reset into v_prev
      from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id and r.scale_no = v_no and not r.unused
     where b.shop_id = v_shop and b.replaced_at is null and b.day_to < v_from
     order by b.day_to desc limit 1;
    v_deducts := private.jsonb_bool(v_scale -> 'deducts', v_label || '.deducts', false);
    v_deducts_day := private.jsonb_date(v_scale -> 'deducts_day', v_label || '.deducts_day', false);
    if v_deducts and v_deducts_day is not null and coalesce(v_prev.day_to < v_deducts_day, true) then
      raise exception 'SCALE_TOTAL_NOT_FOUND' using detail = format('Balanza %s, total del %s', v_no, v_deducts_day), errcode = 'P0001';
    end if;
    -- Nobody has said whether this paper holds the last total, or they spoke of an older one and the last was cleared since.
    -- (One that came in since and was not cleared is in this paper too: it is simply taken off.)
    if (v_prev.was_reset is false and not (v_scale ? 'deducts')) or (v_deducts and v_deducts_day < v_prev.day_to and v_prev.was_reset) then
      perform private.ask('not_reset', jsonb_build_object('scale_no', v_no, 'day', v_prev.day_to, 'previous_total', v_prev.printed_total,
        'printed_total', v_total, 'today', case when v_total >= v_prev.printed_total then v_total - v_prev.printed_total end));
    end if;
    if v_deducts and (v_prev.day_to is null or v_total < v_prev.printed_total) then
      perform private.invalid_payload(v_label || ': no hay un total anterior que restar');
    end if;
    v_deducting := v_deducting or v_deducts;
    v_takings := v_takings + v_total - case when v_deducts then v_prev.printed_total else 0 end;

    -- The same paper twice: in this closing or in the last 7 days.
    if v_total > 0 and coalesce(p #>> '{answers,repeat}', '') <> 'yes_today' then
      select x.day, x.scale_no into v_other from (
        select b.day_to as day, r.scale_no from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id
         where b.shop_id = v_shop and b.replaced_at is null and b.id <> p_event.event_id and b.day_to between v_to - 7 and v_to and r.printed_total = v_total
        union all
        select v_to, r.scale_no from public.scale_reports r where r.booking_id = p_event.event_id and r.printed_total = v_total) x
       order by x.day desc limit 1;
      if found then
        perform private.ask('repeat', jsonb_build_object('scale_no', v_no, 'total', v_total, 'same_as_day', v_other.day, 'same_as_scale', v_other.scale_no));
      end if;
    end if;

    if v_deducts and nullif(v_scale -> 'products', 'null') is not null then
      perform private.invalid_payload(v_label || ': el papel lleva también otro día, y sus productos no se pueden separar');
    end if;
    insert into public.scale_reports (booking_id, scale_no, printed_total, was_reset, deducts_day)
    values (p_event.event_id, v_no, v_total, private.jsonb_bool(v_scale -> 'was_reset', v_label || '.was_reset'), case when v_deducts then v_prev.day_to end)
    returning id into v_report_id;

    if nullif(v_scale -> 'products', 'null') is null then
      v_detail := false;
    else
      v_rest := private.book_scale_rows(v_report_id, v_scale -> 'products', v_label || '.products');
      if v_rest <> '{"amount": 0, "grams": 0, "takings": 0}'::jsonb and coalesce(p #>> '{answers,unexplained}', '') <> 'accept' then
        perform private.ask('unexplained', jsonb_build_object('scale_no', v_no) || v_rest);
      end if;
      -- Goods sold by a typed price, or on a code nobody knows, are in no stock. A few bags are nothing; more, and nobody knows what is left of what.
      v_detail := v_detail and 10 * (coalesce((v_scale #>> '{products,no_product}')::numeric, 0)
                                         + (select coalesce(sum(w.amount), 0) from public.scale_report_rows w where w.report_id = v_report_id and w.product_id is null)) <= v_total;
    end if;
  end loop;

  -- 5. A scale used last time, or in the closing this one takes the place of, and not mentioned now is a blank, and a blank
  -- is not zero.
  select r.scale_no into v_no from public.scale_reports r
   where r.booking_id in (v_last.id, v_old.id) and not (r.scale_no = any (v_seen)) order by r.scale_no limit 1;
  if found and coalesce(p #>> '{answers,scale_missing}', '') <> 'gone' then
    perform private.ask('scale_missing', jsonb_build_object('scale_no', v_no));
  end if;

  -- 6. Does it look like more than one day?
  if v_from = v_to and not v_deducting and v_last.day_from = v_last.day_to then
    v_last_takings := private.booking_takings(v_last.id);
    if v_last_takings > 0 and v_takings >= 1.5 * v_last_takings and coalesce(p #>> '{answers,includes_previous}', '') <> 'only_today' then
      perform private.ask('includes_previous', jsonb_build_object('last_day', v_last.day_to, 'last_takings', v_last_takings, 'takings', v_takings));
    end if;
  end if;
  -- 7. A digit too many or too few: beside the days of the last 30 whose total was theirs alone, for each day covered.
  select max(x.amount), min(x.amount), count(*) into v_highest, v_lowest, v_bookings from (
    select private.booking_takings(b.id) as amount
      from public.scale_bookings b
     where b.shop_id = v_shop and b.replaced_at is null and b.id <> p_event.event_id and b.day_from = b.day_to and b.day_to between v_to - 30 and v_to) x
   where x.amount > 0;
  if v_bookings >= 3 and v_takings > 2 * v_highest * (v_to - v_from + 1) and coalesce(p #>> '{answers,much_higher}', '') <> 'yes' then
    perform private.ask('much_higher', jsonb_build_object('takings', v_takings, 'highest', v_highest));
  end if;
  if v_bookings >= 3 and v_takings > 0 and 2 * v_takings < v_lowest and coalesce(p #>> '{answers,much_lower}', '') <> 'yes' then
    perform private.ask('much_lower', jsonb_build_object('takings', v_takings, 'lowest', v_lowest));
  end if;

  -- 8. The next closing in which each scale was used. If the scale was not cleared, its paper holds this total too and takes
  -- this one off, not an older one: else the money in between counts twice. If it was cleared, that paper can hold nothing
  -- older, and one of the two is wrong.
  for v_next in
    select distinct on (r.scale_no) r.id, r.scale_no, r.printed_total, r.deducts_day, r.printed_amount is not null as has_rows, b.day_to as day, mine.printed_total as mine, mine.was_reset,
           (select o.was_reset from public.scale_reports o where o.booking_id = v_old.id and o.scale_no = r.scale_no) as said_before
      from public.scale_bookings b
      join public.scale_reports r on r.booking_id = b.id and not r.unused
      left join public.scale_reports mine on mine.booking_id = p_event.event_id and mine.scale_no = r.scale_no and not mine.unused
     where b.shop_id = v_shop and b.replaced_at is null and b.day_from > v_to
     order by r.scale_no, b.day_to
  loop
    if v_next.mine is null then
      -- No total of this scale here: nothing to do, unless the next one takes exactly this day's off.
      continue when v_next.deducts_day is distinct from v_to;
    elsif v_next.deducts_day is null then
      continue when v_next.was_reset or v_next.printed_total < v_next.mine or p #>> '{answers,later_total}' = 'only_its_own';
      -- That paper's products are its own day's: it cannot hold this one, too.
      if v_next.has_rows then
        raise exception 'SCALE_TOTAL_IN_USE' using detail = format('El cierre del %s tiene sus productos apuntados', v_next.day), errcode = 'P0001';
      end if;
      if coalesce(p #>> '{answers,later_total}', '') <> 'includes_this' then
        perform private.ask('later_total', jsonb_build_object('scale_no', v_next.scale_no, 'day', v_to, 'total', v_next.mine,
                                                              'later_day', v_next.day, 'later_total', v_next.printed_total));
      end if;
    elsif v_next.was_reset and not (v_next.deducts_day = v_to and coalesce(v_next.said_before, false)) then
      -- (Said to be cleared from the start, and the next evening found it in its paper: that was settled then.)
      raise exception 'SCALE_TOTAL_IN_USE' using detail = format('El cierre del %s resta un total anterior y esta balanza se borró', v_next.day), errcode = 'P0001';
    end if;
    if v_next.mine is null or v_next.printed_total < v_next.mine then
      raise exception 'SCALE_TOTAL_IN_USE' using detail = format('El cierre del %s resta este total', v_next.day), errcode = 'P0001';
    end if;
    update public.scale_reports r set deducts_day = v_to where r.id = v_next.id and r.deducts_day is distinct from v_to;
  end loop;

  -- 9. The day is known product by product only if every scale that was used has its products. The stock falls by exactly what
  -- the rows say, before anything that was counted that day.
  v_detail := v_detail and v_used;
  if v_detail then
    update public.scale_bookings set has_products = true where id = p_event.event_id;
  end if;
  insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at)
  select v_shop, w.product_id, -w.grams, -w.units, 'sale', w.id, 'Balanza', private.start_of_business(v_to)
    from public.scale_reports r join public.scale_report_rows w on w.report_id = r.id
   where r.booking_id = p_event.event_id and w.product_id is not null
   order by w.product_id, w.id;

  return jsonb_build_object('booking_id', p_event.event_id, 'takings', v_takings, 'has_products', v_detail, 'replaced', v_old.id);
end;
$$;

-- As in 20261230300000; what its products took from the stock comes back, unless a count came after them.
create or replace function public.void_scale_booking(p_booking_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_booking public.scale_bookings;
begin
  perform private.lock_shop_stock(array(select b.shop_id from public.scale_bookings b where b.id = p_booking_id));
  -- As it is now that nobody else writes totals of this shop.
  select b.* into v_booking from public.scale_bookings b where b.id = p_booking_id;
  if v_booking.voided_at is not null then
    return jsonb_build_object('booking_id', p_booking_id, 'already_voided', true);
  end if;
  if v_booking.id is null or v_booking.replaced_at is not null then
    raise exception 'SCALE_TOTAL_NOT_FOUND' using detail = format('No está en vigor: %s', p_booking_id), errcode = 'P0001';
  end if;
  update public.scale_reports n
     set deducts_day = mine.deducts_day
    from public.scale_reports mine, public.scale_bookings b
   where mine.booking_id = v_booking.id and not mine.unused and n.scale_no = mine.scale_no and n.deducts_day = v_booking.day_to
     and b.id = n.booking_id and b.shop_id = v_booking.shop_id and b.replaced_at is null;
  update public.scale_bookings b set replaced_at = now(), voided_at = now() where b.id = v_booking.id;
  perform private.unpost_scale_rows(v_booking.id);
  return jsonb_build_object('booking_id', p_booking_id, 'already_voided', false);
end;
$$;

-- 4. The day close (20261230900000): old_prices in other_price_differences --------------------------------------------------------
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
    -- operation, or 1 % when nobody knows how many there were. Weighed till lines stay in price_differences. old_prices, of the
    -- scale only (null at the till): what these goods would have come to at each price of the 14 days before, newest first.
    'other_price_differences', (
      select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from (
        select 'till' as source, s.shop_id, si.product_id, null::bigint as grams, sum(si.units_sold)::integer as units,
               sum(si.line_total) as amount, sum(si.list_line_total) as list_amount, sum(si.line_total - si.list_line_total) as difference,
               null::jsonb as old_prices
          from public.sales s join public.sale_items si on si.sale_id = s.id
         where s.created_at >= v_start and s.created_at < v_end and si.line_total <> si.list_line_total
         group by s.shop_id, si.product_id
        union all
        select 'scale', x.shop_id, x.product_id, x.grams, x.units, x.amount, x.list_amount, x.amount - x.list_amount,
               private.old_prices(x.product_id, p_day, x.grams, x.units, x.amount)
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

revoke all on all functions in schema private from public;
revoke all on function public.void_scale_booking(uuid) from public, anon, authenticated;
revoke all on function public.day_close(date, time) from public, anon, authenticated;
grant execute on function public.void_scale_booking(uuid) to service_role;
grant execute on function public.day_close(date, time) to service_role;

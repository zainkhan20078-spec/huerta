-- =============================================================================
-- Waste from a tablet's queue: private.apply_waste, for submit_till_event. Re-runnable.
-- =============================================================================

-- Payload (WastePayloadSchema, src/lib/closing/events.ts): {product_id, grams | units, entry: scale | typed | crates | units,
-- answers?: {over_stock: 'yes'}}. The answer and the ledger row are record_spoilage's.
create or replace function private.apply_waste(p_event public.till_events)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_product public.products;
  v_amount bigint;
  v_stock jsonb;
begin
  select p.* into v_product from public.products p where p.id = private.jsonb_uuid(p_event.payload -> 'product_id', 'product_id');
  if not found then
    raise exception 'UNKNOWN_PRODUCT' using detail = 'No existe el producto', errcode = 'P0001';
  end if;
  v_amount := case v_product.sold_by when 'unit' then private.jsonb_int(p_event.payload -> 'units', 'units', 1, 1000)
                                     else private.jsonb_int(p_event.payload -> 'grams', 'grams', 1, 100000) end;

  -- More than half a crate above what there is, or more than 2 crates where nobody knows how much there is: stored all
  -- the same, and marked for the owner. The tablet asked "¿Seguro?" while somebody was there (wasteQuestion() in
  -- src/lib/closing/questions.ts); the payload has the answer, if there was one. The tablet is never told of the mark.
  v_stock := public.product_stock(p_event.shop_id, v_product.id);
  if v_amount > (case when v_stock ->> 'basis' = 'current'
                      then greatest(coalesce((v_stock ->> 'grams')::bigint, (v_stock ->> 'units')::bigint, 0), 0) + private.case_size(v_product) / 2.0
                      else 2 * private.case_size(v_product) end) then
    update public.till_events e set doubtful = true where e.event_id = p_event.event_id;
  end if;

  return public.record_spoilage(
    p_event_id => p_event.event_id,
    p_shop_id => p_event.shop_id,
    p_product_id => v_product.id,
    p_grams => case when v_product.sold_by = 'weight' then v_amount::integer end,
    p_note => case p_event.payload ->> 'entry' when 'crates' then 'Estimado en cajas' when 'typed' then 'Peso escrito a mano' end,
    p_units => case when v_product.sold_by = 'unit' then v_amount::integer end,
    -- Finishing an earlier day: it happened that day, before anything that was counted that day.
    p_happened_at => case when p_event.day = private.madrid_day(p_event.occurred_at) then p_event.occurred_at
                          else private.start_of_business(p_event.day) end);
end;
$$;
revoke all on all functions in schema private from public;

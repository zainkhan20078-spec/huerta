-- =============================================================================
-- The takings of a shop that charges on its own scales, from a tablet's queue: private.apply_scale_sales, for
-- submit_till_event. One booking holds every scale of the closing, so a blank second scale can never pass as zero.
-- Payload (ScaleSalesPayloadSchema, src/lib/closing/events.ts):
--   { day_from, replaces?: uuid,
--     scales: [ { scale_no, unused: true } | { scale_no, printed_total, was_reset, deducts?: bool, deducts_day?: date } ],
--     answers?: { skipped_day?, includes_previous?, much_higher?, much_lower?, repeat?, scale_missing?, mixed?, later_total? } }
-- What only a person can say is asked (private.ask), and then nothing is written; scaleQuestion() in
-- src/lib/closing/questions.ts asks the same before the tablet sends it. Totals only: the products of a scale are
-- refused until their own check exists. Re-runnable.
-- =============================================================================

-- The owner may take a total back (void_scale_booking). replaced_at is then the same moment, for whoever reads only the
-- totals that stand.
alter table public.scale_bookings add column if not exists voided_at timestamptz;
alter table public.scale_bookings drop constraint if exists scale_bookings_replaced;
alter table public.scale_bookings add constraint scale_bookings_replaced check ((replaced_at is null) = (replaced_by is null and voided_at is null));
comment on column public.scale_bookings.voided_at is 'The owner took it back and nothing stands in its place. Null for one that was replaced.';

-- The evening an instant belongs to: until 06:00 it is still the day before.
create or replace function private.business_day(p_at timestamptz)
returns date
language sql
immutable
security definer
set search_path = ''
as $$
  select private.madrid_day(p_at) - case when extract(hour from p_at at time zone 'Europe/Madrid') < 6 then 1 else 0 end
$$;

-- What a closing took: the totals of its scales less what they still held. "Hoy no se usó" on every scale is 0; a
-- deduction that cannot be worked out leaves the whole unknown (null), never the rest of it.
create or replace function private.booking_takings(p_booking_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when count(*) = 0 or bool_or(not x.unused and x.takings is null) then null
              else coalesce(sum(x.takings) filter (where not x.unused), 0) end
    from (select r.unused, case when not r.unused then private.report_takings(b.shop_id, r.scale_no, r.printed_total, r.deducts_day) end as takings
            from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id
           where b.id = p_booking_id) x
$$;

-- The shop's opening days between its last total and p_day with neither a total nor a ticket, oldest first: at most 6,
-- which is as far back as one total can still reach. Empty before the first total ever; null while its days off are not set.
create or replace function private.days_without_total(p_shop_id smallint, p_day date)
returns date[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_last date := (select max(b.day_to) from public.scale_bookings b where b.shop_id = p_shop_id and b.replaced_at is null and b.day_to < p_day);
begin
  if (select s.closed_weekdays from public.shops s where s.id = p_shop_id) is null then
    return null;
  end if;
  return array(
    select g.day::date
      from generate_series(greatest(v_last + 1, p_day - 6)::timestamp, (p_day - 1)::timestamp, interval '1 day') as g (day)
     where v_last is not null
       and not private.shop_closed_on(p_shop_id, g.day::date)
       and not exists (select 1 from public.sales s where s.shop_id = p_shop_id
                          and s.created_at >= (g.day at time zone 'Europe/Madrid') and s.created_at < ((g.day + interval '1 day') at time zone 'Europe/Madrid'))
     order by 1);
end;
$$;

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
begin
  v_from := private.jsonb_date(p -> 'day_from', 'day_from', true);
  if v_from > v_to or v_from < v_to - 6 then
    perform private.invalid_payload('day_from no es válido');
  end if;
  perform private.jsonb_array_len(p -> 'scales', 'scales', 1, 9);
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

    if nullif(v_scale -> 'products', 'null') is not null then
      perform private.invalid_payload(v_label || ': los productos de la balanza todavía no se guardan');
    end if;
    insert into public.scale_reports (booking_id, scale_no, printed_total, was_reset, deducts_day)
    values (p_event.event_id, v_no, v_total, private.jsonb_bool(v_scale -> 'was_reset', v_label || '.was_reset'), case when v_deducts then v_prev.day_to end);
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
    select distinct on (r.scale_no) r.id, r.scale_no, r.printed_total, r.deducts_day, b.day_to as day, mine.printed_total as mine, mine.was_reset,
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

  return jsonb_build_object('booking_id', p_event.event_id, 'takings', v_takings, 'has_products', false, 'replaced', v_old.id);
end;
$$;

-- The owner takes a total back, as when it was saved on the wrong day. Nothing is deleted, and that evening has none until
-- somebody types one. A later paper that took it off takes off what this one took, or nothing: the money stays the paper's.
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
  return jsonb_build_object('booking_id', p_booking_id, 'already_voided', false);
end;
$$;

comment on function public.void_scale_booking(uuid) is
  'Takes the total of a shop''s scales back. Returns {booking_id, already_voided}. For the owner. Errors: SCALE_TOTAL_NOT_FOUND '
  '(not there, or another one already stands in its place).';

-- A day with a scale total is a day the shop opened, like one with tickets.
create or replace function private.shop_closed_days_guard()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  -- The lock of apply_scale_sales: a total and "no abrió" for the same day wait for each other.
  perform private.lock_shop_stock(array[new.shop_id]);
  if exists (select 1 from public.scale_bookings b where b.shop_id = new.shop_id and b.replaced_at is null and new.day in (b.day_from, b.day_to)) then
    raise exception 'DAY_HAS_TICKETS' using detail = format('La tienda %s tiene un total de balanza del %s', new.shop_id, new.day), errcode = 'P0001';
  end if;
  return new;
end;
$$;
create or replace trigger shop_closed_days_guard
  before insert on public.shop_closed_days
  for each row execute function private.shop_closed_days_guard();

revoke all on all functions in schema private from public;
revoke all on function public.void_scale_booking(uuid) from public, anon, authenticated;
grant execute on function public.void_scale_booking(uuid) to service_role;

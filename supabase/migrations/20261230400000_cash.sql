-- =============================================================================
-- Counting the drawer, from a tablet's queue: private.apply_cash_count and private.apply_cash_movement, for
-- submit_till_event. A figure nobody gave stays null ("No lo sé") and there is no verdict: never a zero. Re-runnable.
--   cash_count:    {opening_float, card_total, bizum_total, float_left: number | null (all required), counted, counted_at, typed_takings?, shown?}
--   cash_movement: {direction, reason, amount} | {cancels: uuid}
-- =============================================================================
create table if not exists public.cash_movements (
  id uuid primary key,
  shop_id smallint not null references public.shops (id),
  day date not null,
  direction text not null,
  reason text not null,
  amount numeric(10, 2) not null,
  occurred_at timestamptz not null,
  cancels uuid references public.cash_movements (id),
  constraint cash_movements_amount_positive check (amount > 0),
  constraint cash_movements_reason_check check (
    (direction = 'out' and reason in ('supplier', 'expense', 'withdrawal', 'other'))
    or (direction = 'in' and reason in ('change_added', 'other')))
);
comment on table public.cash_movements is
  'Cash put in or taken out of the drawer. A row with cancels takes another one back; both stay.';
create index if not exists cash_movements_shop_day_idx on public.cash_movements (shop_id, day);
create unique index if not exists cash_movements_cancels_uidx on public.cash_movements (cancels) where cancels is not null;

create table if not exists public.cash_counts (
  id uuid primary key,
  shop_id smallint not null references public.shops (id),
  day date not null,
  counted_at timestamptz not null,
  made_at timestamptz not null,
  received_at timestamptz not null default now(),
  seq bigint generated always as identity,
  opening_float numeric(10, 2),
  card_total numeric(10, 2),
  bizum_total numeric(10, 2),
  typed_takings numeric(10, 2),
  counted numeric(10, 2) not null,
  float_left numeric(10, 2),
  unsent_sales integer not null default 0,
  shown jsonb,
  voided_at timestamptz,
  constraint cash_counts_amounts check (
    counted >= 0 and coalesce(opening_float >= 0, true) and coalesce(card_total >= 0, true) and coalesce(bizum_total >= 0, true)
    and coalesce(typed_takings >= 0, true) and coalesce(float_left >= 0, true))
);
comment on table public.cash_counts is
  'Every version of a drawer''s count; the one made last stands, all are kept. counted_at: when the money was counted, which '
  'decides what sales are in it; made_at: when this version was made (Bizum added the next morning is a new version of the same '
  'count). A null amount means "No lo sé" and gives no verdict. shown = the sum the person saw then. voided_at: the owner took it back.';
create index if not exists cash_counts_shop_day_idx on public.cash_counts (shop_id, day, made_at desc, seq desc);

create or replace function private.standing_cash_count(p_shop_id smallint, p_day date)
returns public.cash_counts
language sql
stable
security definer
set search_path = ''
as $$
  select k from public.cash_counts k where k.shop_id = p_shop_id and k.day = p_day and k.voided_at is null order by k.made_at desc, k.seq desc limit 1
$$;

-- What was put in or taken out on some days and not taken back.
create or replace function private.standing_cash_movements(p_shop_id smallint, p_from date, p_to date)
returns setof public.cash_movements
language sql
stable
security definer
set search_path = ''
as $$
  select m.* from public.cash_movements m
   where m.shop_id = p_shop_id and m.day between p_from and p_to and m.cancels is null
     and not exists (select 1 from public.cash_movements x where x.cancels = m.id)
$$;

-- The day whose count left the change that is in the drawer: the last one on which the shop opened, however long it has been
-- closed since, or a later day off on which somebody counted it all the same.
create or replace function private.drawer_day_before(p_shop_id smallint, p_day date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_counted date := (select max(k.day) from public.cash_counts k where k.shop_id = p_shop_id and k.day < p_day and k.voided_at is null);
  v_day date := p_day - 1;
begin
  while v_day > coalesce(v_counted, p_day - 14) and not private.opened_on(p_shop_id, v_day) loop
    v_day := v_day - 1;
  end loop;
  return v_day;
end;
$$;

-- The one place the cash is worked out: the tablet, the evening screen, the message and the month list read this.
-- status: none (not counted) · unknown (missing says why) · ok (within 1,00 €) · short · over
--   after_count    what was charged that day after the money was counted: not in the sum
--   without_bizum  the sum as far as it goes, where only the Bizum is missing
create or replace function private.cash_result(p_shop_id smallint, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.cash_counts;
  v_versions integer;
  v_day record;
  v_takings numeric;
  v_from text;
  v_in numeric;
  v_out numeric;
  v_previous date;
  v_missing text[] := '{}';
  v_expected numeric;
  v_difference numeric;
  v_after record;
  v_unsent integer;
begin
  c := private.standing_cash_count(p_shop_id, p_day);
  select count(*) into v_versions from public.cash_counts k where k.shop_id = p_shop_id and k.day = p_day and k.voided_at is null;
  select coalesce(sum(m.amount) filter (where m.direction = 'in'), 0), coalesce(sum(m.amount) filter (where m.direction = 'out'), 0)
    into v_in, v_out
    from private.standing_cash_movements(p_shop_id, p_day, p_day) m;
  if c.id is null then
    return jsonb_build_object('status', 'none', 'cash_in', v_in, 'cash_out', v_out);
  end if;

  select d.ticket_amount, d.scale_amount, d.booking_id, d.covers_from, d.covers_to, d.part_day into v_day from private.shop_days(p_day, p_day) d where d.shop_id = p_shop_id;
  select count(*) filter (where s.created_at > c.counted_at)::integer as count,
         coalesce(sum(s.total_amount) filter (where s.created_at > c.counted_at), 0) as total,
         coalesce(sum(s.total_amount) filter (where s.created_at > c.counted_at and s.payment_method = 'cash'), 0) as cash,
         -- What the tablet still had to send when it sent the count, and has sent since: also sales made after counting.
         count(*) filter (where s.created_at <= c.received_at and s.received_at > c.received_at)::integer as arrived
    into v_after
    from public.sales s
   where s.shop_id = p_shop_id
     and s.created_at >= (p_day::timestamp at time zone 'Europe/Madrid') and s.created_at < ((p_day + 1)::timestamp at time zone 'Europe/Madrid');
  v_unsent := greatest(c.unsent_sales - v_after.arrived, 0);
  if v_day.booking_id is not null and v_day.covers_from <> v_day.covers_to then
    v_missing := v_missing || 'takings_of_one_day'::text; -- two days in one total
  elsif v_day.part_day and v_day.booking_id is null then
    v_missing := v_missing || 'takings'::text; -- the till was off for hours, and nobody has typed what the scale took
  elsif v_day.ticket_amount is not null or v_day.booking_id is not null then
    v_takings := coalesce(v_day.ticket_amount, 0) - v_after.total + coalesce(v_day.scale_amount, 0);
    if v_day.booking_id is not null and v_day.scale_amount is null then
      v_takings := null; -- a deduction that cannot be worked out
      v_missing := v_missing || 'takings'::text;
    end if;
    v_from := case when v_day.booking_id is null then 'till' when v_day.ticket_amount is null then 'scale' else 'both' end;
  elsif c.typed_takings is not null then
    v_takings := c.typed_takings;
    v_from := 'typed';
  else
    v_missing := v_missing || 'takings'::text;
  end if;
  if c.opening_float is null then v_missing := v_missing || 'opening_float'::text; end if;
  if c.card_total is null then v_missing := v_missing || 'card'::text; end if;
  if c.bizum_total is null then v_missing := v_missing || 'bizum'::text; end if;
  if v_unsent > 0 then v_missing := v_missing || 'unsent_sales'::text; end if;
  -- A night nobody counted: its cash may still be in the drawer. The very first count is exempt.
  if exists (select 1 from public.cash_counts k where k.shop_id = p_shop_id and k.day < p_day and k.voided_at is null) then
    v_previous := private.drawer_day_before(p_shop_id, p_day);
    if (private.standing_cash_count(p_shop_id, v_previous)).float_left is null then
      v_missing := v_missing || 'previous_count'::text;
    end if;
  end if;

  v_expected := c.opening_float + v_takings - c.card_total - c.bizum_total - v_out + v_in;
  v_difference := case when cardinality(v_missing) = 0 then c.counted - v_expected end;
  return jsonb_build_object(
    'status', case when v_difference is null then 'unknown' when abs(v_difference) <= 1 then 'ok' when v_difference < 0 then 'short' else 'over' end,
    'missing', to_jsonb(v_missing), 'previous_day', v_previous,
    'opening_float', c.opening_float, 'takings', v_takings, 'takings_from', v_from, 'card_total', c.card_total, 'bizum_total', c.bizum_total,
    'cash_out', v_out, 'cash_in', v_in, 'expected', case when cardinality(v_missing) = 0 then v_expected end,
    'counted', c.counted, 'difference', v_difference, 'float_left', c.float_left, 'unsent_sales', v_unsent,
    'after_count', case when v_after.count > 0 then jsonb_build_object('count', v_after.count, 'total', v_after.total, 'cash', v_after.cash) end,
    'without_bizum', case when v_missing = array['bizum'] then c.opening_float + v_takings - c.card_total - v_out + v_in end,
    'counted_at', c.counted_at, 'count_id', c.id, 'versions', v_versions);
end;
$$;

-- One shop's drawer day by day, for the owner's month: the same result as everywhere else, plus what was taken out, every
-- version of the count and every movement.
create or replace function private.cash_movements_of(p_shop_id smallint, p_day date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'reason', m.reason, 'amount', m.amount,
                                               'occurred_at', m.occurred_at, 'cancels', m.cancels) order by m.occurred_at, m.id), '[]'::jsonb)
    from public.cash_movements m where m.shop_id = p_shop_id and m.day = p_day
$$;

create or replace function public.cash_days(p_shop_id smallint, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_shop(p_shop_id, false);
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 92 then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to, 93 días como máximo)');
  end if;
  return (
    select coalesce(jsonb_agg(private.cash_result(p_shop_id, g.day::date) || jsonb_build_object(
             'day', g.day::date,
             'opening', private.opening_on(p_shop_id, g.day::date),
             'closed', private.shop_closed_on(p_shop_id, g.day::date),
             'withdrawn', (select coalesce(sum(m.amount), 0) from private.standing_cash_movements(p_shop_id, g.day::date, g.day::date) m where m.reason = 'withdrawal'),
             'counts', (select coalesce(jsonb_agg(jsonb_build_object(
                                 'count_id', k.id, 'counted_at', k.counted_at, 'made_at', k.made_at, 'opening_float', k.opening_float, 'card_total', k.card_total,
                                 'bizum_total', k.bizum_total, 'typed_takings', k.typed_takings, 'counted', k.counted, 'float_left', k.float_left, 'shown', k.shown, 'voided_at', k.voided_at)
                                 order by k.made_at, k.seq), '[]'::jsonb)
                          from public.cash_counts k where k.shop_id = p_shop_id and k.day = g.day::date),
             'movements', private.cash_movements_of(p_shop_id, g.day::date)) order by g.day), '[]'::jsonb)
      from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as g (day));
end;
$$;

-- Present and explicitly null = "No lo sé". Absent = a bug in the caller: refused.
create or replace function private.jsonb_answered_amount(p_payload jsonb, p_key text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (p_payload ? p_key) then
    perform private.invalid_payload(format('%s: falta la respuesta', p_key));
  end if;
  return private.jsonb_num(p_payload -> p_key, p_key, 0, 99999.99, 2, false);
end;
$$;

create or replace function private.apply_cash_count(p_event public.till_events)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- Not later than the entry itself: a version made the next day still counts what was in the drawer that evening.
  v_counted_at timestamptz := least(private.jsonb_text(p_event.payload -> 'counted_at', 'counted_at', 40, true)::timestamptz + p_event.clock_offset, p_event.occurred_at);
begin
  if v_counted_at < p_event.day::timestamp at time zone 'Europe/Madrid' then
    raise exception 'ENTRY_DAY_NOT_ALLOWED' using detail = format('Caja del %s, contada el %s', p_event.day, private.madrid_day(v_counted_at)), errcode = 'P0001';
  end if;
  insert into public.cash_counts (id, shop_id, day, counted_at, made_at, received_at, opening_float, card_total, bizum_total, typed_takings, counted, float_left, unsent_sales, shown)
  values (p_event.event_id, p_event.shop_id, p_event.day, v_counted_at, p_event.occurred_at, p_event.received_at,
          private.jsonb_answered_amount(p_event.payload, 'opening_float'),
          private.jsonb_answered_amount(p_event.payload, 'card_total'),
          private.jsonb_answered_amount(p_event.payload, 'bizum_total'),
          private.jsonb_num(p_event.payload -> 'typed_takings', 'typed_takings', 0, 99999.99, 2, false),
          private.jsonb_num(p_event.payload -> 'counted', 'counted', 0, 99999.99, 2),
          private.jsonb_answered_amount(p_event.payload, 'float_left'),
          p_event.unsent_sales, p_event.payload -> 'shown');
  return private.cash_result(p_event.shop_id, p_event.day);
end;
$$;

create or replace function private.apply_cash_movement(p_event public.till_events)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_old public.cash_movements;
begin
  if p_event.payload ? 'cancels' then
    select m.* into v_old from public.cash_movements m where m.id = private.jsonb_uuid(p_event.payload -> 'cancels', 'cancels') and m.shop_id = p_event.shop_id;
    if not found or v_old.cancels is not null then
      raise exception 'CASH_MOVEMENT_NOT_FOUND' using detail = p_event.payload ->> 'cancels', errcode = 'P0001';
    end if;
    -- The day that changes is the movement's, whatever day the entry names.
    if v_old.day < private.first_day_of(p_event) then
      raise exception 'ENTRY_DAY_NOT_ALLOWED' using detail = format('El apunte es del %s', v_old.day), errcode = 'P0001';
    end if;
    insert into public.cash_movements (id, shop_id, day, direction, reason, amount, occurred_at, cancels)
    values (p_event.event_id, v_old.shop_id, v_old.day, v_old.direction, v_old.reason, v_old.amount, p_event.occurred_at, v_old.id)
    on conflict (cancels) where cancels is not null do nothing;
  else
    insert into public.cash_movements (id, shop_id, day, direction, reason, amount, occurred_at)
    values (p_event.event_id, p_event.shop_id, p_event.day, private.jsonb_text(p_event.payload -> 'direction', 'direction', 3),
            private.jsonb_text(p_event.payload -> 'reason', 'reason', 20), private.jsonb_num(p_event.payload -> 'amount', 'amount', 0.01, 99999.99, 2),
            p_event.occurred_at);
  end if;
  return private.cash_result(p_event.shop_id, p_event.day);
end;
$$;

-- The owner takes a drawer's count back, as when it was saved on the wrong day: that version and those made before it, or an
-- older one would stand again. Nothing is deleted, and the change of the next day no longer comes from it.
create or replace function public.void_cash_count(p_count_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count public.cash_counts;
begin
  select k.* into v_count from public.cash_counts k where k.id = p_count_id for update;
  if not found then
    raise exception 'CASH_COUNT_NOT_FOUND' using detail = format('No existe el recuento %s', p_count_id), errcode = 'P0001';
  end if;
  update public.cash_counts k set voided_at = now()
   where k.shop_id = v_count.shop_id and k.day = v_count.day and k.voided_at is null and (k.made_at, k.seq) <= (v_count.made_at, v_count.seq);
  return jsonb_build_object('count_id', p_count_id, 'already_voided', v_count.voided_at is not null);
end;
$$;

comment on function public.void_cash_count(uuid) is
  'Takes the count of a drawer back, with the versions made before it. Returns {count_id, already_voided}. For the owner. '
  'Errors: CASH_COUNT_NOT_FOUND.';

do $$
declare
  v_table text;
begin
  foreach v_table in array array['cash_movements', 'cash_counts'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to service_role', v_table);
  end loop;
end;
$$;
revoke all on all functions in schema private from public;
revoke all on function public.cash_days(smallint, date, date) from public, anon, authenticated;
revoke all on function public.void_cash_count(uuid) from public, anon, authenticated;
grant execute on function public.cash_days(smallint, date, date) to service_role;
grant execute on function public.void_cash_count(uuid) to service_role;

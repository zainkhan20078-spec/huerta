-- =============================================================================
-- Counting the drawer, from a tablet's queue: private.apply_cash_count and private.apply_cash_movement, for
-- submit_till_event. A figure nobody gave stays null ("No lo sé") and there is no verdict: never a zero. Re-runnable.
--   cash_count:    {opening_float, card_total, bizum_total, float_left: number | null (all required), counted, counted_at, typed_takings?, shown?,
--                   opening_filled?, bizum_by_tickets?: true (then the figure is null and is worked out at every look),
--                   corrects?: the count of which this is another version, with the same money (then its counted_at holds),
--                   others_used? + others_at?: whether another tablet that does not answer was used after its last word, and when that was said,
--                   card_at?, bizum_at?, counting_from?: when those figures were typed, and the first pile counted}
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
  device_id text,
  opening_filled boolean not null default false,
  bizum_by_tickets boolean not null default false,
  card_at timestamptz,
  bizum_at timestamptz,
  counting_from timestamptz,
  others_used boolean,
  others_at timestamptz,
  constraint cash_counts_answers check (not (opening_filled and opening_float is not null) and not (bizum_by_tickets and bizum_total is not null)),
  constraint cash_counts_amounts check (
    counted >= 0 and coalesce(opening_float >= 0, true) and coalesce(card_total >= 0, true) and coalesce(bizum_total >= 0, true)
    and coalesce(typed_takings >= 0, true) and coalesce(float_left >= 0, true))
);
comment on table public.cash_counts is
  'Every version of a drawer''s count, all are kept. The money that was counted last stands, and of that count the version made last: '
  'the Bizum added to an earlier count never takes the place of a later one. counted_at: when the money was counted, which '
  'decides what sales are in it; made_at: when this version was made (Bizum added the next morning is a new version of the same '
  'count). A null amount means "No lo sé" and gives no verdict. shown = the sum the person saw then. voided_at: the owner took it back. '
  'opening_filled: nobody typed the opening money, it is what the evening before left, whatever that count says now. bizum_by_tickets: '
  'the Bizum is what the tickets say. card_at, bizum_at, counting_from: when those were typed and the first pile was counted. '
  'others_used, others_at: whether a tablet that did not answer had been used after its last word, and when somebody said so; null = nobody was asked.';
create index if not exists cash_counts_shop_day_idx on public.cash_counts (shop_id, day, counted_at desc, made_at desc, seq desc);

-- What each tablet of a shop said last: up to when it has sent everything (seen_at, by our clock), and the days of which
-- it still has a sale, a payment, a total or a count. Without it a drawer that fits is "short" by what waits elsewhere.
create table if not exists public.till_devices (
  shop_id smallint not null references public.shops (id),
  device_id text not null,
  seen_at timestamptz not null,
  waiting date[] not null default '{}',
  first_seen_at timestamptz not null default now(),
  session text,
  worked boolean not null default false,
  answered_at timestamptz,
  retired_at timestamptz,
  primary key (shop_id, device_id)
);
comment on table public.till_devices is
  'The last word of each tablet: what it made before seen_at is here, except what it still has of the days in waiting. '
  'session: whose browser named it first. worked: it is kept, because it sold or noted something. answered_at: somebody said that it had not been used after its last word. retired_at: the owner said that it is not used any more.';
create index if not exists till_devices_session_idx on public.till_devices (session, first_seen_at) where session is not null;

create or replace function public.till_seen(p_shop_id smallint, p_device_id text, p_as_of timestamptz, p_waiting date[], p_session text default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.till_devices d set seen_at = least(p_as_of, now()), waiting = coalesce(p_waiting, '{}')
   where d.shop_id = p_shop_id and d.device_id = p_device_id and d.seen_at <= least(p_as_of, now());
  if found or exists (select 1 from public.till_devices d where d.shop_id = p_shop_id and d.device_id = p_device_id) then
    return true;
  end if;
  -- A new name. One browser has one; a few more a day where its storage is emptied. Nobody fills the table with invented ones.
  if p_session is not null then
    perform pg_advisory_xact_lock(hashtext('till_seen'), hashtext(p_session));
    if (select count(*) from public.till_devices d where d.session = p_session and d.first_seen_at > now() - interval '1 day') >= 5 then
      return false;
    end if;
  end if;
  insert into public.till_devices (shop_id, device_id, seen_at, waiting, first_seen_at, session)
  values (p_shop_id, p_device_id, least(p_as_of, now()), coalesce(p_waiting, '{}'), now(), p_session)
  on conflict (shop_id, device_id) do nothing;
  -- And the old ones go that have only looked. One that sold or noted something stays: a day may still ask about it.
  with idle as (
    select d.device_id, exists (select 1 from public.sales s where s.shop_id = d.shop_id and s.device_id = d.device_id and s.created_at between d.first_seen_at - interval '1 day' and d.seen_at + interval '1 day')
                     or exists (select 1 from public.till_events e where e.shop_id = d.shop_id and e.device_id = d.device_id and e.received_at >= d.first_seen_at - interval '1 day') as has_worked
      from public.till_devices d
     where d.shop_id = p_shop_id and not d.worked and d.waiting = '{}' and d.seen_at < now() - interval '7 days'
     order by d.seen_at limit 20),
  kept as (update public.till_devices d set worked = true from idle i where i.has_worked and d.shop_id = p_shop_id and d.device_id = i.device_id)
  delete from public.till_devices d using idle i where not i.has_worked and d.shop_id = p_shop_id and d.device_id = i.device_id;
  return true;
end;
$$;
comment on function public.till_seen(smallint, text, timestamptz, date[], text) is
  'A tablet says up to when it has sent everything, and of which days it still has something. An older word never replaces a newer one. '
  'false = not noted: that session has named five new tablets within a day.';

create or replace function private.standing_cash_count(p_shop_id smallint, p_day date)
returns public.cash_counts
language sql
stable
security definer
set search_path = ''
as $$
  select k from public.cash_counts k where k.shop_id = p_shop_id and k.day = p_day and k.voided_at is null
   order by k.counted_at desc, k.made_at desc, k.seq desc limit 1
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

-- Whether the shop opened on a day of its drawer, which runs from 06:00 to 06:00: a ticket at 00:10 is of the evening before.
create or replace function private.drawer_opened_on(p_shop_id smallint, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (not private.shop_closed_on(p_shop_id, p_day)
          and (private.opening_on(p_shop_id, p_day) = 'open'
               or exists (select 1 from public.till_events e
                           where e.shop_id = p_shop_id and e.day = p_day and e.occurred_at < private.start_of_business(p_day + 1))))
      or exists (select 1 from public.sales s where s.shop_id = p_shop_id
                    and s.created_at >= private.start_of_business(p_day) and s.created_at < private.start_of_business(p_day + 1))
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
  while v_day > coalesce(v_counted, p_day - 14) and not private.drawer_opened_on(p_shop_id, v_day) loop
    v_day := v_day - 1;
  end loop;
  return v_day;
end;
$$;

-- Why nobody can say what was in the drawer at the moment of a count; null = it can be said.
--   sold_meanwhile  cash was taken between the first pile and the last: it may be in what was counted, or not
--   counted_late    counted the next day, when that day's money was already in it
create or replace function private.count_in_doubt(c public.cash_counts)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.sales s where s.shop_id = c.shop_id and s.payment_method = 'cash'
                    and s.created_at > c.counting_from and s.created_at <= c.counted_at) then 'sold_meanwhile'
    when c.counted_at >= private.start_of_business(c.day + 1)
         and (exists (select 1 from public.sales s where s.shop_id = c.shop_id and s.payment_method = 'cash'
                         and s.created_at >= private.start_of_business(c.day + 1) and s.created_at <= c.counted_at)
              -- What is sold on a scale has no hour: once the next opening day has begun its money may be in the drawer.
              or ((not exists (select 1 from public.sales s where s.shop_id = c.shop_id
                                  and s.created_at >= private.start_of_business(c.day) and s.created_at < private.start_of_business(c.day + 1))
                   or exists (select 1 from public.scale_bookings b where b.shop_id = c.shop_id and b.replaced_at is null and c.day between b.day_from and b.day_to))
                  and exists (select 1 from generate_series(c.day + 1, least(private.business_day(c.counted_at), c.day + 60), interval '1 day') g (d)
                               where not private.shop_closed_on(c.shop_id, g.d::date)))
              or exists (select 1 from private.standing_cash_movements(c.shop_id, c.day + 1, private.madrid_day(c.counted_at)) m
                          where m.occurred_at <= c.counted_at)) then 'counted_late'
  end
$$;

-- The other tablets that worked here in the seven days before, and have said nothing since the money was counted. What they still have would be missing from the drawer, or too much in it. Not one of which somebody has
-- said since that it was not used after its last word, or not any more; unless something of it has arrived after all. So each
-- is asked about once, on whatever day.
create or replace function private.silent_tablets(c public.cash_counts)
returns setof public.till_devices
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from constant timestamptz := private.start_of_business(c.day - 7);
begin
  if not exists (select 1 from public.till_devices d where d.shop_id = c.shop_id and d.seen_at < c.counted_at and d.device_id is distinct from c.device_id) then
    return;
  end if;
  return query
    select d.*
      from public.till_devices d
      join (select x.device_id, max(x.received_at) as arrived
              from (select s.device_id, s.received_at from public.sales s
                     where s.shop_id = c.shop_id and s.created_at >= v_from and s.created_at <= c.counted_at
                    union all
                    select e.device_id, e.received_at from public.till_events e
                     where e.shop_id = c.shop_id and e.actor = 'staff' and e.occurred_at >= v_from and e.occurred_at <= c.counted_at) x
             where x.device_id is not null
             group by x.device_id) w on w.device_id = d.device_id
     where d.shop_id = c.shop_id and d.seen_at < c.counted_at and d.device_id is distinct from c.device_id
       and w.arrived > coalesce(greatest(d.retired_at, case when c.others_used = false then c.others_at end, case when d.answered_at >= d.seen_at then d.answered_at end), '-infinity');
end;
$$;

-- The one place the cash is worked out: the tablet, the evening screen, the message and the month list read this.
-- status: none (not counted) · unknown (missing says why) · ok (within 1,00 €) · short · over
--   after_count    what was charged that day after the money was counted: not in the sum
--   without_bizum  the sum as far as it goes, where only the Bizum is missing
-- Never short or over while anything it rests on is waiting, late or from another day. The day runs from 06:00 to 06:00.
create or replace function private.cash_result_of(c public.cash_counts, p_versions integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from constant timestamptz := private.start_of_business(c.day);
  v_to constant timestamptz := private.start_of_business(c.day + 1);
  -- A figure read later than the money was counted has the payments made in between.
  v_card_to constant timestamptz := greatest(c.counted_at, c.card_at);
  v_bizum_to constant timestamptz := case when c.bizum_by_tickets then c.counted_at else greatest(c.counted_at, c.bizum_at) end;
  v_day record;
  s record;
  v_takings numeric;
  v_takings_from text;
  v_opening numeric := c.opening_float;
  v_bizum numeric := c.bizum_total;
  v_float jsonb;
  v_in numeric;
  v_out numeric;
  v_previous date;
  v_missing text[] := '{}';
  v_expected numeric;
  v_difference numeric;
  v_unsent integer;
  v_silent record;
  v_doubt text;
begin
  select coalesce(sum(m.amount) filter (where m.direction = 'in'), 0), coalesce(sum(m.amount) filter (where m.direction = 'out'), 0)
    into v_in, v_out
    from private.standing_cash_movements(c.shop_id, c.day, c.day) m;
  select d.booking_id, d.scale_amount, d.covers_from, d.covers_to, d.part_day into v_day from private.shop_days(c.day, c.day) d where d.shop_id = c.shop_id;
  select count(*)::integer as tickets,
         coalesce(sum(x.total_amount) filter (where x.counts), 0) as total,
         coalesce(sum(x.total_amount) filter (where x.counts and x.payment_method = 'bizum'), 0) as bizum,
         count(*) filter (where not x.counts)::integer as after_count,
         coalesce(sum(x.total_amount) filter (where not x.counts), 0) as after_total,
         coalesce(sum(x.total_amount) filter (where not x.counts and x.payment_method = 'cash'), 0) as after_cash,
         -- What the tablet still had to send when it sent the count, and has sent since: also sales made after counting.
         count(*) filter (where x.created_at <= c.received_at and x.received_at > c.received_at and (c.device_id is null or x.device_id = c.device_id))::integer as arrived,
         -- Paid by card, or by Bizum, after that figure was read and before the money was counted: it is not in the figure.
         coalesce(bool_or((x.payment_method = 'card' and x.created_at > c.card_at and x.created_at <= c.counted_at)
                          or (x.payment_method = 'bizum' and not c.bizum_by_tickets and x.created_at > c.bizum_at and x.created_at <= c.counted_at)), false) as figure_old
    into s
    from (select t.*, t.created_at <= case t.payment_method when 'card' then v_card_to when 'bizum' then v_bizum_to else c.counted_at end as counts
            from public.sales t
           where t.shop_id = c.shop_id and t.created_at >= v_from and t.created_at < v_to) x;

  if v_day.booking_id is not null and v_day.covers_from <> v_day.covers_to then
    v_missing := v_missing || 'takings_of_one_day'::text; -- two days in one total
  elsif v_day.part_day and v_day.booking_id is null then
    v_missing := v_missing || 'takings'::text; -- the till was off for hours, and nobody has typed what the scale took
  elsif s.tickets > 0 or v_day.booking_id is not null then
    v_takings := s.total + coalesce(v_day.scale_amount, 0);
    if v_day.booking_id is not null and v_day.scale_amount is null then
      v_takings := null; -- a deduction that cannot be worked out
      v_missing := v_missing || 'takings'::text;
    end if;
    v_takings_from := case when v_day.booking_id is null then 'till' when s.tickets = 0 then 'scale' else 'both' end;
  elsif c.typed_takings is not null then
    v_takings := c.typed_takings;
    v_takings_from := 'typed';
  else
    v_missing := v_missing || 'takings'::text;
  end if;

  -- What the evening before left. A night nobody counted: its cash may still be in the drawer. The very first count is exempt.
  v_float := private.opening_float(c.shop_id, c.day);
  if (v_float ->> 'counted_before')::boolean then
    v_previous := (v_float ->> 'day')::date;
  end if;
  if c.opening_filled then
    v_opening := (v_float ->> 'amount')::numeric + coalesce((v_float ->> 'after_cash')::numeric, 0);
  end if;
  if v_opening is null and not (c.opening_filled and v_previous is not null and v_float ->> 'moved' is null) then
    v_missing := v_missing || 'opening_float'::text;
  end if;
  if c.card_total is null then v_missing := v_missing || 'card'::text; end if;
  -- The tickets cannot say what was paid by Bizum at the scale.
  if c.bizum_by_tickets and (v_day.booking_id is null or v_day.scale_amount = 0) then
    v_bizum := s.bizum;
  end if;
  if v_bizum is null then v_missing := v_missing || 'bizum'::text; end if;

  v_unsent := greatest(c.unsent_sales - s.arrived, 0);
  -- That tablet has said since that nothing of the day is left: the sale was given up.
  if v_unsent > 0 and exists (select 1 from public.till_devices d where d.shop_id = c.shop_id and d.device_id = c.device_id
                                 and d.seen_at > c.received_at and c.day <> all (d.waiting)) then
    v_unsent := 0;
  end if;
  if v_unsent > 0 then
    v_missing := v_missing || 'unsent_sales'::text;
  elsif exists (select 1 from public.till_devices d, unnest(d.waiting) w (day)
                 where d.shop_id = c.shop_id
                   -- Counted the next day, that day's money may be in it.
                   and w.day between coalesce(v_previous, c.day) and greatest(c.day, private.business_day(c.counted_at))) then
    v_missing := v_missing || 'unsent_entries'::text;
  end if;
  -- A figure added later rests on no other tablet: only what was counted does.
  select count(*)::integer as many, min(x.seen_at) as since into v_silent from private.silent_tablets(c) x;
  if v_silent.many > 0 then v_missing := v_missing || 'silent_tablet'::text; end if;
  v_doubt := coalesce(private.count_in_doubt(c), case when s.figure_old then 'sold_meanwhile' end);
  if v_doubt is not null then v_missing := v_missing || v_doubt; end if;
  if v_previous is not null and v_float ->> 'moved' is null then
    v_missing := v_missing || 'previous_count'::text;
  end if;

  v_expected := v_opening + v_takings - c.card_total - v_bizum - v_out + v_in;
  v_difference := case when cardinality(v_missing) = 0 then c.counted - v_expected end;
  return jsonb_build_object(
    'status', case when v_difference is null then 'unknown' when abs(v_difference) <= 1 then 'ok' when v_difference < 0 then 'short' else 'over' end,
    'missing', to_jsonb(v_missing), 'previous_day', v_previous,
    'opening_float', v_opening, 'takings', v_takings, 'takings_from', v_takings_from, 'card_total', c.card_total, 'bizum_total', v_bizum,
    'cash_out', v_out, 'cash_in', v_in, 'expected', case when cardinality(v_missing) = 0 then v_expected end,
    'counted', c.counted, 'difference', v_difference, 'float_left', c.float_left, 'unsent_sales', v_unsent,
    'after_count', case when s.after_count > 0 then jsonb_build_object('count', s.after_count, 'total', s.after_total, 'cash', s.after_cash) end,
    'without_bizum', case when v_missing = array['bizum'] then v_opening + v_takings - c.card_total - v_out + v_in end,
    'silent', case when v_silent.many > 0 then jsonb_build_object('since', v_silent.since, 'count', v_silent.many) end,
    'others_used', c.others_used, 'others_at', c.others_at, 'counted_at', c.counted_at, 'made_at', c.made_at, 'count_id', c.id, 'versions', p_versions,
    'opening_filled', c.opening_filled, 'bizum_by_tickets', c.bizum_by_tickets, 'card_at', c.card_at, 'bizum_at', c.bizum_at, 'counting_from', c.counting_from);
end;
$$;

create or replace function private.cash_result(p_shop_id smallint, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.cash_counts := private.standing_cash_count(p_shop_id, p_day);
begin
  if c.id is null then
    return (select jsonb_build_object('status', 'none', 'cash_in', coalesce(sum(m.amount) filter (where m.direction = 'in'), 0),
                                      'cash_out', coalesce(sum(m.amount) filter (where m.direction = 'out'), 0))
              from private.standing_cash_movements(p_shop_id, p_day, p_day) m);
  end if;
  return private.cash_result_of(c, (select count(*)::integer from public.cash_counts k where k.shop_id = p_shop_id and k.day = p_day and k.voided_at is null));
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
                                 'bizum_total', k.bizum_total, 'opening_filled', k.opening_filled, 'bizum_by_tickets', k.bizum_by_tickets, 'typed_takings', k.typed_takings, 'counted', k.counted, 'float_left', k.float_left, 'shown', k.shown, 'voided_at', k.voided_at)
                                 order by k.counted_at, k.made_at, k.seq), '[]'::jsonb)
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

-- The count an entry holds. A time of the tablet is put right as the entry's own.
create or replace function private.cash_count_in(p_event public.till_events)
returns public.cash_counts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.cash_counts;
  v_old public.cash_counts;
  p constant jsonb := p_event.payload;
begin
  c.id := p_event.event_id;
  c.shop_id := p_event.shop_id;
  c.day := p_event.day;
  c.device_id := p_event.device_id;
  c.made_at := p_event.occurred_at;
  c.received_at := p_event.received_at;
  c.unsent_sales := p_event.unsent_sales;
  c.shown := p -> 'shown';
  -- Not later than the entry itself: a version made the next day still counts what was in the drawer that evening.
  c.counted_at := least(private.jsonb_text(p -> 'counted_at', 'counted_at', 40, true)::timestamptz + p_event.clock_offset, c.made_at);
  c.card_at := least(private.jsonb_text(p -> 'card_at', 'card_at', 40, false)::timestamptz + p_event.clock_offset, c.made_at);
  c.bizum_at := least(private.jsonb_text(p -> 'bizum_at', 'bizum_at', 40, false)::timestamptz + p_event.clock_offset, c.made_at);
  -- The same money as in that count. The tablet's clock would give its hour a little otherwise, and it would be another count.
  if p ? 'corrects' then
    select k.* into v_old from public.cash_counts k where k.id = private.jsonb_uuid(p -> 'corrects', 'corrects') and k.shop_id = c.shop_id and k.day = c.day;
    -- Not in silence: who corrects it believes that it stands.
    if v_old.voided_at is not null then
      raise exception 'CASH_COUNT_TAKEN_BACK' using detail = format('Recuento %s, anulado el %s', v_old.id, v_old.voided_at), errcode = 'P0001';
    end if;
    c.counted_at := coalesce(v_old.counted_at, c.counted_at);
  end if;
  c.counting_from := least(private.jsonb_text(p -> 'counting_from', 'counting_from', 40, false)::timestamptz + p_event.clock_offset, c.counted_at);
  -- Two clocks may differ by some minutes around 06:00.
  if c.counted_at < private.start_of_business(c.day) - interval '5 minutes' then
    raise exception 'ENTRY_DAY_NOT_ALLOWED' using detail = format('Caja del %s, contada el %s', c.day, c.counted_at), errcode = 'P0001';
  end if;
  if jsonb_typeof(p -> 'others_used') = 'boolean' then
    c.others_used := (p ->> 'others_used')::boolean;
    c.others_at := coalesce(least(private.jsonb_text(p -> 'others_at', 'others_at', 40, false)::timestamptz + p_event.clock_offset, c.made_at), c.made_at);
  elsif v_old.id is not null then
    c.others_used := v_old.others_used;
    c.others_at := v_old.others_at;
  end if;
  c.opening_filled := coalesce(p -> 'opening_filled' = 'true'::jsonb, false);
  c.bizum_by_tickets := coalesce(p -> 'bizum_by_tickets' = 'true'::jsonb, false);
  c.opening_float := private.jsonb_answered_amount(p, 'opening_float');
  c.card_total := private.jsonb_answered_amount(p, 'card_total');
  c.bizum_total := private.jsonb_answered_amount(p, 'bizum_total');
  -- Said as an answer, it is no number.
  if c.opening_filled then c.opening_float := null; end if;
  if c.bizum_by_tickets then c.bizum_total := null; end if;
  c.typed_takings := private.jsonb_num(p -> 'typed_takings', 'typed_takings', 0, 99999.99, 2, false);
  c.counted := private.jsonb_num(p -> 'counted', 'counted', 0, 99999.99, 2);
  c.float_left := private.jsonb_answered_amount(p, 'float_left');
  return c;
end;
$$;

-- "No, después no" is about the tablets and not only about one count: they are not asked about again.
create or replace function private.note_unused_tablets(c public.cash_counts)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_at constant timestamptz := c.others_at;
begin
  if c.others_used = false then
    c.others_used := null;
    update public.till_devices d set answered_at = greatest(d.answered_at, v_at)
     where d.shop_id = c.shop_id and d.device_id in (select x.device_id from private.silent_tablets(c) x);
  end if;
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
  c public.cash_counts := private.cash_count_in(p_event);
begin
  insert into public.cash_counts (id, shop_id, day, counted_at, made_at, received_at, opening_float, card_total, bizum_total, typed_takings, counted, float_left,
                                  unsent_sales, shown, device_id, opening_filled, bizum_by_tickets, card_at, bizum_at, counting_from, others_used, others_at, voided_at)
  values (c.id, c.shop_id, c.day, c.counted_at, c.made_at, c.received_at, c.opening_float, c.card_total, c.bizum_total, c.typed_takings, c.counted, c.float_left,
          c.unsent_sales, c.shown, c.device_id, c.opening_filled, c.bizum_by_tickets, c.card_at, c.bizum_at, c.counting_from, c.others_used, c.others_at,
          -- The owner has taken back a later one, and with it those before it: also one that was still on a tablet.
          case when exists (select 1 from public.cash_counts k where k.shop_id = c.shop_id and k.day = c.day and k.voided_at is not null and k.counted_at >= c.counted_at) then now() end);
  perform private.note_unused_tablets(c);
  return private.cash_result(c.shop_id, c.day);
end;
$$;

-- What a count would come to, before it is saved: the same sum, from the same entry, and nothing is written.
create or replace function public.preview_cash_count(p_event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e public.till_events;
  v_sent_at timestamptz;
  v_made_on date;
begin
  perform private.jsonb_require_object(p_event, 'p_event');
  perform private.jsonb_require_object(p_event -> 'payload', 'payload');
  e.event_id := private.jsonb_uuid(p_event -> 'event_id', 'event_id');
  e.shop_id := private.jsonb_int(p_event -> 'shop_id', 'shop_id', 1, 32767)::smallint;
  e.day := private.jsonb_date(p_event -> 'day', 'day', true);
  e.device_id := private.jsonb_text(p_event -> 'device_id', 'device_id', 64, false);
  e.payload := p_event -> 'payload';
  e.received_at := now();
  -- As submit_till_event() puts the times right.
  v_sent_at := private.jsonb_text(p_event -> 'sent_at', 'sent_at', 40, false)::timestamptz;
  e.clock_offset := case when abs(extract(epoch from now() - v_sent_at)) > 120 then now() - v_sent_at else interval '0' end;
  e.occurred_at := least(private.jsonb_text(p_event -> 'occurred_at', 'occurred_at', 40, true)::timestamptz + e.clock_offset, now());
  e.unsent_sales := coalesce(private.jsonb_int(p_event -> 'unsent_sales', 'unsent_sales', 0, 100000, false), 0)::integer;
  e.actor := private.jsonb_text(p_event -> 'actor', 'actor', 10, true);
  perform private.require_shop(e.shop_id, true);
  -- Only the days for which the entry itself would be taken (submit_till_event): it tells what they took.
  v_made_on := private.madrid_day(e.occurred_at);
  if e.occurred_at < now() - interval '30 days' then
    raise exception 'ENTRY_TOO_OLD' using detail = format('Se hizo el %s', v_made_on), errcode = 'P0001';
  end if;
  if e.day > v_made_on or e.day < private.first_day_of(e) then
    raise exception 'ENTRY_DAY_NOT_ALLOWED' using detail = format('Día %s, hecho el %s', e.day, v_made_on), errcode = 'P0001';
  end if;
  return private.cash_result_of(private.cash_count_in(e), 1);
end;
$$;
comment on function public.preview_cash_count(jsonb) is
  'What a cash_count entry (as submit_till_event takes it) would come to: CashResult, and nothing is written. Errors: INVALID_PAYLOAD, '
  'SHOP_NOT_FOUND, ENTRY_TOO_OLD, ENTRY_DAY_NOT_ALLOWED, CASH_COUNT_TAKEN_BACK.';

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

-- The owner takes a drawer's count back, as when it was saved on the wrong day: every version of it and the counts before it, or
-- an older one would stand again. Nothing is deleted, and the change of the next day no longer comes from it.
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
   where k.shop_id = v_count.shop_id and k.day = v_count.day and k.voided_at is null and k.counted_at <= v_count.counted_at;
  return jsonb_build_object('count_id', p_count_id, 'already_voided', v_count.voided_at is not null);
end;
$$;

comment on function public.void_cash_count(uuid) is
  'Takes the count of a drawer back, with every version of it and the counts before it, also one that arrives later. Returns {count_id, already_voided}. For the owner. '
  'Errors: CASH_COUNT_NOT_FOUND.';

-- The owner's answer about the tablets of which a count has heard nothing: 'unused' (not after their last word), 'used' (then it
-- has to be switched on), 'retired' (not used any more: they are asked about no more, on no day).
create or replace function public.answer_silent_tablet(p_count_id uuid, p_answer text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.cash_counts;
begin
  select k.* into c from public.cash_counts k where k.id = p_count_id and k.voided_at is null for update;
  if not found then
    raise exception 'CASH_COUNT_NOT_FOUND' using detail = format('No existe el recuento %s', p_count_id), errcode = 'P0001';
  end if;
  if p_answer = 'retired' then
    update public.till_devices d set retired_at = now()
     where d.shop_id = c.shop_id and d.device_id in (select x.device_id from private.silent_tablets(c) x);
  elsif p_answer in ('unused', 'used') then
    update public.cash_counts k set others_used = (p_answer = 'used'), others_at = now() where k.id = c.id returning k.* into c;
    perform private.note_unused_tablets(c);
  else
    perform private.invalid_payload('p_answer: unused, used o retired');
  end if;
  return private.cash_result(c.shop_id, c.day);
end;
$$;
comment on function public.answer_silent_tablet(uuid, text) is
  'Whether the tablets of which a count has heard nothing were used after their last word (unused, used), or are not used any more '
  '(retired). Returns CashResult. For the owner. Errors: INVALID_PAYLOAD, CASH_COUNT_NOT_FOUND.';

do $$
declare
  v_table text;
begin
  foreach v_table in array array['cash_movements', 'cash_counts', 'till_devices'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to service_role', v_table);
  end loop;
end;
$$;
revoke all on all functions in schema private from public;
revoke all on function public.cash_days(smallint, date, date) from public, anon, authenticated;
revoke all on function public.void_cash_count(uuid) from public, anon, authenticated;
revoke all on function public.preview_cash_count(jsonb) from public, anon, authenticated;
revoke all on function public.answer_silent_tablet(uuid, text) from public, anon, authenticated;
revoke all on function public.till_seen(smallint, text, timestamptz, date[], text) from public, anon, authenticated;
grant execute on function public.cash_days(smallint, date, date) to service_role;
grant execute on function public.void_cash_count(uuid) to service_role;
grant execute on function public.preview_cash_count(jsonb) to service_role;
grant execute on function public.answer_silent_tablet(uuid, text) to service_role;
grant execute on function public.till_seen(smallint, text, timestamptz, date[], text) to service_role;

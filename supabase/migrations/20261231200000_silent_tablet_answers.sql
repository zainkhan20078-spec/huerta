-- =============================================================================
-- A wrong "No, después no" about a tablet that does not answer can be put right (DECISIONS 85). Re-runnable.
--   answer_silent_tablet(count, 'used')  takes the "No" back, also one said at another count: they are asked about again
--   cash_result_of().answered            the tablets a "No" is about: with them his screen can show the question again
-- Of what was said about a tablet the last word stands, whoever said it and in whatever order it arrives. What the owner said
-- of a count holds for that count also against what is said at another one.
-- =============================================================================
alter table public.cash_counts add column if not exists others_by_owner boolean not null default false;
alter table public.till_devices add column if not exists used_at timestamptz;
comment on column public.cash_counts.others_by_owner is 'others_used is the owner''s word: what is said at another count does not change it for this one.';
comment on column public.till_devices.used_at is 'When somebody said last that it had been used after its last word: an older "No" counts for nothing, also one that arrives later.';

-- The other tablets that worked here in the seven days before a count and have said nothing since the money was counted,
-- whatever was answered about them; not those that are out of use. arrived: when the last thing they made came in.
create or replace function private.unheard_tablets(c public.cash_counts)
returns table (device_id text, seen_at timestamptz, answered_at timestamptz, arrived timestamptz)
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
    select d.device_id, d.seen_at, d.answered_at, w.arrived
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
       and w.arrived > coalesce(d.retired_at, '-infinity');
end;
$$;

-- As in 20261230400000, but a "No" said before a "Sí" holds no longer, unless the owner said it of this very count; and a "Sí"
-- of this count holds against an older "No" from another one, the owner's against any.
create or replace function private.silent_tablets(c public.cash_counts)
returns setof public.till_devices
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
    select d.*
      from private.unheard_tablets(c) u
      join public.till_devices d on d.shop_id = c.shop_id and d.device_id = u.device_id
     where u.arrived > coalesce(greatest(case when c.others_used = false and (c.others_by_owner or c.others_at >= coalesce(d.used_at, '-infinity')) then c.others_at end,
                                         case when u.answered_at >= u.seen_at and not (coalesce(c.others_used, false) and (c.others_by_owner or c.others_at > u.answered_at)) then u.answered_at end), '-infinity');
end;
$$;

-- An answer is about the tablets and not only about one count. "Sí" takes back what was said before it.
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
  if c.others_used is null then
    return;
  end if;
  -- In one order, so that two answers at once wait for each other.
  perform 1 from public.till_devices d where d.shop_id = c.shop_id order by d.device_id for update;
  if c.others_used then
    update public.till_devices d set answered_at = null, used_at = greatest(d.used_at, v_at)
     where d.shop_id = c.shop_id and v_at > coalesce(d.answered_at, '-infinity') and d.device_id in (select u.device_id from private.unheard_tablets(c) u);
  else
    c.others_used := null;
    update public.till_devices d set answered_at = greatest(d.answered_at, v_at)
     where d.shop_id = c.shop_id and v_at >= coalesce(d.used_at, '-infinity') and d.device_id in (select x.device_id from private.silent_tablets(c) x);
  end if;
end;
$$;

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
  v_said record;
  v_known boolean;
  v_at timestamptz;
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
  -- What was said last of this count holds for every version of it. A form that is opened again brings the old answer along:
  -- it is a new one only if it was given later. (A tablet's clock may move by some seconds between the two.)
  select k.others_used, k.others_at, k.others_by_owner into v_said from public.cash_counts k
   where k.shop_id = c.shop_id and k.day = c.day and k.counted_at = c.counted_at and k.others_used is not null
   order by k.others_at desc, k.seq desc limit 1;
  v_known := found;
  if jsonb_typeof(p -> 'others_used') = 'boolean' then
    c.others_used := (p ->> 'others_used')::boolean;
    v_at := coalesce(least(private.jsonb_text(p -> 'others_at', 'others_at', 40, false)::timestamptz + p_event.clock_offset, c.made_at), c.made_at);
  end if;
  if c.others_used is not null and (not v_known or (v_at > v_said.others_at and not (c.others_used = v_said.others_used and v_at <= v_said.others_at + interval '3 minutes'))) then
    c.others_at := v_at;
    c.others_by_owner := p_event.actor = 'owner';
  elsif v_known then
    c.others_used := v_said.others_used;
    c.others_at := v_said.others_at;
    c.others_by_owner := v_said.others_by_owner;
  end if;
  c.others_by_owner := coalesce(c.others_by_owner, false);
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
                                  unsent_sales, shown, device_id, opening_filled, bizum_by_tickets, card_at, bizum_at, counting_from, others_used, others_at, others_by_owner, voided_at)
  values (c.id, c.shop_id, c.day, c.counted_at, c.made_at, c.received_at, c.opening_float, c.card_total, c.bizum_total, c.typed_takings, c.counted, c.float_left,
          c.unsent_sales, c.shown, c.device_id, c.opening_filled, c.bizum_by_tickets, c.card_at, c.bizum_at, c.counting_from, c.others_used, c.others_at, c.others_by_owner,
          -- The owner has taken back a later one, and with it those before it: also one that was still on a tablet.
          case when exists (select 1 from public.cash_counts k where k.shop_id = c.shop_id and k.day = c.day and k.voided_at is not null and k.counted_at >= c.counted_at) then now() end);
  perform private.note_unused_tablets(c);
  return private.cash_result(c.shop_id, c.day);
end;
$$;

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
  v_answered jsonb;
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
  -- Somebody has answered for them. A wrong "No" is put right from here, so that he sees that there was one.
  select jsonb_build_object('since', min(u.seen_at), 'count', count(*)) into v_answered from private.unheard_tablets(c) u
   where u.device_id not in (select x.device_id from private.silent_tablets(c) x) having count(*) > 0;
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
    'answered', v_answered, 'others_used', c.others_used, 'others_at', c.others_at, 'counted_at', c.counted_at, 'made_at', c.made_at, 'count_id', c.id, 'versions', p_versions,
    'opening_filled', c.opening_filled, 'bizum_by_tickets', c.bizum_by_tickets, 'card_at', c.card_at, 'bizum_at', c.bizum_at, 'counting_from', c.counting_from);
end;
$$;

create or replace function public.answer_silent_tablet(p_count_id uuid, p_answer text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.cash_counts;
  v_devices text[];
begin
  select k.* into c from public.cash_counts k where k.id = p_count_id and k.voided_at is null for update;
  if not found then
    raise exception 'CASH_COUNT_NOT_FOUND' using detail = format('No existe el recuento %s', p_count_id), errcode = 'P0001';
  end if;
  if p_answer = 'retired' then
    -- Those that are asked about; where somebody has answered for all of them, those.
    select array_agg(x.device_id) into v_devices from private.silent_tablets(c) x;
    if v_devices is null then
      select array_agg(u.device_id) into v_devices from private.unheard_tablets(c) u;
    end if;
    update public.till_devices d set retired_at = now() where d.shop_id = c.shop_id and d.device_id = any (v_devices);
  elsif p_answer in ('unused', 'used') then
    update public.cash_counts k set others_used = (p_answer = 'used'), others_at = now(), others_by_owner = true where k.id = c.id returning k.* into c;
    perform private.note_unused_tablets(c);
  else
    perform private.invalid_payload('p_answer: unused, used o retired');
  end if;
  return private.cash_result(c.shop_id, c.day);
end;
$$;
comment on function public.answer_silent_tablet(uuid, text) is
  'Whether the tablets of which a count has heard nothing were used after their last word (unused, used), or are not used any more '
  '(retired). used also takes an earlier "unused" back. Returns CashResult. For the owner. Errors: INVALID_PAYLOAD, CASH_COUNT_NOT_FOUND.';

revoke all on all functions in schema private from public;
revoke all on function public.answer_silent_tablet(uuid, text) from public, anon, authenticated;
grant execute on function public.answer_silent_tablet(uuid, text) to service_role;

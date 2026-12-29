-- =============================================================================
-- submit_till_event: the one door for everything a tablet's outbox sends.
-- It answers a retry with the first answer, refuses an id used for something else,
-- checks who may write for which day, and calls private.apply_<kind>(event). A feature
-- adds its function; nothing here changes. Re-runnable.
--
-- Days are judged by when the entry was MADE, never by when it arrived: staff write for
-- their shop's current day and the opening day before it, the owner goes back 30 days. An
-- entry may be up to 30 days on its way, as a ticket may; after 7 it is marked (till_events.late).
-- =============================================================================

create or replace function private.madrid_day(p_at timestamptz)
returns date
language sql
immutable
security definer
set search_path = ''
as $$
  select (p_at at time zone 'Europe/Madrid')::date
$$;

-- 06:00 of a day: where sales or waste known only by their day are dated, so that every
-- count of that day comes after them.
create or replace function private.start_of_business(p_day date)
returns timestamptz
language sql
immutable
security definer
set search_path = ''
as $$
  select (p_day + time '06:00') at time zone 'Europe/Madrid'
$$;

-- The last day before p_day on which the shop opened: an opening day, or a day off on which it sold all the same. With
-- opening days not set: the last day on which anything was recorded there and then, within two weeks; else the day before.
-- What somebody writes afterwards for a day never makes it one: waste noted on Monday for the Sunday would shut Saturday out.
create or replace function private.previous_business_day(p_shop_id smallint, p_day date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day date := p_day - 1;
begin
  while v_day >= p_day - 14 loop
    if (not private.shop_closed_on(p_shop_id, v_day)
        and (private.opening_on(p_shop_id, v_day) = 'open'
             -- Made by 06:00 of the next morning: a closing after midnight is still of its evening.
             or exists (select 1 from public.till_events e
                         where e.shop_id = p_shop_id and e.day = v_day and e.occurred_at < private.start_of_business(v_day + 1))))
       or exists (select 1 from public.sales s where s.shop_id = p_shop_id
                     and s.created_at >= (v_day::timestamp at time zone 'Europe/Madrid')
                     and s.created_at < ((v_day + 1)::timestamp at time zone 'Europe/Madrid')) then
      return v_day;
    end if;
    v_day := v_day - 1;
  end loop;
  return p_day - 1;
end;
$$;

-- A question only a person can answer. The tablet keeps the entry as "Falta una respuesta".
create or replace function private.ask(p_question text, p_data jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  raise exception 'ANSWER_NEEDED'
    using detail = jsonb_build_object('question', p_question, 'data', p_data)::text, errcode = 'P0001';
end;
$$;

create or replace function public.submit_till_event(p_event jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event public.till_events;
  v_seen public.till_events;
  v_fn text;
  v_made_on date;
  v_first_day date;
  v_sent_at timestamptz;
begin
  perform private.jsonb_require_object(p_event, 'p_event');
  perform private.jsonb_require_object(p_event -> 'payload', 'payload');
  v_event.event_id := private.jsonb_uuid(p_event -> 'event_id', 'event_id');
  v_event.kind := private.jsonb_text(p_event -> 'kind', 'kind', 40, true);
  v_event.shop_id := private.jsonb_int(p_event -> 'shop_id', 'shop_id', 1, 32767)::smallint;
  v_event.day := private.jsonb_date(p_event -> 'day', 'day', true);
  -- sent_at is the tablet's own time at this attempt. More than 2 minutes from ours: its clock is off by that
  -- much, and so is everything it timed. Kept beside the payload, never inside: a retry has another sent_at.
  v_sent_at := private.jsonb_text(p_event -> 'sent_at', 'sent_at', 40, false)::timestamptz;
  v_event.clock_offset := case when abs(extract(epoch from now() - v_sent_at)) > 120 then now() - v_sent_at else interval '0' end;
  v_event.occurred_at := least(private.jsonb_text(p_event -> 'occurred_at', 'occurred_at', 40, true)::timestamptz + v_event.clock_offset, now());
  v_event.actor := private.jsonb_text(p_event -> 'actor', 'actor', 10, true);
  v_event.device_id := private.jsonb_text(p_event -> 'device_id', 'device_id', 64, false);
  v_event.payload := p_event -> 'payload';
  -- Said by the tablet at the moment of sending, so not part of what a retry must repeat.
  v_event.unsent_sales := coalesce(private.jsonb_int(p_event -> 'unsent_sales', 'unsent_sales', 0, 100000, false), 0)::integer;
  v_event.received_at := now();

  v_fn := format('private.apply_%s(public.till_events)', v_event.kind);
  if v_event.kind !~ '^[a-z][a-z_]{0,40}$' or to_regprocedure(v_fn) is null then
    raise exception 'UNKNOWN_EVENT' using detail = format('No se conoce «%s»', v_event.kind), errcode = 'P0001';
  end if;
  perform private.require_shop(v_event.shop_id, true);
  v_made_on := private.madrid_day(v_event.occurred_at);
  -- Before the entry is stored: it is no record of a day to its own check.
  v_first_day := case when v_event.actor = 'owner' then v_made_on - 30 else private.previous_business_day(v_event.shop_id, v_made_on) end;

  -- A concurrent delivery of the same entry waits here until the first one has committed.
  insert into public.till_events (event_id, kind, shop_id, day, occurred_at, received_at, actor, device_id, unsent_sales, clock_offset, payload)
  values (v_event.event_id, v_event.kind, v_event.shop_id, v_event.day, v_event.occurred_at, v_event.received_at, v_event.actor,
          v_event.device_id, v_event.unsent_sales, v_event.clock_offset, v_event.payload)
  on conflict (event_id) do nothing;
  if not found then
    select e.* into v_seen from public.till_events e where e.event_id = v_event.event_id;
    if v_seen.kind <> v_event.kind or v_seen.shop_id <> v_event.shop_id or v_seen.day <> v_event.day or v_seen.payload <> v_event.payload then
      raise exception 'EVENT_ID_CONFLICT' using detail = format('%s ya se guardó con otros datos', v_event.event_id), errcode = 'P0001';
    end if;
    return jsonb_build_object('event_id', v_seen.event_id, 'duplicate', true, 'result', v_seen.result);
  end if;

  if v_event.occurred_at < now() - interval '30 days' then
    raise exception 'ENTRY_TOO_OLD' using detail = format('Se hizo el %s', v_made_on), errcode = 'P0001';
  end if;
  if v_event.day > v_made_on or v_event.day < v_first_day then
    raise exception 'ENTRY_DAY_NOT_ALLOWED' using detail = format('Día %s, hecho el %s', v_event.day, v_made_on), errcode = 'P0001';
  end if;

  execute format('select private.apply_%s($1)', v_event.kind) into v_event.result using v_event;
  update public.till_events e set result = v_event.result where e.event_id = v_event.event_id;
  return jsonb_build_object('event_id', v_event.event_id, 'duplicate', false, 'result', v_event.result);
end;
$$;

comment on function public.submit_till_event(jsonb) is
  'One entry of a tablet''s outbox: {event_id, kind, shop_id, day, occurred_at, sent_at?, actor, device_id?, unsent_sales?, payload}. Returns {event_id, '
  'duplicate, result}. Errors: INVALID_PAYLOAD, UNKNOWN_EVENT, SHOP_NOT_FOUND, EVENT_ID_CONFLICT, ENTRY_TOO_OLD, ENTRY_DAY_NOT_ALLOWED, '
  'ANSWER_NEEDED (detail: {question, data}), and those of the kind.';

revoke all on all functions in schema private from public;
revoke all on function public.submit_till_event(jsonb) from public, anon, authenticated;
grant execute on function public.submit_till_event(jsonb) to service_role;

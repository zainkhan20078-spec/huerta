-- =============================================================================
-- What a drawer once came to stays (DECISIONS 98). Re-runnable.
--   cash_verdicts          every "Faltan" and "Sobran" that was worked out, and what it turned into afterwards
--   cash_days()            each day also has its history: for the owner alone. No other answer of the server tells of it
--   note_cash_preview()    "Ver resultado", which until now left nothing behind
-- A verdict is worked out from sales, entries, tablets and answers. So whenever one of them changes under a drawer that was
-- counted, it is worked out again at the end of that transaction, and a row is written if it has changed: one a change, however
-- often the tablets poll. Nothing here may ever stop a sale or an entry.
-- =============================================================================
create table if not exists public.cash_verdicts (
  id bigint generated always as identity primary key,
  shop_id smallint not null,
  day date not null,
  at timestamptz not null default now(),
  status text not null check (status in ('none', 'unknown', 'ok', 'short', 'over')),
  difference numeric(12, 2),
  missing text[] not null default '{}',
  previous_day date,
  preview boolean not null default false,
  cause text not null,
  detail jsonb not null default '{}',
  by_owner boolean not null default false,
  figures jsonb not null default '{}'
);
comment on table public.cash_verdicts is
  'What a drawer came to, from its first "Faltan" or "Sobran" on, a row for every change. at: when it was worked out. preview: seen before '
  'the count was saved ("Ver resultado"). cause, detail: what changed it; by_owner: he did. figures: what it was worked out from, so that '
  'a change shows also while the result is not known. Never changed, never deleted, for the owner alone. '
  'No foreign key: writing a row must not wait for whoever has locked its shop.';
create index if not exists cash_verdicts_shop_day_idx on public.cash_verdicts (shop_id, day, id);
create index if not exists cash_counts_shop_counted_idx on public.cash_counts (shop_id, counted_at);
create index if not exists cash_counts_shop_received_idx on public.cash_counts (shop_id, received_at);
alter table public.cash_verdicts enable row level security;
revoke all on public.cash_verdicts from public, anon, authenticated, service_role;

-- What a result is worked out from. A figure nobody knows is not in it.
create or replace function private.drawer_figures(p_result jsonb)
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object('opening_float', p_result -> 'opening_float', 'takings', p_result -> 'takings', 'card_total', p_result -> 'card_total',
                                              'bizum_total', p_result -> 'bizum_total', 'cash_in', p_result -> 'cash_in', 'cash_out', p_result -> 'cash_out', 'counted', p_result -> 'counted'))
$$;

-- Whether what a drawer comes to now is not what was written last. Nothing is written before the first shortage or surplus. While
-- nothing can be said of it a changed figure is a change too: else whatever makes the result known again would stand as its cause.
create or replace function private.verdict_changed(p_shop_id smallint, p_day date, p_result jsonb)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.cash_verdicts;
begin
  select x.* into v from public.cash_verdicts x where x.shop_id = p_shop_id and x.day = p_day and not x.preview order by x.id desc limit 1;
  if not found then
    return p_result ->> 'status' in ('short', 'over');
  end if;
  return (v.status, v.difference) is distinct from (p_result ->> 'status', (p_result ->> 'difference')::numeric)
      or (v.status in ('unknown', 'none') and v.figures is distinct from private.drawer_figures(p_result));
end;
$$;

-- Works the drawers of those days out again. The lock is taken after this transaction has written and is held until it commits:
-- of two at once the second sees what the first did. Whoever has it asks for no other lock.
create or replace function private.note_drawers(p_shop_id smallint, p_days date[], p_cause text, p_by_owner boolean, p_detail jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_day date;
  r jsonb;
begin
  if coalesce(cardinality(p_days), 0) = 0 then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('cash_verdicts'), p_shop_id);
  foreach v_day in array p_days loop
    r := private.cash_result(p_shop_id, v_day);
    if private.verdict_changed(p_shop_id, v_day, r) then
      insert into public.cash_verdicts (shop_id, day, status, difference, missing, previous_day, cause, by_owner, detail, figures)
      values (p_shop_id, v_day, r ->> 'status', (r ->> 'difference')::numeric,
              coalesce((select array_agg(m.x) from jsonb_array_elements_text(r -> 'missing') m (x)), '{}'), (r ->> 'previous_day')::date,
              p_cause, coalesce(p_by_owner, false), jsonb_strip_nulls(coalesce(p_detail, '{}')), private.drawer_figures(r));
    end if;
  end loop;
exception when others then
  -- The sale, or the entry, counts for more. The owner's next look writes what is missing here.
  raise warning 'cash_verdicts, tienda %: %', p_shop_id, sqlerrm;
end;
$$;

-- The days on which something can have changed: those counted between two days, the next one counted after them, whose opening
-- money comes from there, and those of which the money was counted, or the count came in, after a moment.
create or replace function private.counted_days(p_shop_id smallint, p_from date, p_to date, p_since timestamptz)
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_agg(d.day order by d.day)
    from (select x.day from (
            select k.day from public.cash_counts k where k.shop_id = p_shop_id and k.day between p_from and p_to
            union
            (select k.day from public.cash_counts k where k.shop_id = p_shop_id and k.day > p_to order by k.day limit 1)
            union
            select k.day from public.cash_counts k where k.shop_id = p_shop_id and k.counted_at >= p_since
            union
            select k.day from public.cash_counts k where k.shop_id = p_shop_id and k.received_at >= p_since) x
           order by x.day desc limit 60) d
$$;

create or replace function private.note_after_sale()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_day constant date := private.business_day(new.created_at);
begin
  perform private.note_drawers(new.shop_id, private.counted_days(new.shop_id, v_day, v_day, new.created_at), 'sale', false,
                               jsonb_build_object('of_day', v_day, 'amount', new.total_amount, 'payment', new.payment_method, 'sold_at', new.created_at));
  return null;
end;
$$;

-- An entry is stored before what it writes, so it is the first to be asked at the end: its cause is the one that stands.
create or replace function private.note_after_entry()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p constant jsonb := new.payload;
  v_from date := new.day - 3;
  v_to date := new.day;
  -- The day that changes: the entry's, but for a movement taken back.
  v_of date := new.day;
  v_since timestamptz := new.occurred_at;
  v_cause text := 'entry';
  v_detail jsonb := '{}';
  v_old jsonb;
begin
  if new.kind = 'cash_count' then
    v_cause := 'count';
    if p ? 'corrects' then
      select to_jsonb(k) into v_old from public.cash_counts k where k.id::text = p ->> 'corrects';
    end if;
    if v_old is not null then
      v_detail := jsonb_build_object('changed', (
        select coalesce(jsonb_agg(f.name order by f.n), '[]'::jsonb)
          from unnest(array['opening_float', 'card_total', 'bizum_total', 'typed_takings', 'counted', 'float_left']) with ordinality f (name, n)
         where (p ->> f.name)::numeric is distinct from (v_old ->> f.name)::numeric));
      v_cause := case when jsonb_typeof(p -> 'others_used') = 'boolean' and v_detail -> 'changed' = '[]'::jsonb then 'answer' else 'correction' end;
    end if;
    if jsonb_typeof(p -> 'others_used') = 'boolean' then
      v_detail := v_detail || jsonb_build_object('used', p -> 'others_used');
      -- Said of the tablets, it holds for other evenings too, as the owner's answer does (below).
      v_since := v_since - interval '8 days';
    end if;
  elsif new.kind = 'cash_movement' then
    v_cause := case when p ? 'cancels' then 'movement_back' else 'movement' end;
    v_detail := jsonb_build_object('direction', p -> 'direction', 'amount', p -> 'amount');
    if p ? 'cancels' then
      -- It may name any day: what it takes back is of the movement's own (private.apply_cash_movement).
      select m.day into v_of from public.cash_movements m where m.id = (p ->> 'cancels')::uuid;
      v_of := coalesce(v_of, new.day);
      v_from := least(v_from, v_of);
      v_to := greatest(v_to, v_of);
    end if;
  elsif new.kind = 'scale_sales' then
    v_cause := 'total';
    v_from := least(v_from, (p ->> 'day_from')::date);
  end if;
  perform private.note_drawers(new.shop_id, private.counted_days(new.shop_id, v_from, v_to, v_since), v_cause, new.actor = 'owner', v_detail || jsonb_build_object('of_day', v_of));
  return null;
exception when others then
  raise warning 'cash_verdicts, apunte %: %', new.event_id, sqlerrm;
  return null;
end;
$$;

-- The owner takes a count back, or answers.
create or replace function private.note_after_count()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_void constant boolean := new.voided_at is distinct from old.voided_at;
begin
  -- His word is about the tablets: it holds for other evenings too.
  perform private.note_drawers(new.shop_id, private.counted_days(new.shop_id, new.day - 8, new.day, case when not v_void then new.counted_at - interval '8 days' end),
                               case when v_void then 'void' else 'owner_answer' end, true,
                               jsonb_build_object('of_day', new.day, 'used', case when not v_void then new.owner_used end));
  return null;
end;
$$;

create or replace function private.note_after_tablet()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_from date;
  v_to date;
  v_since constant timestamptz := case when tg_op = 'UPDATE' then old.seen_at end;
  v_retired constant boolean := tg_op = 'UPDATE' and new.retired_at is distinct from old.retired_at;
begin
  if tg_op = 'INSERT' or new.waiting is distinct from old.waiting then
    select min(w.day) - 3, max(w.day) into v_from, v_to from unnest(new.waiting || case when tg_op = 'UPDATE' then old.waiting else '{}'::date[] end) w (day);
  end if;
  perform private.note_drawers(new.shop_id, private.counted_days(new.shop_id, v_from, v_to, v_since),
                               case when v_retired then 'retired' else 'tablet' end, v_retired, jsonb_build_object('waiting', new.waiting <> '{}'));
  return null;
end;
$$;

create or replace function private.note_after_total()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform private.note_drawers(new.shop_id, private.counted_days(new.shop_id, new.day_from - 3, new.day_to, null), 'total_void', true, jsonb_build_object('of_day', new.day_to));
  return null;
end;
$$;

create or replace function private.note_after_closed_day()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_shop constant smallint := case when tg_op = 'DELETE' then old.shop_id else new.shop_id end;
  v_day constant date := case when tg_op = 'DELETE' then old.day else new.day end;
begin
  perform private.note_drawers(v_shop, private.counted_days(v_shop, v_day - 3, v_day, null), 'open_days', true, jsonb_build_object('of_day', v_day));
  return null;
end;
$$;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('sales', 'insert', '', 'note_after_sale'),
      ('till_events', 'insert', '', 'note_after_entry'),
      ('cash_counts', 'update', 'when (old.voided_at is distinct from new.voided_at or old.owner_at is distinct from new.owner_at)', 'note_after_count'),
      ('till_devices', 'insert or update', '', 'note_after_tablet'),
      ('scale_bookings', 'update', '', 'note_after_total'),
      ('shop_closed_days', 'insert or delete', '', 'note_after_closed_day')) x (tab, what, cond, fn)
  loop
    execute format('drop trigger if exists drawer_verdict on public.%I', t.tab);
    -- At the end of the transaction: the entry and all that it writes are one change.
    execute format('create constraint trigger drawer_verdict after %s on public.%I deferrable initially deferred for each row %s execute function private.%I()', t.what, t.tab, t.cond, t.fn);
  end loop;
end;
$$;

-- Evenings of which nothing is written begin with what stands, as of when that count was made: those from before this file.
create or replace function private.begin_drawer_histories(p_from date, p_to date, p_shop_id smallint default null)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.cash_verdicts (shop_id, day, at, status, difference, cause, figures)
  select k.shop_id, k.day, k.made_at, r.result ->> 'status', (r.result ->> 'difference')::numeric, 'before', private.drawer_figures(r.result)
    from (select distinct on (x.shop_id, x.day) x.* from public.cash_counts x
           where x.voided_at is null and x.day between p_from and p_to and (p_shop_id is null or x.shop_id = p_shop_id)
             and not exists (select 1 from public.cash_verdicts v where v.shop_id = x.shop_id and v.day = x.day and not v.preview)
           order by x.shop_id, x.day, x.counted_at desc, x.made_at desc, x.seq desc) k
   cross join lateral (select private.cash_result(k.shop_id, k.day) as result) r
   where r.result ->> 'status' in ('short', 'over')
   order by k.day, k.shop_id
$$;

-- As in 20261230400000, with each day's history. Volatile: what a switch changed, or a trigger could not write, is written when he looks.
create or replace function private.drawer_history(p_shop_id smallint, p_day date, p_result jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if private.verdict_changed(p_shop_id, p_day, p_result) then
    if exists (select 1 from public.cash_verdicts v where v.shop_id = p_shop_id and v.day = p_day and not v.preview) then
      perform private.note_drawers(p_shop_id, array[p_day], 'other', false, null);
    else
      perform private.begin_drawer_histories(p_day, p_day, p_shop_id);
    end if;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('at', v.at, 'status', v.status, 'difference', v.difference, 'missing', to_jsonb(v.missing), 'previous_day', v.previous_day,
                                                       'preview', v.preview, 'cause', v.cause, 'detail', v.detail, 'by_owner', v.by_owner, 'figures', v.figures) order by v.id), '[]'::jsonb)
            from public.cash_verdicts v where v.shop_id = p_shop_id and v.day = p_day);
end;
$$;

create or replace function public.cash_days(p_shop_id smallint, p_from date, p_to date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform private.require_shop(p_shop_id, false);
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 92 then
    perform private.invalid_payload('Rango de fechas no válido (p_from <= p_to, 93 días como máximo)');
  end if;
  return (
    select coalesce(jsonb_agg(r.result || jsonb_build_object(
             'day', g.day::date,
             'opening', private.opening_on(p_shop_id, g.day::date),
             'closed', private.shop_closed_on(p_shop_id, g.day::date),
             'withdrawn', (select coalesce(sum(m.amount), 0) from private.standing_cash_movements(p_shop_id, g.day::date, g.day::date) m where m.reason = 'withdrawal'),
             'counts', (select coalesce(jsonb_agg(jsonb_build_object(
                                 'count_id', k.id, 'counted_at', k.counted_at, 'made_at', k.made_at, 'opening_float', k.opening_float, 'card_total', k.card_total,
                                 'bizum_total', k.bizum_total, 'opening_filled', k.opening_filled, 'bizum_by_tickets', k.bizum_by_tickets, 'typed_takings', k.typed_takings, 'counted', k.counted, 'float_left', k.float_left, 'shown', k.shown, 'voided_at', k.voided_at)
                                 order by k.counted_at, k.made_at, k.seq), '[]'::jsonb)
                          from public.cash_counts k where k.shop_id = p_shop_id and k.day = g.day::date),
             'history', private.drawer_history(p_shop_id, g.day::date, r.result),
             'movements', private.cash_movements_of(p_shop_id, g.day::date)) order by g.day), '[]'::jsonb)
      from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as g (day)
     cross join lateral (select private.cash_result(p_shop_id, g.day::date) as result) r);
end;
$$;

-- "Ver resultado": what the shop was shown, and can still make right before it saves. Its answer is preview_cash_count()'s, and says
-- nothing of the row. A row for every other amount of a day, up to fifty.
create or replace function public.note_cash_preview(p_event jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r constant jsonb := public.preview_cash_count(p_event);
  v_shop constant smallint := (p_event ->> 'shop_id')::smallint;
  v_day constant date := (p_event ->> 'day')::date;
begin
  if r ->> 'status' in ('short', 'over') and p_event ->> 'actor' = 'staff' then
    begin
      perform pg_advisory_xact_lock(hashtext('cash_verdicts'), v_shop);
      insert into public.cash_verdicts (shop_id, day, status, difference, preview, cause)
      select v_shop, v_day, r ->> 'status', (r ->> 'difference')::numeric, true, 'preview'
       where not exists (select 1 from public.cash_verdicts v where v.shop_id = v_shop and v.day = v_day and v.preview and v.difference = (r ->> 'difference')::numeric)
         and (select count(*) from public.cash_verdicts v where v.shop_id = v_shop and v.day = v_day and v.preview) < 50;
    exception when others then
      raise warning 'cash_verdicts, tienda %: %', v_shop, sqlerrm;
    end;
  end if;
  return r;
end;
$$;
comment on function public.note_cash_preview(jsonb) is
  'preview_cash_count(), and a shortage or surplus it shows the shop is kept for the owner (cash_verdicts). The count itself is not stored. Returns CashResult. '
  'Errors: as preview_cash_count.';

select private.begin_drawer_histories('-infinity', 'infinity');

revoke all on all functions in schema private from public;
revoke all on function public.cash_days(smallint, date, date) from public, anon, authenticated;
revoke all on function public.note_cash_preview(jsonb) from public, anon, authenticated;
grant execute on function public.cash_days(smallint, date, date) to service_role;
grant execute on function public.note_cash_preview(jsonb) to service_role;

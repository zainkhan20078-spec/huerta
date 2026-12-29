-- =============================================================================
-- The ledger learns three things: units beside grams, WHEN something happened (not
-- only when it was posted), and shelf counts that stand.
-- Re-runnable.
--
-- Invariants (tests/sql/ledger-counts-property.test.ts):
--   I1  for every count c that was not undone:
--         sum of the rows of its shop and product with happened_at <= c.counted_at
--         = what was counted.
--   I2  stock = last count + everything that happened after it.
--   I3  exactly one of grams_delta / units_delta is set, and never 0.
--   I4  stock_levels = sum of the ledger, always.
-- They hold whatever the order in which sales, waste, deliveries, corrections and
-- counts reach the server, because the ledger's own trigger posts the balancing row.
--
-- 'count' rows now have two writers. A stock restart (20261228100200) names no count:
-- reference_id and corrects_id are null. Everything a shelf count does names it.
-- =============================================================================

-- 1. Columns ------------------------------------------------------------------
alter table public.inventory_ledger
  add column if not exists units_delta integer,
  add column if not exists happened_at timestamptz,
  add column if not exists corrects_id bigint references public.inventory_ledger (id);
alter table public.inventory_ledger alter column grams_delta drop not null;

comment on column public.inventory_ledger.units_delta is
  'Whole units, for products sold by unit; grams_delta is then null. Never added to grams.';
comment on column public.inventory_ledger.happened_at is
  'When it happened (device time for offline entries). Null = when it was posted, or for a sale the time of its ticket: '
  'rows older than 20261229000100, and those loaded with the triggers off.';
comment on column public.inventory_ledger.corrects_id is
  'The row this one takes back (same movement type, opposite sign), or, for a ''count'' row, the late row it balances.';

-- 2. Constraints ---------------------------------------------------------------
alter table public.inventory_ledger drop constraint if exists inventory_ledger_grams_delta_non_zero;
alter table public.inventory_ledger add constraint inventory_ledger_grams_delta_non_zero
  check (coalesce(grams_delta, units_delta) <> 0);
alter table public.inventory_ledger drop constraint if exists inventory_ledger_one_quantity;
alter table public.inventory_ledger add constraint inventory_ledger_one_quantity
  check (num_nonnulls(grams_delta, units_delta) = 1);

alter table public.inventory_ledger drop constraint if exists inventory_ledger_sign_check;
alter table public.inventory_ledger add constraint inventory_ledger_sign_check check (
  case
    when movement_type = 'count' then true
    when movement_type in ('unloading', 'transfer_in')
      then (coalesce(grams_delta, units_delta) > 0) = (corrects_id is null)
    else (coalesce(grams_delta, units_delta) < 0) = (corrects_id is null)
  end);

-- Whoever writes a row without saying when it happened: the sale's own time, else the time it was posted.
create or replace function private.inventory_ledger_happened_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.happened_at is null then
    if new.movement_type = 'sale' then
      select si.created_at into new.happened_at from public.sale_items si where si.id = new.reference_id;
    end if;
    new.happened_at := coalesce(new.happened_at, new.created_at);
  end if;
  return new;
end;
$$;
create or replace trigger stamp_happened_at
  before insert on public.inventory_ledger
  for each row execute function private.inventory_ledger_happened_at();

-- 3. Indexes. Same names as in the baseline: re-running it finds them and leaves them.
drop index if exists public.inventory_ledger_sale_ref_uidx;
create unique index inventory_ledger_sale_ref_uidx
  on public.inventory_ledger (reference_id) where movement_type = 'sale' and corrects_id is null;
drop index if exists public.inventory_ledger_spoilage_ref_uidx;
create unique index inventory_ledger_spoilage_ref_uidx
  on public.inventory_ledger (reference_id) where movement_type = 'spoilage' and corrects_id is null;
-- A row is taken back at most once, and balanced at most once.
create unique index if not exists inventory_ledger_reversal_uidx
  on public.inventory_ledger (corrects_id) where corrects_id is not null and movement_type <> 'count';
create unique index if not exists inventory_ledger_balancing_uidx
  on public.inventory_ledger (corrects_id) where corrects_id is not null and movement_type = 'count';

-- 4. Shelf counts --------------------------------------------------------------
create table if not exists public.stock_counts (
  id uuid primary key,
  seq bigint generated always as identity,
  event_id uuid not null,
  shop_id smallint not null references public.shops (id),
  product_id uuid not null references public.products (id),
  counted_at timestamptz not null,
  closing_day date,
  grams bigint,
  units integer,
  quarters smallint,
  doubtful boolean not null default false,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint stock_counts_one_quantity check (num_nonnulls(grams, units) = 1 and coalesce(grams, units) >= 0),
  constraint stock_counts_quarters_positive check (quarters >= 0)
);
comment on table public.stock_counts is
  'What was on the shelf. Never changed, only undone (voided_at). 0 means "Nada"; a product '
  'nobody counted has no row. closing_day: the business day whose closing it belongs to, null for a count at any other time.';

create index if not exists stock_counts_active_idx
  on public.stock_counts (shop_id, product_id, counted_at, seq) where voided_at is null;
create index if not exists stock_counts_product_id_idx on public.stock_counts (product_id);
create index if not exists stock_counts_event_id_idx on public.stock_counts (event_id);
create index if not exists stock_counts_shop_closing_idx on public.stock_counts (shop_id, closing_day);

-- 5. Stock per shop x product, kept by the ledger's trigger --------------------
create table if not exists public.stock_levels (
  shop_id smallint not null references public.shops (id),
  product_id uuid not null references public.products (id),
  grams bigint,
  units bigint,
  first_at timestamptz not null,
  first_in_at timestamptz,
  last_in_at timestamptz,
  primary key (shop_id, product_id),
  -- Also what stops grams and units of one product from mixing.
  constraint stock_levels_one_unit check (num_nonnulls(grams, units) = 1)
);
comment on table public.stock_levels is
  'Sum of inventory_ledger per shop and product. first_at and first_in_at: when its first row and its first arrival were '
  'posted (what stock_currency() counts from). last_in_at: when the last arrival happened (whether it came after a count). '
  'Written only by the ledger''s trigger and private.rebuild_stock_levels(); private.stock_levels_check() compares it with the ledger.';
create index if not exists stock_levels_product_id_idx on public.stock_levels (product_id);

-- 6. Locking -------------------------------------------------------------------
-- Every ledger writer holds its shops' locks until it commits, so a count and a late
-- sale cannot miss each other. Order, always: the table, then the shops by id. The
-- table first, because inventory_snapshot() queues for the whole table.
create or replace function private.lock_shop_stock(p_shop_ids smallint[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id smallint;
begin
  -- Whoever takes the lock then reads what others committed before giving it up. Under REPEATABLE READ
  -- it would read an older picture and write a wrong stock without any error, so that is an error.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'The stock ledger is written under READ COMMITTED only, not %', current_setting('transaction_isolation');
  end if;
  lock table public.inventory_ledger in row exclusive mode;
  for v_id in select distinct x.id from unnest(p_shop_ids) as x (id) where x.id is not null order by 1 loop
    perform pg_advisory_xact_lock(20261229, v_id::integer);
  end loop;
end;
$$;

-- 7. The trigger: counts that stand and stock_levels, for every present and future writer --------
create or replace function private.inventory_ledger_posted()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  -- A statement trigger also fires for a statement that inserted nothing.
  if not exists (select 1 from new_rows) then
    return null;
  end if;
  perform private.lock_shop_stock(array(select distinct n.shop_id from new_rows n));

  -- What happened at or before a count and is posted after it is already in the count:
  -- the first count that followed it takes it back. A balancing row is never balanced.
  -- A restart had counted everything as nothing: what a count from before it writes later, or what
  -- takes back an entry from before it, is taken back by the restart. (Only a sale that arrives late
  -- still leaves the stock after a restart, as it did before shelf counts existed.)
  insert into public.inventory_ledger
    (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at, corrects_id)
  select n.shop_id, n.product_id, -n.grams_delta, -n.units_delta, 'count', c.id, 'Ajuste: pasó antes del recuento', c.at, n.id
    from new_rows n
    left join public.stock_counts own on n.movement_type = 'count' and own.id = n.reference_id
   cross join lateral (
     select f.id, f.at
       from (
         (select x.id, x.counted_at as at
            from public.stock_counts x
           where x.shop_id = n.shop_id
             and x.product_id = n.product_id
             and x.voided_at is null
             and x.counted_at >= n.happened_at
             and (own.id is null or (x.counted_at, x.seq) > (own.counted_at, own.seq))
           order by x.counted_at, x.seq
           limit 1)
         union all
         (select null::uuid, r.restarted_at
            from public.shop_stock_restarts r
           where (own.id is not null or n.corrects_id is not null) and r.shop_id = n.shop_id and r.restarted_at >= n.happened_at
           order by r.restarted_at
           limit 1)) f
      order by f.at, f.id nulls last
      limit 1) c
   where not (n.movement_type = 'count' and n.corrects_id is not null)
   order by n.id;

  insert into public.stock_levels as sl (shop_id, product_id, grams, units, first_at, first_in_at, last_in_at)
  select n.shop_id,
         n.product_id,
         sum(n.grams_delta)::bigint,
         sum(n.units_delta)::bigint,
         min(n.created_at),
         min(n.created_at) filter (where n.movement_type in ('unloading', 'transfer_in') and n.corrects_id is null),
         max(n.happened_at) filter (where n.movement_type in ('unloading', 'transfer_in') and n.corrects_id is null)
    from new_rows n
   group by n.shop_id, n.product_id
   order by n.shop_id, n.product_id
  on conflict (shop_id, product_id) do update
     set grams = coalesce(sl.grams + excluded.grams, sl.grams, excluded.grams),
         units = coalesce(sl.units + excluded.units, sl.units, excluded.units),
         first_at = least(sl.first_at, excluded.first_at),
         first_in_at = least(sl.first_in_at, excluded.first_in_at),
         last_in_at = greatest(sl.last_in_at, excluded.last_in_at);
  return null;
end;
$$;

create or replace trigger inventory_ledger_posted
  after insert on public.inventory_ledger
  referencing new table as new_rows
  for each statement execute function private.inventory_ledger_posted();

-- Works stock_levels out again from the ledger, for these shops or for all. For the stock there is
-- already (just below), for a repair (docs/OPERATIONS.md), and for whoever loads ledger rows with the
-- triggers off, as the public demo does with its invented trade. Writers wait meanwhile.
create or replace function private.rebuild_stock_levels(p_shop_ids smallint[] default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  lock table public.inventory_ledger in share row exclusive mode;
  delete from public.stock_levels sl where p_shop_ids is null or sl.shop_id = any (p_shop_ids);
  insert into public.stock_levels (shop_id, product_id, grams, units, first_at, first_in_at, last_in_at)
  select l.shop_id, l.product_id, sum(l.grams_delta)::bigint, sum(l.units_delta)::bigint,
         min(l.created_at),
         min(l.created_at) filter (where l.movement_type in ('unloading', 'transfer_in') and l.corrects_id is null),
         max(coalesce(l.happened_at, l.created_at)) filter (where l.movement_type in ('unloading', 'transfer_in') and l.corrects_id is null)
    from public.inventory_ledger l
   where p_shop_ids is null or l.shop_id = any (p_shop_ids)
   group by l.shop_id, l.product_id;
end;
$$;
select private.rebuild_stock_levels();

create or replace function private.stock_levels_check()
returns table (shop_id smallint, product_id uuid, ledger_grams bigint, level_grams bigint, ledger_units bigint, level_units bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with sums as (
    select l.shop_id, l.product_id, coalesce(sum(l.grams_delta), 0)::bigint as grams, coalesce(sum(l.units_delta), 0)::bigint as units
      from public.inventory_ledger l group by 1, 2)
  select coalesce(s.shop_id, v.shop_id), coalesce(s.product_id, v.product_id),
         coalesce(s.grams, 0), coalesce(v.grams, 0), coalesce(s.units, 0), coalesce(v.units, 0)
    from sums s
    full join public.stock_levels v on v.shop_id = s.shop_id and v.product_id = s.product_id
   where coalesce(s.grams, 0) <> coalesce(v.grams, 0) or coalesce(s.units, 0) <> coalesce(v.units, 0)
$$;

-- 8. Counting and undoing a count (internal: the RPCs of shelf counts call them) ------------
-- In the product's own unit: p_grams or p_units. Returns true when it was new.
create or replace function private.post_count(
  p_id uuid, p_event_id uuid, p_shop_id smallint, p_product_id uuid, p_counted_at timestamptz,
  p_closing_day date, p_grams bigint, p_units integer, p_quarters smallint, p_doubtful boolean
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_at timestamptz := least(p_counted_at, now());
  v_id uuid;
  v_grams bigint;
  v_units bigint;
begin
  perform private.lock_shop_stock(array[p_shop_id]);

  insert into public.stock_counts (id, event_id, shop_id, product_id, counted_at, closing_day, grams, units, quarters, doubtful)
  values (p_id, p_event_id, p_shop_id, p_product_id, v_at, p_closing_day, p_grams, p_units, p_quarters, coalesce(p_doubtful, false))
  on conflict (id) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;

  select coalesce(sum(l.grams_delta), 0), coalesce(sum(l.units_delta), 0)
    into v_grams, v_units
    from public.inventory_ledger l
   where l.shop_id = p_shop_id and l.product_id = p_product_id
     and coalesce(l.happened_at, l.created_at) <= v_at;

  if coalesce(p_grams - v_grams, p_units - v_units) <> 0 then
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, happened_at)
    values (p_shop_id, p_product_id, p_grams - v_grams, p_units - v_units, 'count', p_id, v_at);
  end if;
  return true;
end;
$$;

-- Takes back everything a count did. Both the count and its undoing stay visible.
create or replace function private.void_count(p_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count public.stock_counts;
  v_grams bigint;
  v_units bigint;
begin
  select c.* into v_count from public.stock_counts c where c.id = p_id;
  if not found then
    raise exception 'COUNT_NOT_FOUND' using detail = format('No existe el recuento %s', p_id), errcode = 'P0001';
  end if;
  perform private.lock_shop_stock(array[v_count.shop_id]);

  update public.stock_counts set voided_at = now() where id = p_id and voided_at is null;
  if not found then
    return false;
  end if;

  select sum(l.grams_delta), sum(l.units_delta) into v_grams, v_units
    from public.inventory_ledger l
   where l.movement_type = 'count' and l.reference_id = p_id;
  if coalesce(v_grams, v_units, 0) <> 0 then
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at)
    values (v_count.shop_id, v_count.product_id, -v_grams, -v_units, 'count', p_id, 'Recuento anulado', v_count.counted_at);
  end if;
  return true;
end;
$$;

-- Takes back one row (a voided waste entry, a replaced scale sale): same type, same
-- time, same reference, opposite sign. Returns false when it was taken back before.
create or replace function private.reverse_ledger_row(p_ledger_id bigint, p_note text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_new bigint;
begin
  insert into public.inventory_ledger
    (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at, corrects_id)
  select l.shop_id, l.product_id, -l.grams_delta, -l.units_delta, l.movement_type, l.reference_id, p_note,
         coalesce(l.happened_at, l.created_at), l.id
    from public.inventory_ledger l
   where l.id = p_ledger_id and l.corrects_id is null and l.movement_type <> 'count'
  on conflict do nothing
  returning id into v_new;
  return v_new is not null;
end;
$$;

-- 9. "Empezar de cero" (20261228100200), now also for goods by unit, and under the shop's lock: what is
-- sold or counted at that moment comes before it or after it, never in between.
create or replace function public.restart_shop_stock(p_shop_id smallint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_products integer;
  v_grams bigint;
begin
  perform private.require_shop(p_shop_id, false);
  perform private.lock_shop_stock(array[p_shop_id]);

  with balances as (
    select l.product_id, sum(l.grams_delta)::bigint as grams, sum(l.units_delta)::integer as units
      from public.inventory_ledger l
     where l.shop_id = p_shop_id
     group by l.product_id
    having coalesce(sum(l.grams_delta), sum(l.units_delta)) <> 0
  ),
  written as (
    insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, note)
    select p_shop_id, b.product_id, -b.grams, -b.units, 'count'::public.movement_type, 'reinicio' from balances b
    returning grams_delta
  )
  select count(*)::integer, coalesce(-sum(w.grams_delta), 0)::bigint into v_products, v_grams from written w;

  insert into public.shop_stock_restarts (shop_id, day)
  values (p_shop_id, (now() at time zone 'Europe/Madrid')::date)
  on conflict (shop_id, day) do update set restarted_at = now();

  return jsonb_build_object('products', v_products, 'grams', v_grams);
end;
$$;

-- 10. Security ----------------------------------------------------------------
alter table public.stock_counts enable row level security;
alter table public.stock_levels enable row level security;
revoke all on public.stock_counts, public.stock_levels from public, anon, authenticated, service_role;
grant select on public.stock_counts, public.stock_levels to service_role;
revoke all on sequence public.stock_counts_seq_seq from public, anon, authenticated, service_role;
revoke all on all functions in schema private from public;

-- What a shelf count wrote says how far the record was off: only the owner may see that. The tills
-- pick a count up with their next stock poll. A restart hides nothing and reaches them as before.
-- The live view adds up what its reader may see: a tablet would get a wrong stock from it, and with its own the
-- difference. Only the server reads it.
revoke select on public.v_shop_live_inventory from authenticated;
drop policy if exists inventory_ledger_select_app_users on public.inventory_ledger;
create policy inventory_ledger_select_app_users on public.inventory_ledger
  for select to authenticated
  using (((select auth.jwt()) ->> 'app_role') = 'owner'
         or (((select auth.jwt()) ->> 'app_role') = 'staff'
             and (movement_type <> 'count' or (reference_id is null and corrects_id is null))));

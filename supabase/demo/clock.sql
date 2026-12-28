-- =============================================================================
-- Public demo only: Postgres' clock and random ids, made settable.
--
-- Run by scripts/build-public-demo.mjs BEFORE the migrations, on the throwaway
-- in-process database that ships inside the demo build. A real shop never sees it.
--
-- Why: a visitor's changes are kept in the visitor's own browser and applied again
-- on whichever server answers (src/lib/public-demo/engine.ts). Applying them twice
-- must give the same rows, so now() and gen_random_uuid() follow three settings
-- while a change is applied. With the settings empty they behave as usual.
-- =============================================================================

set allow_system_table_mods = on;

alter function pg_catalog.now() rename to real_now;
alter function pg_catalog.clock_timestamp() rename to real_clock_timestamp;
alter function pg_catalog.gen_random_uuid() rename to real_gen_random_uuid;

-- The time of the statement, not of the transaction: a visitor's transaction stays open.
create function pg_catalog.now() returns timestamptz language sql stable parallel safe as
$$ select coalesce(nullif(current_setting('demo.now', true), '')::timestamptz, pg_catalog.statement_timestamp()) $$;

create function pg_catalog.clock_timestamp() returns timestamptz language sql volatile parallel safe as
$$ select coalesce(nullif(current_setting('demo.now', true), '')::timestamptz, pg_catalog.real_clock_timestamp()) $$;

-- The n-th id of a change is always the same.
create function pg_catalog.gen_random_uuid() returns uuid language plpgsql volatile as $$
declare
  v_seed text := current_setting('demo.seed', true);
  v_n integer := coalesce(nullif(current_setting('demo.n', true), ''), '0')::integer + 1;
  h text;
begin
  if coalesce(v_seed, '') = '' then
    return pg_catalog.real_gen_random_uuid();
  end if;
  perform pg_catalog.set_config('demo.n', v_n::text, false);
  h := pg_catalog.md5(v_seed || ':' || v_n::text);
  return (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-4' || substr(h, 14, 3) || '-8' || substr(h, 18, 3) || '-' || substr(h, 21, 12))::uuid;
end;
$$;

reset allow_system_table_mods;

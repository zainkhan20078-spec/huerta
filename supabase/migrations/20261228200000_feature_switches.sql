-- =============================================================================
-- Feature switches: the owner's menu "Funciones" (/admin/ajustes). Re-runnable.
--
-- The features (names, defaults, dependencies, which differ per shop) are declared in
-- src/lib/features/registry.ts. The database stores the owner's OVERRIDES of the defaults,
-- who changed what, and this installation's own defaults (baseline rows: whether its tills
-- start on). A key the app does not know is stored and ignored, so a rollback or a removed
-- feature breaks nothing.
--
--   * A new installation starts with every till off; one that already has sales when this
--     runs keeps them on, so no till disappears with an update.
--
--   * Writes only through set_feature_settings(), called by the server after it has
--     checked the owner's session and the rules of the registry. It is a compare-and-set
--     on the revision (the id of the last change), so two people editing at once can
--     neither overwrite each other nor together switch off the last payment method.
--   * The tills receive the switches with their stock poll (till_snapshot): no request
--     is added.
--
-- Independent of every migration after the baseline: it only adds objects, and
-- till_snapshot() wraps inventory_snapshot() instead of redefining it.
-- =============================================================================

create table if not exists public.feature_settings (
  key text not null,
  shop_id smallint references public.shops (id),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  updated_by text not null,
  baseline boolean not null default false,
  constraint feature_settings_key_format check (key ~ '^[a-z][a-z0-9_]{0,63}$')
);
comment on table public.feature_settings is
  'Overrides of the feature registry (src/lib/features/registry.ts). shop_id null = every shop. '
  'baseline = the installation''s default, set by the migration; the others are the owner''s, '
  'written only by set_feature_settings().';

create unique index if not exists feature_settings_key_shop_uidx on public.feature_settings (key, shop_id, baseline) nulls not distinct;
create index if not exists feature_settings_shop_id_idx on public.feature_settings (shop_id);

create table if not exists public.feature_setting_changes (
  id bigint generated always as identity primary key,
  key text not null,
  shop_id smallint references public.shops (id),
  old_enabled boolean,
  new_enabled boolean,
  changed_by text not null,
  changed_from text,
  changed_at timestamptz not null default now()
);
comment on table public.feature_setting_changes is
  'Who switched what and when; no role may change or delete a row. old/new null = the default. '
  'The highest id is the settings revision.';

create index if not exists feature_setting_changes_shop_id_idx on public.feature_setting_changes (shop_id);

-- This installation's default for the tills, decided once: on where it was already selling.
insert into public.feature_settings (key, shop_id, enabled, updated_by, baseline)
select 'till', s.id, exists (select 1 from public.sales), 'migration', true
  from public.shops s
 where not exists (select 1 from public.feature_settings f where f.key = 'till' and f.baseline);

-- {revision, overrides}: one statement, so both come from the same moment.
create or replace function private.feature_settings_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'revision', coalesce((select max(c.id) from public.feature_setting_changes c), 0),
    'overrides', coalesce(
      (select jsonb_agg(
                jsonb_build_object('key', s.key, 'shop_id', s.shop_id, 'enabled', s.enabled)
                  || case when s.baseline then '{"baseline": true}'::jsonb else '{}'::jsonb end
                order by s.baseline, s.key, s.shop_id)
         from public.feature_settings s),
      '[]'::jsonb)
  )
$$;

-- feature_settings_snapshot ----------------------------------------------------
create or replace function public.feature_settings_snapshot(p_history integer default 0)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.feature_settings_state() || jsonb_build_object(
    'changes', coalesce(
      (select jsonb_agg(to_jsonb(c) order by c.id desc)
         from (select * from public.feature_setting_changes
                order by id desc
                limit least(greatest(coalesce(p_history, 0), 0), 200)) c),
      '[]'::jsonb)
  )
$$;

comment on function public.feature_settings_snapshot(integer) is
  'The menu "Funciones": {revision, overrides, changes} with the newest p_history (0..200) changes.';

-- set_feature_settings ---------------------------------------------------------
create or replace function public.set_feature_settings(
  p_changes jsonb,
  p_expected_revision bigint,
  p_changed_by text,
  p_changed_from text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_by text := private.clean_text(p_changed_by, 'p_changed_by', 64, true);
  v_from text := private.clean_text(p_changed_from, 'p_changed_from', 64, false);
  v_revision bigint;
  v_item jsonb;
  v_label text;
  v_key text;
  v_shop smallint;
  v_new boolean;
  v_old boolean;
  v_seen text[] := '{}';
begin
  if p_expected_revision is null then
    perform private.invalid_payload('p_expected_revision es obligatorio');
  end if;
  perform private.jsonb_array_len(p_changes, 'p_changes', 1, 200);

  -- One writer at a time, so the revision check and the writes cannot interleave.
  perform pg_advisory_xact_lock(hashtext('feature_settings'));

  select coalesce(max(c.id), 0) into v_revision from public.feature_setting_changes c;
  if v_revision <> p_expected_revision then
    raise exception 'SETTINGS_CONFLICT'
      using detail = format('Los ajustes cambiaron: revisión %s, se esperaba %s', v_revision, p_expected_revision), errcode = 'P0001';
  end if;

  for v_item, v_label in
    select e.value, format('p_changes[%s]', e.ordinality - 1)
      from jsonb_array_elements(p_changes) with ordinality as e (value, ordinality)
  loop
    perform private.jsonb_require_object(v_item, v_label);
    v_key := private.jsonb_text(v_item -> 'key', v_label || '.key', 64, true);
    if v_key !~ '^[a-z][a-z0-9_]{0,63}$' then
      perform private.invalid_payload(v_label || '.key no es válida');
    end if;
    v_shop := private.jsonb_int(v_item -> 'shop_id', v_label || '.shop_id', 1, 32767, false)::smallint;
    if v_shop is not null then
      perform private.require_shop(v_shop, false);
    end if;
    -- enabled: true or false, or JSON null to go back to the default (absent is refused).
    v_new := null;
    if jsonb_typeof(v_item -> 'enabled') is distinct from 'null' then
      v_new := private.jsonb_bool(v_item -> 'enabled', v_label || '.enabled');
    end if;
    if (v_key || ':' || coalesce(v_shop::text, '')) = any (v_seen) then
      perform private.invalid_payload(v_label || ' está repetido');
    end if;
    v_seen := v_seen || (v_key || ':' || coalesce(v_shop::text, ''));

    select s.enabled into v_old from public.feature_settings s
     where s.key = v_key and s.shop_id is not distinct from v_shop and not s.baseline;
    if v_old is not distinct from v_new then
      continue;
    end if;
    if v_new is null then
      delete from public.feature_settings s where s.key = v_key and s.shop_id is not distinct from v_shop and not s.baseline;
    else
      insert into public.feature_settings (key, shop_id, enabled, updated_by)
      values (v_key, v_shop, v_new, v_by)
      on conflict (key, shop_id, baseline) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();
    end if;
    insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_by, changed_from)
    values (v_key, v_shop, v_old, v_new, v_by, v_from);
  end loop;

  return private.feature_settings_state();
end;
$$;

comment on function public.set_feature_settings(jsonb, bigint, text, text) is
  'The only write of the feature switches. p_changes = [{key, shop_id|null, enabled|null}] (null = default), applied '
  'only when the revision is still p_expected_revision. Records who and when. Errors: INVALID_PAYLOAD, SHOP_NOT_FOUND, SETTINGS_CONFLICT.';

-- till_snapshot ----------------------------------------------------------------
create or replace function public.till_snapshot()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_features jsonb;
begin
  begin
    v_features := private.feature_settings_state();
  exception when others then
    v_features := null; -- unreadable switches never stop the stock: the till keeps its last ones
  end;
  return public.inventory_snapshot() || jsonb_build_object('features', v_features);
end;
$$;

comment on function public.till_snapshot() is
  'inventory_snapshot() plus "features": {revision, overrides} (null when unreadable), in the tills'' one poll.';

-- -----------------------------------------------------------------------------
-- Security: RLS on, no policies (the browser never reads these), writes only via RPC.
-- -----------------------------------------------------------------------------
alter table public.feature_settings enable row level security;
alter table public.feature_setting_changes enable row level security;

revoke all on public.feature_settings, public.feature_setting_changes from anon, authenticated;
revoke all on sequence public.feature_setting_changes_id_seq from anon, authenticated;
-- Not even the server writes the tables directly, and the history cannot be rewritten.
revoke insert, update, delete, truncate on public.feature_settings, public.feature_setting_changes
  from public, anon, authenticated, service_role;
grant select on public.feature_settings, public.feature_setting_changes to service_role;

revoke all on function private.feature_settings_state() from public;
revoke all on function public.feature_settings_snapshot(integer) from public, anon, authenticated;
revoke all on function public.set_feature_settings(jsonb, bigint, text, text) from public, anon, authenticated;
revoke all on function public.till_snapshot() from public, anon, authenticated;
grant execute on function public.feature_settings_snapshot(integer) to service_role;
grant execute on function public.set_feature_settings(jsonb, bigint, text, text) to service_role;
grant execute on function public.till_snapshot() to service_role;

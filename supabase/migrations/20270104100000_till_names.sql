-- =============================================================================
-- A tablet's name is the server's (DECISIONS 98). Re-runnable.
--   claim_till_name()  which name a browser has whose signed cookie does not say one yet
-- Until now a tablet named itself in every request. From here on the name is in the signed cookie it got with the PIN, and a name in
-- a request is ignored. A browser that was paired before keeps the name it had: it says it once more, and only a name that this
-- installation knows, and nobody has yet, becomes its own for good.
-- =============================================================================
create table if not exists public.till_names (
  did text primary key,
  name text not null unique,
  created_at timestamptz not null default now()
);
comment on table public.till_names is 'The name a browser had before names were the server''s, by the id in its signed cookie (did). One each, never changed.';
alter table public.till_names enable row level security;
revoke all on public.till_names from public, anon, authenticated, service_role;

create or replace function public.claim_till_name(p_did text, p_name text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  select n.name into v_name from public.till_names n where n.did = p_did;
  if v_name is null and exists (select 1 from public.till_devices d where d.device_id = p_name) then
    -- Two requests of the same tablet at once, or two that say the same name: one gets it.
    insert into public.till_names (did, name) values (p_did, p_name) on conflict do nothing;
    select n.name into v_name from public.till_names n where n.did = p_did;
  end if;
  return coalesce(v_name, 'pos-' || p_did);
end;
$$;
comment on function public.claim_till_name(text, text) is
  'The name of a browser paired before names came from the server: the one it had, if this installation knows it and no other browser has it, else pos- and its id. The same answer every time once it has one.';
revoke all on function public.claim_till_name(text, text) from public, anon, authenticated;
grant execute on function public.claim_till_name(text, text) to service_role;

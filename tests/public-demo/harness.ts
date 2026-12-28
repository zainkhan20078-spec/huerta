/**
 * The real app code against PGlite with the real migrations and supabase/demo/setup.sql,
 * through supabase-js and the repo's own PostgREST emulation. No network.
 */
import type { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import type { DemoDb } from "@/lib/demo/db";
import { handleRest } from "@/lib/demo/postgrest";
import { createTestDb, one, readSql, value } from "../sql/helpers";

export const SETUP = "supabase/demo/setup.sql";

/** The file as shipped, and as the owner runs it after editing the confirmation line. */
export const SHIPPED_SETUP = readSql(SETUP);
export const CONFIRMED_SETUP = SHIPPED_SETUP.replace("'huerta.demo_confirmation', 'NO'", "'huerta.demo_confirmation', 'THIS IS THE DEMO PROJECT'");

/** pg_cron is not in PGlite: a stand-in that records what would be scheduled. */
export const FAKE_CRON = `
  create schema cron;
  create table cron.job (jobname text primary key, schedule text, command text);
  create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as
    'insert into cron.job values (p_name, p_schedule, p_command)
       on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command;
     select 1::bigint';
`;

/** setup.sql run on a project that has the migrations and nothing else. */
export async function markedProject(): Promise<PGlite> {
  const pg = await createTestDb();
  await pg.exec("set time zone 'UTC'");
  await pg.exec(FAKE_CRON);
  await pg.exec(CONFIRMED_SETUP);
  return pg;
}

/** A demo that has loaded its week, as after the first visit and the first night. */
export async function loadedDemo(): Promise<PGlite> {
  const pg = await markedProject();
  await pg.exec("select public.public_demo_tick(10)");
  await pg.exec("select public.public_demo_reset()");
  return pg;
}

function demoDbOf(pg: PGlite): DemoDb {
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  return {
    dataDir: "test",
    query: <T>(sql: string, params: readonly unknown[] = []) => exclusive(async () => (await pg.query<T>(sql, [...params])).rows),
    transaction: (fn) => exclusive(() => pg.transaction(fn)),
    close: () => pg.close(),
  };
}

/** A supabase-js client on `pg`. `latencyMs`: the round trip of a hosted database, so requests overlap. */
export function clientFor(pg: PGlite, latencyMs = 0) {
  const db = demoDbOf(pg);
  return createClient("http://demo.invalid", "service-role-test", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        if (latencyMs > 0) await new Promise((r) => setTimeout(r, latencyMs));
        const url = new URL(req.url);
        const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
        if (segments[0] !== "rest") return new Response("no storage in this harness", { status: 404 });
        return handleRest(db, { method: req.method, segments: segments.slice(2), url, headers: req.headers, readBody: () => req.text(), role: "service_role" });
      },
    },
  });
}

export async function count(pg: PGlite, table: string, where = "true"): Promise<number> {
  return (await one<{ n: number }>(pg, `select count(*)::int as n from public.${table} where ${where}`)).n;
}

export const scalar = <T>(pg: PGlite, expression: string) => value<T>(pg, expression);

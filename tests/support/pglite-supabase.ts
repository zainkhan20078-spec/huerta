import { createClient } from "@supabase/supabase-js";
import type { DemoDb } from "@/lib/demo/db";
import { handleRest } from "@/lib/demo/postgrest";
import type { Database } from "@/lib/supabase/database.types";
import type { ServiceClient } from "@/lib/supabase/server";
import type { Db } from "../sql/helpers";

/**
 * A real supabase-js client whose requests are answered from a PGlite test database by the
 * demo backend's PostgREST emulation, so the app's loaders run unchanged. Given an open
 * transaction, everything is answered inside it: a test can change the data, read and roll back.
 *
 * `maxRows` adds what the emulation does not do and PostgREST does (db-max-rows, 1000 on
 * Supabase, supabase/config.toml): an answer that is a list of rows is cut to that many,
 * silently, while an exact count still reports them all.
 *
 * `lose`: whether the answer to a request gets lost on its way back. What it asked for has been done.
 */
export function supabaseOver(db: Db, options: { maxRows?: number; lose?: (path: string) => boolean } = {}): ServiceClient {
  const demo: DemoDb = {
    dataDir: "",
    query: async <T>(sql: string, params: readonly unknown[] = []) => (await db.query<T>(sql, [...params])).rows,
    transaction: (fn) => ("transaction" in db ? db.transaction(fn) : fn(db)),
    close: async () => undefined,
  };

  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const segments = url.pathname.split("/rest/v1/")[1]?.split("/") ?? [];
    const response = await handleRest(demo, {
      method: request.method,
      segments,
      url,
      headers: request.headers,
      readBody: () => request.text(),
      role: "service_role",
    });
    if (options.lose?.(segments.join("/"))) throw new TypeError("fetch failed");
    // A function that answers with one value is never cut, however long the list in it.
    if (options.maxRows === undefined || (segments[0] === "rpc" && !(await returnsRows(db, segments[1])))) return response;
    return capRows(response, url, options.maxRows);
  };

  return createClient<Database>("http://pglite.test", "test-service-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: answer },
  });
}

async function returnsRows(db: Db, fn: string): Promise<boolean> {
  const { rows } = await db.query<{ set: boolean }>("select bool_or(p.proretset) as set from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1", [fn]);
  return rows[0].set;
}

async function capRows(response: Response, url: URL, maxRows: number): Promise<Response> {
  if (!response.ok) return response;
  const body: unknown = await response.clone().json().catch(() => null);
  if (!Array.isArray(body) || body.length <= maxRows) return response;
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const total = response.headers.get("content-range")?.split("/")[1] ?? "*";
  const headers = new Headers(response.headers);
  headers.set("content-range", `${offset}-${offset + maxRows - 1}/${total}`);
  return new Response(JSON.stringify(body.slice(0, maxRows)), { status: response.status, headers });
}

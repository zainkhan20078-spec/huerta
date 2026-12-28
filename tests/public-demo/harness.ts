/**
 * The public demo's shop as a hosted server runs it: the build's own data folder, the
 * real migrations and supabase-js. Each DemoShop here is a separate "server instance".
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DemoShop } from "@/lib/public-demo/engine";
import { buildShop } from "../../scripts/build-public-demo.mjs";

export const SECRET = "test-secret";
/** Saturday 23 January 2027, 12:30 in Zaragoza. */
export const NOON = Date.parse("2027-01-23T11:30:00Z");

let folder: Promise<Uint8Array<ArrayBuffer>> | undefined;
const opened: DemoShop[] = [];
export const closeAll = (): Promise<unknown> => Promise.all(opened.map((shop) => shop.close()));

/** A new server instance at `at` (built once per test file, as a deployment is). */
export async function open(at: number | (() => number) = NOON, history?: number): Promise<DemoShop> {
  folder ??= buildShop().then((built) => new Uint8Array(built.folder));
  const shop = await DemoShop.open(await folder, SECRET, typeof at === "number" ? () => at : at, history);
  opened.push(shop);
  return shop;
}

/** One browser at the internet address `from`: keeps its cookie, and may be answered by any instance. */
export class Browser {
  cookie = "";
  constructor(private readonly from = "") {}
  client(shop: DemoShop): SupabaseClient {
    return createClient("http://demo.invalid", "demo", {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { retry: false },
      global: {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          const url = new URL(request.url);
          const segments = url.pathname.split("/").filter(Boolean).slice(2).map(decodeURIComponent);
          const answer = await shop.request({ method: request.method, segments, url, headers: request.headers, readBody: () => request.text(), role: "service_role" }, this.cookie, this.from);
          if (answer.cookie !== null) this.cookie = answer.cookie;
          return answer.response;
        },
      },
    });
  }
}

export async function read<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T;
}

export const sql = async <T>(shop: DemoShop, text: string): Promise<T[]> => (await (shop as unknown as { pg: { query: (q: string) => Promise<{ rows: T[] }> } }).pg.query(text)).rows;

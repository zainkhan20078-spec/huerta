import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceEnv } from "../env";
import type { Database } from "./database.types";

export type ServiceClient = SupabaseClient<Database>;

/** PostgREST queries and RPCs abort after this (supabase-js db.timeout). */
const DB_TIMEOUT_MS = 8_000;
/** Any request of the client (Storage uploads included) aborts after this. */
const REQUEST_TIMEOUT_MS = 15_000;

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** `baseFetch` bounded by `timeoutMs`; the caller's own signal still aborts it earlier. */
export function fetchWithTimeout(timeoutMs: number, baseFetch: Fetch = fetch): Fetch {
  return (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return baseFetch(input, { ...init, signal });
  };
}

let cached: ServiceClient | null = null;

/**
 * Service-role Supabase client (bypasses RLS). SERVER ONLY.
 * All writes in this app go through server code with this client after the
 * caller's session has been authorized (ARCHITECTURE.md §5).
 */
export function getServiceClient(): ServiceClient {
  cached ??= process.env.PUBLIC_DEMO === "1" ? demoModule().createDemoClient() : createShopClient();
  return cached;
}

/**
 * PUBLIC_DEMO is decided when the app is built (src/lib/public-demo/config.ts): a shop's build has
 * no demo in it, and the demo's build has no client for a real database. "require", because the
 * build of a shop then leaves the module out.
 */
function demoModule(): typeof import("../public-demo/client") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  if (process.env.PUBLIC_DEMO === "1") return require("../public-demo/client");
  throw new Error("not the public demo");
}

function createShopClient(): ServiceClient {
  const { url, serviceRoleKey } = getSupabaseServiceEnv();
  return createClient<Database>(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { timeout: DB_TIMEOUT_MS },
    global: { headers: { "x-application-name": "fruterias-server" }, fetch: fetchWithTimeout(REQUEST_TIMEOUT_MS) },
  });
}

/** Storage bucket names (created by the init migration). */
export const STORAGE_BUCKETS = {
  /** Public: cropped 4:3 POS button images. */
  productImages: "product-images",
  /** Private: original invoice / albarán scans. */
  invoiceScans: "invoice-scans",
  /** Private: raw unloading (descarga) crate photos. */
  unloadingPhotos: "unloading-photos",
} as const;

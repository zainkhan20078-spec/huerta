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
  if (cached) return cached;
  const { url, serviceRoleKey } = getSupabaseServiceEnv();
  cached = createClient<Database>(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { timeout: DB_TIMEOUT_MS },
    global: { headers: { "x-application-name": "fruterias-server" }, fetch: fetchWithTimeout(REQUEST_TIMEOUT_MS) },
  });
  return cached;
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

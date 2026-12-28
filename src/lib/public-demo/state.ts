import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { log } from "../log";
import { DbError } from "../supabase/read";
import { getServiceClient } from "../supabase/server";
import { isPublicDemoRequested } from "./config";

/**
 * The two-key switch: PUBLIC_DEMO=1 AND the marker function that only
 * supabase/demo/setup.sql (run by hand) creates. With the flag off nothing here touches the
 * database. The demo functions are not in database.types.ts (they are not migrations).
 */

/** How long an answer of the database is trusted. A missing marker is asked about again sooner. */
const YES_TTL_MS = 60_000;
const NO_TTL_MS = 10_000;

let cached: { value: boolean; until: number } | null = null;

export function resetPublicDemoCache(): void {
  cached = null;
}

interface RpcError {
  code?: string;
  message: string;
}

/** The service client without the generated types. */
export function demoDb(): SupabaseClient {
  return getServiceClient() as unknown as SupabaseClient;
}

/** PostgREST (PGRST202) or Postgres (42883): the function does not exist. */
function isMissingFunction(error: RpcError): boolean {
  return error.code === "PGRST202" || error.code === "42883";
}

/**
 * True only with both keys. Throws DbError when the flag is set and the database cannot say:
 * a write must then fail rather than be treated as either a demo or a real shop.
 */
export async function isPublicDemo(): Promise<boolean> {
  if (!isPublicDemoRequested()) return false;
  const now = Date.now();
  if (cached && cached.until > now) return cached.value;
  const { data, error } = await demoDb().rpc("public_demo_marker");
  if (error && !isMissingFunction(error)) throw new DbError("rpc:public_demo_marker", error);
  const value = !error && data === true;
  cached = { value, until: now + (value ? YES_TTL_MS : NO_TTL_MS) };
  return value;
}

/** For what is only shown (banner, PINs, simulated scale): an unreadable marker shows nothing. */
export async function isPublicDemoForDisplay(): Promise<boolean> {
  try {
    return await isPublicDemo();
  } catch (err) {
    log.warn("public_demo.marker_unavailable", {}, err);
    return false;
  }
}

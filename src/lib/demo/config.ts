import path from "node:path";
import { safeEqual } from "../auth/bearer";

/**
 * Local demo backend switches (docs/DEMO.md).
 *
 * The demo backend emulates the Supabase REST + Storage APIs in-process (PGlite) so the
 * unmodified app can run with no Supabase project. It is OFF unless DEMO_MODE=1, and it
 * can never be enabled in a production build/runtime (NODE_ENV=production).
 *
 * Never read process.env at module top level (ARCHITECTURE.md §1): every value is read lazily.
 */

/** Fixed, non-secret demo keys. Use them as NEXT_PUBLIC_SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY. */
export const DEMO_ANON_KEY = "demo-anon-key";
export const DEMO_SERVICE_ROLE_KEY = "demo-service-role-key";

/** Path prefix of the catch-all route handler (src/app/api/demo-supabase/[...path]/route.ts). */
export const DEMO_ROUTE_PREFIX = "/api/demo-supabase/";

export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === "1" && process.env.NODE_ENV !== "production";
}

/**
 * Demo mode without GEMINI_API_KEY: the factura scan and the crate photo answer with the
 * canned results of ./ai-responder.ts instead of calling Gemini. Never true in production.
 */
export function isDemoAi(): boolean {
  return isDemoMode() && !process.env.GEMINI_API_KEY?.trim();
}

/** Directory holding the PGlite data dir and the storage objects (default `<cwd>/.demo`). */
export function demoDataDir(): string {
  const override = process.env.DEMO_DATA_DIR?.trim();
  return override ? path.resolve(override) : path.join(process.cwd(), ".demo");
}

/** Directory containing supabase/migrations and supabase/seed.sql (the project root). */
export function demoProjectRoot(): string {
  return process.cwd();
}

export type DemoRole = "anon" | "service_role";

function keyRole(value: string): DemoRole | null {
  if (safeEqual(value, DEMO_SERVICE_ROLE_KEY)) return "service_role";
  if (safeEqual(value, DEMO_ANON_KEY)) return "anon";
  return null;
}

/**
 * Resolves the caller's role from the `apikey` header (or, when absent, the
 * `Authorization: Bearer` token). Returns null when no valid demo key was sent.
 *
 * Like Supabase, the bearer token decides the role when it is a valid key; a bearer that is
 * not a demo key (e.g. a realtime JWT) is ignored as long as `apikey` is valid.
 */
export function demoRoleFromHeaders(headers: Headers): DemoRole | null {
  const apikey = headers.get("apikey")?.trim() ?? "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(headers.get("authorization")?.trim() ?? "");
  const bearer = bearerMatch ? bearerMatch[1].trim() : "";

  const apikeyRole = apikey ? keyRole(apikey) : null;
  const bearerRole = bearer ? keyRole(bearer) : null;

  if (apikey && !apikeyRole) return null;
  return bearerRole ?? apikeyRole;
}

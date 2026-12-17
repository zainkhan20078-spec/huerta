import { log } from "../log";
import { DEMO_ROUTE_PREFIX, demoRoleFromHeaders, isDemoMode } from "./config";
import { getDemoDb } from "./db";
import { PgrstError } from "./pgrst/errors";
import { handleRest } from "./postgrest";
import { handleStorage } from "./storage";

/**
 * Entry point of the demo Supabase backend (src/app/api/demo-supabase/[...path]/route.ts).
 *
 *   <base>/rest/v1/**      → PostgREST emulation (apikey required)
 *   <base>/storage/v1/**   → Storage emulation (public + signed reads need no key)
 *   <base>/realtime/v1/**  → 501 (websockets cannot be served by route handlers; the app polls)
 *   <base>/auth/v1/**, <base>/functions/v1/** → 404
 *
 * Everything answers 404 unless isDemoMode() (DEMO_MODE=1 and NODE_ENV !== "production").
 */

const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const ALLOWED_METHODS = "GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS";
const ALLOWED_HEADERS = [
  "apikey",
  "authorization",
  "content-type",
  "prefer",
  "range",
  "range-unit",
  "accept",
  "accept-profile",
  "content-profile",
  "x-client-info",
  "x-upsert",
  "x-retry-count",
  "x-supabase-api-version",
  "x-application-name",
  "x-metadata",
  "cache-control",
  "content-encoding",
].join(", ");
const EXPOSED_HEADERS = "Content-Range, Content-Location, Content-Profile, Preference-Applied, Range-Unit, ETag, Content-Disposition";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin || !LOCAL_ORIGIN.test(origin)) return {};
  return { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Expose-Headers": EXPOSED_HEADERS };
}

function finalize(response: Response, extra: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  headers.set("X-Demo-Backend", "pglite");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * Path segments after `/api/demo-supabase/`, percent-decoded one by one. Returns null for a
 * segment that is not valid UTF-8 or that decodes to a separator / NUL (`%2F`, `%5C`, `%00`).
 */
export function segmentsFromRequest(request: Request, routeParams: readonly string[] | undefined): string[] | null {
  const pathname = new URL(request.url).pathname;
  const at = pathname.indexOf(DEMO_ROUTE_PREFIX);
  let decoded: string[];
  if (at >= 0) {
    decoded = [];
    for (const raw of pathname.slice(at + DEMO_ROUTE_PREFIX.length).split("/")) {
      try {
        decoded.push(decodeURIComponent(raw));
      } catch {
        return null;
      }
    }
  } else {
    decoded = [...(routeParams ?? [])];
  }
  if (decoded.some((s) => s.includes("/") || s.includes("\\") || s.includes("\u0000"))) return null;
  while (decoded.length > 0 && decoded[decoded.length - 1] === "") decoded.pop();
  return decoded;
}

async function readLimitedText(request: Request): Promise<string> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) throw new PgrstError(413, "PGRST413", "Payload too large");
  const text = await request.text();
  if (text.length > MAX_JSON_BODY_BYTES) throw new PgrstError(413, "PGRST413", "Payload too large");
  return text;
}

function invalidApiKey(): Response {
  return json(401, { message: "Invalid API key", hint: "Double check your Supabase `anon` or `service_role` API key." });
}

async function route(request: Request, segments: readonly string[]): Promise<Response> {
  const [service, version, ...rest] = segments;
  const method = request.method.toUpperCase();
  const url = new URL(request.url);

  if (service === "rest" && version === "v1") {
    const role = demoRoleFromHeaders(request.headers);
    if (!role) return invalidApiKey();
    return handleRest(await getDemoDb(), { method, segments: rest, url, headers: request.headers, readBody: () => readLimitedText(request), role });
  }
  if (service === "storage" && version === "v1") {
    const role = demoRoleFromHeaders(request.headers);
    const sentCredentials = request.headers.has("apikey") || request.headers.has("authorization");
    const publicRead = (method === "GET" || method === "HEAD") && rest[0] === "object" && (rest[1] === "public" || rest[1] === "sign");
    if (!role && (sentCredentials || !publicRead)) {
      return json(401, { statusCode: "401", error: "Unauthorized", message: "Invalid API key" });
    }
    return handleStorage(await getDemoDb(), { method, segments: rest, url, headers: request.headers, request, role });
  }
  if (service === "realtime") {
    return json(501, { message: "Realtime is not available in demo mode; the app falls back to polling." });
  }
  if (service === "auth" || service === "functions") {
    return json(404, { message: `${service} is not available in demo mode` });
  }
  return json(404, { message: "Not found" });
}

export async function handleDemoSupabaseRequest(request: Request, routeParams?: readonly string[]): Promise<Response> {
  if (!isDemoMode()) return new Response("Not Found", { status: 404 });

  const cors = corsHeaders(request.headers.get("origin"));
  if (request.method.toUpperCase() === "OPTIONS") {
    const preflight =
      Object.keys(cors).length > 0
        ? { ...cors, "Access-Control-Allow-Methods": ALLOWED_METHODS, "Access-Control-Allow-Headers": ALLOWED_HEADERS, "Access-Control-Max-Age": "600" }
        : {};
    return finalize(new Response(null, { status: 204 }), preflight);
  }

  const segments = segmentsFromRequest(request, routeParams);
  if (!segments) return finalize(json(400, { message: "Invalid path" }), cors);

  let response: Response;
  try {
    response = await route(request, segments);
  } catch (err) {
    // Only the database bootstrap can throw here (route handlers answer their own errors).
    const message = err instanceof Error ? err.message : "unknown error";
    log.error("demo.backend_unavailable", {}, err);
    response = json(503, {
      code: "DEMO_DB_UNAVAILABLE",
      message,
      details: null,
      hint: "Fix supabase/migrations or supabase/seed.sql, then restart the dev server (npm run demo:reset rebuilds .demo/).",
    });
  }
  return finalize(response, cors);
}

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as route from "@/app/api/demo-supabase/[...path]/route";
import { DEMO_ANON_KEY, DEMO_SERVICE_ROLE_KEY } from "@/lib/demo/config";
import { closeDemoDb, openDemoDb, type DemoDb, type SqlScript } from "@/lib/demo/db";

/**
 * Drives the demo route handler in-process: supabase-js gets a `fetch` that turns the URL
 * into a Request and calls the exported GET/POST/… handlers directly (no network).
 */

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const BASE_URL = "http://localhost:3100/api/demo-supabase";
const PREFIX = "/api/demo-supabase/";

type Handler = (request: Request, context: { params: Promise<{ path: string[] }> }) => Promise<Response>;

const HANDLERS: Record<string, Handler> = {
  GET: route.GET,
  HEAD: route.HEAD,
  POST: route.POST,
  PUT: route.PUT,
  PATCH: route.PATCH,
  DELETE: route.DELETE,
  OPTIONS: route.OPTIONS,
};

export async function demoFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const handler = HANDLERS[request.method.toUpperCase()];
  if (!handler) return new Response(null, { status: 405 });
  const { pathname } = new URL(request.url);
  const segments = pathname.startsWith(PREFIX) ? pathname.slice(PREFIX.length).split("/") : [];
  return handler(request, { params: Promise.resolve({ path: segments }) });
}

export function demoClient(key: string = DEMO_SERVICE_ROLE_KEY): SupabaseClient {
  return createClient(BASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: demoFetch },
  });
}

export function anonClient(): SupabaseClient {
  return demoClient(DEMO_ANON_KEY);
}

export interface DemoEnv {
  dataDir: string;
  db: DemoDb;
  cleanup: () => Promise<void>;
}

/**
 * Temp data dir + DEMO_MODE=1, and opens the database first so the route handler reuses it.
 * `scripts` replaces migrations+seed (fixture schema); omit it to apply the real files.
 */
export async function setupDemoEnv(scripts?: () => SqlScript[]): Promise<DemoEnv> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "fruterias-demo-test-"));
  process.env.DEMO_MODE = "1";
  process.env.DEMO_DATA_DIR = dataDir;
  const db = await openDemoDb({ dataDir, projectRoot: ROOT, scripts });
  return {
    dataDir,
    db,
    cleanup: async () => {
      await closeDemoDb(dataDir);
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Raw request against the demo backend (`path` relative to the base URL). */
export function rawRequest(pathAndQuery: string, init: RequestInit = {}, key: string | null = DEMO_SERVICE_ROLE_KEY): Promise<Response> {
  const headers = new Headers(init.headers);
  if (key !== null && !headers.has("apikey")) headers.set("apikey", key);
  return demoFetch(`${BASE_URL}/${pathAndQuery}`, { ...init, headers });
}

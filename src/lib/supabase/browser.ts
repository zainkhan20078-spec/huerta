import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isSessionError, requestJson, type FetchLike } from "../client/request";
import { getPublicSupabaseEnv } from "../env";
import { log } from "../log";
import type { Database } from "./database.types";

/**
 * Browser Supabase client — READ + REALTIME ONLY. The browser never writes to the
 * database directly; mutations go through our route handlers / server actions.
 *
 * Auth: the browser fetches a short-lived Supabase-compatible JWT from
 * GET /api/auth/realtime-token (minted from the PIN session, claim app_role =
 * 'owner' | 'staff'). RLS allows SELECT on the realtime tables only for those claims.
 * While realtimeAvailable() is false the tills poll GET /api/pos/inventory instead.
 */

export const REALTIME_TOKEN_ENDPOINT = "/api/auth/realtime-token";
const TOKEN_TIMEOUT_MS = 10_000;
/** A cached token is renewed this long before it expires. */
const RENEW_BEFORE_S = 60;

const TokenResponseSchema = z.object({ token: z.string().min(1), expires_at: z.number() });

/** Why realtime cannot deliver right now; null while it can. */
type RealtimeBlock = "not-configured" | "session-expired" | null;

/**
 * The `accessToken` callback of the realtime client. Every failure is visible:
 * - 501 (no SUPABASE_JWT_SECRET on the server): realtime is off for good, the tills poll;
 * - 401/403: the PIN session expired. Realtime is off until a token is issued again, so the
 *   till polls, and the poll answers 401 too, which shows "Sesión caducada" with the PIN link;
 * - anything else (offline, timeout, 5xx): transient.
 * Except for 501 it throws, so realtime-js keeps its current token and asks again on the next
 * heartbeat, instead of silently switching to the anon key (which RLS answers with nothing).
 */
export class RealtimeTokenSource {
  private cached: { token: string; expiresAt: number } | null = null;
  private blocked: RealtimeBlock = null;
  private inflight: Promise<string | null> | null = null;

  constructor(private readonly deps: { fetchImpl?: FetchLike; nowSeconds?: () => number } = {}) {}

  /** False while the server has no realtime auth or the session has expired. */
  readonly available = (): boolean => this.blocked === null;

  readonly get = (): Promise<string | null> => {
    if (this.blocked === "not-configured") return Promise.resolve(null);
    const now = this.deps.nowSeconds?.() ?? Math.floor(Date.now() / 1000);
    if (this.cached && this.cached.expiresAt - RENEW_BEFORE_S > now) return Promise.resolve(this.cached.token);
    this.inflight ??= this.fetchToken().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  };

  private async fetchToken(): Promise<string | null> {
    const result = await requestJson(REALTIME_TOKEN_ENDPOINT, {
      method: "GET",
      schema: TokenResponseSchema,
      timeoutMs: TOKEN_TIMEOUT_MS,
      fetchImpl: this.deps.fetchImpl,
    });
    if (result.ok) {
      this.blocked = null;
      this.cached = { token: result.data.token, expiresAt: result.data.expires_at };
      return result.data.token;
    }
    if (result.status === 501) {
      this.blocked = "not-configured";
      return null;
    }
    this.cached = null;
    if (isSessionError(result)) this.blocked = "session-expired";
    log.warn("realtime.token_failed", { code: result.code, status: result.status });
    throw new Error(`realtime token unavailable (${result.code})`);
  }
}

const tokens = new RealtimeTokenSource();
let client: SupabaseClient<Database> | null = null;

export function getBrowserClient(): SupabaseClient<Database> {
  if (client) return client;
  const { url, anonKey } = getPublicSupabaseEnv();
  client = createClient<Database>(url, anonKey, {
    accessToken: tokens.get,
    realtime: { params: { eventsPerSecond: 20 } },
  });
  return client;
}

/** False once the server reported that realtime auth is not configured (501), or while the session is expired. */
export function realtimeAvailable(): boolean {
  return tokens.available();
}

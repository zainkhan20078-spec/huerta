import "server-only";
import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { callRpc } from "../supabase/rpc-errors";
import type { ServiceClient } from "../supabase/server";
import type { TrustedDevice } from "./device-token";
import { LOGIN_MESSAGES, loginLocked, loginUnavailable } from "./login-decision";

/**
 * DB-backed PIN lockout (ARCHITECTURE.md §5): 5 failures / 15 min per client, 50 / hour
 * globally. begin_pin_attempt records the attempt as a failure under a DB lock BEFORE the
 * PIN is compared, so parallel bursts cannot exceed the caps; a correct PIN flips it with
 * mark_pin_attempt_succeeded. Any limiter error fails closed (503 UNAVAILABLE, no session).
 */

/** jsonb of begin_pin_attempt: a provisional attempt id, or the lock that applies. */
const BeginPinAttemptSchema = z.union([
  z.object({ attempt_id: z.number().int().positive(), locked: z.null() }),
  z.object({ attempt_id: z.null(), locked: z.enum(["client", "global"]) }),
]);
type BeginPinAttempt = z.infer<typeof BeginPinAttemptSchema>;

/** Keyed hash, so no raw IP or device id is stored in the database. */
function hashedKey(secret: string, material: string): string {
  return createHmac("sha256", secret).update(material).digest("hex").slice(0, 32);
}

/**
 * Rate-limit key: the trusted device's own key, else this client's IP. `network` (public demo)
 * widens the IP to what one visitor holds.
 */
export async function clientKey(secret: string, device: TrustedDevice | null, network: (ip: string) => string = (ip) => ip): Promise<string> {
  if (device) return hashedKey(secret, `device:${device.deviceId}`);
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || "unknown";
  return hashedKey(secret, `pin:${network(ip)}`);
}

async function beginAttempt(db: ServiceClient, key: string, trusted: boolean): Promise<BeginPinAttempt> {
  try {
    return await callRpc(db, "begin_pin_attempt", { p_client_key: key, p_trusted: trusted }, BeginPinAttemptSchema);
  } catch (err) {
    throw loginUnavailable(err);
  }
}

export interface ReservedAttempt {
  attemptId: number;
  /** A paired till during a global lockout: only STAFF_PIN may succeed (see decideLogin). */
  staffPinOnly: boolean;
}

/**
 * Reserves the attempt before the PIN is looked at. Trusted devices skip the global cap:
 * fully when they last held an owner session; a staff till only when the global lock is
 * active, and then only for STAFF_PIN. `skipGlobalCap` (public demo only) leaves just the
 * per-client cap. Throws 429 LOCKED or 503 UNAVAILABLE.
 */
export async function reserveAttempt(
  db: ServiceClient,
  key: string,
  device: TrustedDevice | null,
  skipGlobalCap = false,
): Promise<ReservedAttempt> {
  let attempt = await beginAttempt(db, key, skipGlobalCap || device?.scope === "owner");
  let staffPinOnly = false;
  if (attempt.locked === "global" && device?.scope === "staff") {
    // Otherwise anyone who knows the shop PIN could mint devices to guess OWNER_PIN.
    attempt = await beginAttempt(db, key, true);
    staffPinOnly = true;
  }
  if (attempt.locked !== null) throw loginLocked(attempt.locked === "client" ? LOGIN_MESSAGES.lockedClient : LOGIN_MESSAGES.lockedGlobal);
  return { attemptId: attempt.attempt_id, staffPinOnly };
}

/** A correct PIN: the attempt must be recorded as a success before any cookie is issued. */
export async function markSucceeded(db: ServiceClient, attemptId: number): Promise<void> {
  try {
    await callRpc(db, "mark_pin_attempt_succeeded", { p_attempt_id: attemptId }, z.unknown());
  } catch (err) {
    throw loginUnavailable(err);
  }
}

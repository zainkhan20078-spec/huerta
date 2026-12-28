import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { ShopIdSchema, type ShopId } from "../contracts";
import { tokenAudience } from "../public-demo/config";

/**
 * Session token primitives. Pure (no next/headers), so it is safe to import from
 * src/proxy.ts, route handlers, server components and server actions.
 *
 * Session model (ARCHITECTURE.md §5):
 *  - owner: unlocked with OWNER_PIN (outside a till); full access to /admin/*, /pos/* (any shop) and APIs.
 *  - staff: unlocked with STAFF_PIN for ONE shop, or with OWNER_PIN typed on that shop's till;
 *    access to /pos/<thatShop> and POS APIs only.
 */

export const SESSION_COOKIE = "frt_session";
export const SESSION_ISSUER = "fruterias";
export const SESSION_AUDIENCE = "fruterias-app";

export const OWNER_SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 h
export const STAFF_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days: shop tablets stay paired

/** `demo`: granted by a published demo PIN, so valid only while the database is a demo (session.ts). */
export type Session =
  | { role: "owner"; sid: string; exp: number; demo?: true }
  | { role: "staff"; shopId: ShopId; sid: string; exp: number; demo?: true };

/** What a new session grants (sid and exp are added when it is signed). */
export type SessionClaims = ({ role: "owner" } | { role: "staff"; shopId: ShopId }) & { demo?: true };

const ClaimsSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("owner"), sid: z.uuid(), exp: z.number(), demo: z.literal(true).optional() }),
  z.object({ role: z.literal("staff"), shopId: ShopIdSchema, sid: z.uuid(), exp: z.number(), demo: z.literal(true).optional() }),
]);

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(claims: SessionClaims, secret: string): Promise<{ token: string; maxAge: number }> {
  const maxAge = claims.role === "owner" ? OWNER_SESSION_TTL_SECONDS : STAFF_SESSION_TTL_SECONDS;
  const token = await new SignJWT({ ...claims, sid: crypto.randomUUID() })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(SESSION_ISSUER)
    .setAudience(tokenAudience(SESSION_AUDIENCE))
    .setIssuedAt()
    .setExpirationTime(`${maxAge}s`)
    .sign(key(secret));
  return { token, maxAge };
}

/** Returns the session or null for missing / expired / tampered tokens. Never throws. */
export async function verifySessionToken(token: string | undefined | null, secret: string): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: SESSION_ISSUER,
      audience: tokenAudience(SESSION_AUDIENCE),
      algorithms: ["HS256"],
    });
    const parsed = ClaimsSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function canAccessShop(session: Session | null, shopId: ShopId): boolean {
  if (!session) return false;
  return session.role === "owner" || session.shopId === shopId;
}

/**
 * Allow-list for post-login redirects (prevents open redirects).
 * Only same-origin relative paths under /admin or /pos/<1-3>.
 */
export function sanitizeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  if (/^\/admin(\/[A-Za-z0-9_\-/]*)?(\?.*)?$/.test(next)) return next;
  if (/^\/pos\/[123](\/[A-Za-z0-9_\-/]*)?(\?.*)?$/.test(next)) return next;
  return null;
}

/** Extracts the shop id from a /pos/<id> path, or null. */
export function shopIdFromPosPath(path: string): ShopId | null {
  const m = /^\/pos\/([123])(?:[/?]|$)/.exec(path);
  if (!m) return null;
  const n = Number(m[1]);
  return n === 1 || n === 2 || n === 3 ? n : null;
}

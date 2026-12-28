import "server-only";
import { cookies } from "next/headers";
import type { ShopId } from "../contracts";
import { getAuthSecret, isProduction } from "../env";
import { isPublicDemo } from "../public-demo/state";
import { AuthError, otherShop, ownerOnly, sessionExpired } from "./auth-error";
import { DEVICE_COOKIE, signDeviceToken, verifyDeviceToken, type DeviceScope, type TrustedDevice } from "./device-token";
import { canAccessShop, SESSION_COOKIE, signSessionToken, verifySessionToken, type Session, type SessionClaims } from "./session-token";

export type { Session } from "./session-token";
export { AuthError };

/**
 * The PIN session of the current request (cookies() works in pages, server actions and
 * route handlers alike). The require* helpers throw AuthError: route() and action() turn
 * it into 401/403, pages redirect to /login (src/lib/auth/page-auth.ts).
 */

/**
 * Current session, or null when the cookie is missing, expired or tampered, or was granted by a
 * demo PIN and the database is no longer a demo (the demo's limits would all be off).
 */
export async function getSession(): Promise<Session | null> {
  const jar = await cookies();
  const session = await verifySessionToken(jar.get(SESSION_COOKIE)?.value, getAuthSecret());
  if (session?.demo && !(await isPublicDemo())) return null;
  return session;
}

/** Any valid session (owner or staff); 401 otherwise. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) throw sessionExpired();
  return session;
}

/** Owner session; 401 without a session, 403 for staff. */
export async function requireOwner(): Promise<Extract<Session, { role: "owner" }>> {
  const session = await requireSession();
  if (session.role !== "owner") throw ownerOnly();
  return session;
}

/** 403 unless the session may act for `shopId` (the owner, or staff paired to that shop). */
export function assertShopAccess(session: Session, shopId: ShopId): void {
  if (!canAccessShop(session, shopId)) throw otherShop();
}

/** requireSession() + assertShopAccess(), for pages that only know the shop. */
export async function requireShopAccess(shopId: ShopId): Promise<Session> {
  const session = await requireSession();
  assertShopAccess(session, shopId);
  return session;
}

export async function setSessionCookie(claims: SessionClaims): Promise<void> {
  const { token, maxAge } = await signSessionToken(claims, getAuthSecret());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

/** Trusted-device cookie of this browser (see device-token.ts), or null when absent / invalid. */
export async function getTrustedDevice(): Promise<TrustedDevice | null> {
  const jar = await cookies();
  return verifyDeviceToken(jar.get(DEVICE_COOKIE)?.value, getAuthSecret());
}

/** (Re)issues the trusted-device cookie for 180 days. Logout keeps it: it grants no access by itself. */
export async function setTrustedDeviceCookie(device: { deviceId: string; scope: DeviceScope }): Promise<void> {
  const { token, maxAge } = await signDeviceToken(device, getAuthSecret());
  const jar = await cookies();
  jar.set(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

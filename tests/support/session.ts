import { vi } from "vitest";
import { SESSION_COOKIE, signSessionToken } from "@/lib/auth/session-token";
import { DEVICE_COOKIE, signDeviceToken } from "@/lib/auth/device-token";
import type { ShopId } from "@/lib/contracts";

/**
 * The real session code with a fake request: next/headers cookies() and headers() are
 * backed by this module, and asOwner() / asStaff() put a REAL signed session cookie in
 * the jar, so requireSession / requireOwner / assertShopAccess run unmodified.
 *
 * In a test file:
 *   vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
 *   beforeEach(() => resetRequest());
 *   afterEach(() => vi.unstubAllEnvs());
 *   await asStaff(1);
 */

export const TEST_AUTH_SECRET = "test-auth-secret-0123456789-abcdefghij";

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  path?: string;
  maxAge?: number;
}

/** Cookies of the fake request; cookies().set() writes here too. */
export const cookieJar = new Map<string, { value: string; options?: CookieOptions }>();
/** Request headers of the fake request (e.g. x-forwarded-for, x-vercel-id). */
export const requestHeaders = new Headers();
/** "cookie:<name>" for every cookies().set(), in order (tests may push their own events). */
export const requestEvents: string[] = [];

/** Factory for vi.mock("next/headers", ...). */
export function nextHeadersMock() {
  return {
    headers: async () => requestHeaders,
    cookies: async () => ({
      get: (name: string) => {
        const cookie = cookieJar.get(name);
        return cookie ? { name, value: cookie.value } : undefined;
      },
      has: (name: string) => cookieJar.has(name),
      set: (name: string, value: string, options?: CookieOptions) => {
        requestEvents.push(`cookie:${name}`);
        cookieJar.set(name, { value, options });
      },
      delete: (name: string) => {
        cookieJar.delete(name);
      },
    }),
  };
}

/** Empty jar, no headers, AUTH_SECRET set (call in beforeEach; vi.unstubAllEnvs in afterEach). */
export function resetRequest(): void {
  cookieJar.clear();
  requestEvents.length = 0;
  for (const name of [...requestHeaders.keys()]) requestHeaders.delete(name);
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
}

async function signIn(claims: { role: "owner" } | { role: "staff"; shopId: ShopId }): Promise<void> {
  const { token } = await signSessionToken(claims, TEST_AUTH_SECRET);
  cookieJar.set(SESSION_COOKIE, { value: token });
}

export function asOwner(): Promise<void> {
  return signIn({ role: "owner" });
}

export function asStaff(shopId: ShopId): Promise<void> {
  return signIn({ role: "staff", shopId });
}

/** A browser that has a name from the server, or none yet: paired before that. */
export async function asTablet(name: string | undefined, deviceId = "99999999-9999-4999-8999-999999999999"): Promise<void> {
  cookieJar.set(DEVICE_COOKIE, { value: (await signDeviceToken({ deviceId, scope: "staff", name }, TEST_AUTH_SECRET)).token });
}

/** The cookie header a browser would send with the current jar (for proxy tests that build a NextRequest). */
export function cookieHeader(): string {
  return [...cookieJar.entries()].map(([name, cookie]) => `${name}=${cookie.value}`).join("; ");
}

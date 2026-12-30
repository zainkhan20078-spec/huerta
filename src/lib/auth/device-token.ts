import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { SESSION_ISSUER } from "./session-token";

/**
 * "Trusted device" token primitives (ARCHITECTURE.md §5). Pure (no next/headers).
 *
 * After every successful PIN login the browser receives a long-lived, signed, httpOnly
 * cookie holding a random device id. It grants NO access by itself: it only lets the
 * login action (a) rate-limit this device with its own key instead of the shared IP and
 * (b) skip the GLOBAL lockout, so a flood of bad PINs from strangers cannot keep the
 * owner or an already-paired till out.
 *
 * `scope` is the role of the session that was last minted on the device. A "staff"
 * device skips the global lockout only for STAFF_PIN, so knowing the shop PIN (and
 * minting as many device cookies as one likes) never buys extra OWNER_PIN guesses.
 *
 * `name`: what this browser is called as a till (till-name.ts). The server gives it with the PIN; a cookie from before names were
 * the server's has none until its next request.
 *
 * The audience differs from the session token's, so neither token is accepted as the other.
 */

export const DEVICE_COOKIE = "frt_device";
export const DEVICE_AUDIENCE = "fruterias-device";
export const DEVICE_TTL_SECONDS = 180 * 24 * 60 * 60; // 180 days

export type DeviceScope = "owner" | "staff";

export interface TrustedDevice {
  deviceId: string;
  scope: DeviceScope;
  name?: string;
  exp: number;
}

const DeviceClaimsSchema = z.object({
  did: z.uuid(),
  scope: z.enum(["owner", "staff"]),
  name: z.string().min(1).max(64).optional(),
  exp: z.number(),
});

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signDeviceToken(
  device: { deviceId: string; scope: DeviceScope; name?: string },
  secret: string,
): Promise<{ token: string; maxAge: number }> {
  const token = await new SignJWT({ did: device.deviceId, scope: device.scope, ...(device.name === undefined ? {} : { name: device.name }) })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(SESSION_ISSUER)
    .setAudience(DEVICE_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${DEVICE_TTL_SECONDS}s`)
    .sign(key(secret));
  return { token, maxAge: DEVICE_TTL_SECONDS };
}

/** Returns the device or null for missing / expired / tampered tokens. Never throws. */
export async function verifyDeviceToken(token: string | undefined | null, secret: string): Promise<TrustedDevice | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: SESSION_ISSUER,
      audience: DEVICE_AUDIENCE,
      algorithms: ["HS256"],
    });
    const parsed = DeviceClaimsSchema.safeParse(payload);
    return parsed.success ? { deviceId: parsed.data.did, scope: parsed.data.scope, ...(parsed.data.name === undefined ? {} : { name: parsed.data.name }), exp: parsed.data.exp } : null;
  } catch {
    return null;
  }
}

import { SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEVICE_AUDIENCE, DEVICE_TTL_SECONDS, signDeviceToken, verifyDeviceToken } from "@/lib/auth/device-token";
import { SESSION_AUDIENCE, SESSION_ISSUER, signSessionToken, verifySessionToken } from "@/lib/auth/session-token";

const SECRET = "test-auth-secret-0123456789-abcdefghij";
const DEVICE_ID = "6f1c2b8e-4d3a-4f5e-9a7b-1c2d3e4f5a6b";

afterEach(() => {
  vi.useRealTimers();
});

describe("trusted device token", () => {
  it("round-trips the device id and scope, valid for 180 days", async () => {
    const { token, maxAge } = await signDeviceToken({ deviceId: DEVICE_ID, scope: "owner" }, SECRET);
    expect(maxAge).toBe(180 * 24 * 60 * 60);
    const device = await verifyDeviceToken(token, SECRET);
    expect(device).toMatchObject({ deviceId: DEVICE_ID, scope: "owner" });
    expect(device?.exp).toBeGreaterThan(Math.floor(Date.now() / 1000) + DEVICE_TTL_SECONDS - 60);
  });

  it("rejects missing, tampered and foreign-secret tokens", async () => {
    const { token } = await signDeviceToken({ deviceId: DEVICE_ID, scope: "staff" }, SECRET);
    expect(await verifyDeviceToken(undefined, SECRET)).toBeNull();
    expect(await verifyDeviceToken("", SECRET)).toBeNull();
    expect(await verifyDeviceToken("not-a-jwt", SECRET)).toBeNull();
    expect(await verifyDeviceToken(token, `${SECRET}-other`)).toBeNull();
    const [h, , s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ did: DEVICE_ID, scope: "owner", aud: DEVICE_AUDIENCE, iss: SESSION_ISSUER, exp: 9_999_999_999 })).toString("base64url");
    expect(await verifyDeviceToken(`${h}.${forged}.${s}`, SECRET)).toBeNull();
  });

  it("expires after 180 days", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T08:00:00Z"));
    const { token } = await signDeviceToken({ deviceId: DEVICE_ID, scope: "owner" }, SECRET);
    vi.setSystemTime(new Date("2027-06-13T08:00:00Z")); // 179 days later
    expect(await verifyDeviceToken(token, SECRET)).not.toBeNull();
    vi.setSystemTime(new Date("2027-06-15T08:00:00Z")); // 181 days later
    expect(await verifyDeviceToken(token, SECRET)).toBeNull();
  });

  it("is never accepted as a session token, and a session token is never accepted as a device", async () => {
    const device = await signDeviceToken({ deviceId: DEVICE_ID, scope: "owner" }, SECRET);
    const session = await signSessionToken({ role: "owner" }, SECRET);
    expect(await verifySessionToken(device.token, SECRET)).toBeNull();
    expect(await verifyDeviceToken(session.token, SECRET)).toBeNull();
  });

  it("rejects well-signed tokens with an unknown scope, a non-uuid id or the session audience", async () => {
    const sign = (claims: Record<string, string>, audience: string) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setIssuer(SESSION_ISSUER)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(new TextEncoder().encode(SECRET));
    expect(await verifyDeviceToken(await sign({ did: DEVICE_ID, scope: "admin" }, DEVICE_AUDIENCE), SECRET)).toBeNull();
    expect(await verifyDeviceToken(await sign({ did: "tablet-1", scope: "owner" }, DEVICE_AUDIENCE), SECRET)).toBeNull();
    expect(await verifyDeviceToken(await sign({ did: DEVICE_ID, scope: "owner" }, SESSION_AUDIENCE), SECRET)).toBeNull();
    expect(await verifyDeviceToken(await sign({ did: DEVICE_ID, scope: "owner" }, DEVICE_AUDIENCE), SECRET)).toMatchObject({ scope: "owner" });
  });
});

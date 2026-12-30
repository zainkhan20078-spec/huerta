import { jwtVerify } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as realtimeToken } from "@/app/api/auth/realtime-token/route";
import { DEVICE_COOKIE } from "@/lib/auth/device-token";
import { SESSION_COOKIE } from "@/lib/auth/session-token";
import { asStaff, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());

const JWT_SECRET = "supabase-jwt-secret-0123456789-abcdef";

beforeEach(() => {
  resetRequest();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/auth/logout", () => {
  it("clears the session cookie, keeps the trusted-device cookie, and goes back to the launcher", async () => {
    const res = await logout(
      new Request("https://frut.example.com/api/auth/logout", { method: "POST", headers: { cookie: `${SESSION_COOKIE}=abc; ${DEVICE_COOKIE}=def` } }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://frut.example.com/?salir");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const setCookies = res.headers.getSetCookie();
    expect(setCookies).toHaveLength(1);
    expect(setCookies[0]).toMatch(new RegExp(`^${SESSION_COOKIE}=;`));
    expect(setCookies[0]).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(setCookies.some((c) => c.startsWith(`${DEVICE_COOKIE}=`))).toBe(false);
  });
});

describe("GET /api/auth/realtime-token", () => {
  const get = () => realtimeToken(new Request("http://localhost/api/auth/realtime-token"));

  it("401 without a session", async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
  });

  it("501 when SUPABASE_JWT_SECRET is unset (the tills poll instead), without logging an error", async () => {
    await asStaff(2);
    const res = await get();
    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({ error: { code: "REALTIME_NOT_CONFIGURED", message: "Realtime no configurado (SUPABASE_JWT_SECRET)." } });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("503 NOT_CONFIGURED when the secret is set but too short (never silently polling)", async () => {
    await asStaff(2);
    vi.stubEnv("SUPABASE_JWT_SECRET", "too-short");
    const res = await get();
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("NOT_CONFIGURED");
  });

  it("mints a 1 h token with the staff shop for Realtime RLS", async () => {
    await asStaff(2);
    vi.stubEnv("SUPABASE_JWT_SECRET", JWT_SECRET);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { token: string; expires_at: number };
    const { payload } = await jwtVerify(body.token, new TextEncoder().encode(JWT_SECRET), { audience: "authenticated" });
    expect(payload).toMatchObject({ role: "authenticated", app_role: "staff", shop_id: 2 });
    expect(body.expires_at - Number(payload.iat)).toBe(3600);
  });
});

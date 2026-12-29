import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bearerToken, matchesBearer, safeEqual } from "@/lib/auth/bearer";
import { loginHref } from "@/lib/auth/login-href";
import { config, proxy } from "@/proxy";
import { asOwner, asStaff, cookieHeader, resetRequest } from "../support/session";

const INTERNAL_SECRET = "internal-secret-0123456789";

function request(path: string, headers: Record<string, string> = {}): NextRequest {
  const cookie = cookieHeader();
  return new NextRequest(`https://frut.example.com${path}`, { headers: cookie ? { cookie, ...headers } : headers });
}

const passesThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";
/** Where a rewrite sends the request (null when it is not a rewrite). */
const rewrittenTo = (res: Response) => res.headers.get("x-middleware-rewrite");

beforeEach(() => {
  resetRequest();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("proxy: pages", () => {
  it("sends staff of shop 1 opening /pos/2 to the PIN screen, coming back to /pos/2", async () => {
    await asStaff(1);
    const res = await proxy(request("/pos/2"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://frut.example.com/login?next=%2Fpos%2F2");
  });

  it("lets staff into their own till", async () => {
    await asStaff(1);
    expect(passesThrough(await proxy(request("/pos/1")))).toBe(true);
    expect(passesThrough(await proxy(request("/pos/1/"))), "trailing slash").toBe(true);
  });

  it("sends anonymous visitors of a real till to the PIN screen, coming back to it", async () => {
    const res = await proxy(request("/pos/3?x=1"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`https://frut.example.com${loginHref("/pos/3?x=1")}`);
  });

  it("answers every /pos/<not a shop> with the not-found route (a real 404), with or without a session", async () => {
    const tills = ["/pos/9", "/pos/0", "/pos/abc", "/pos/01", "/pos/1.0", "/pos/12", "/pos/9/x", "/pos/9?next=%2Fpos%2F1"];
    for (const path of tills) {
      const res = await proxy(request(path));
      expect(rewrittenTo(res), path).toBe("https://frut.example.com/_not-found");
      expect(res.headers.get("location"), path).toBeNull();
    }
    await asStaff(1);
    expect(rewrittenTo(await proxy(request("/pos/9")))).toBe("https://frut.example.com/_not-found");
    await asOwner();
    expect(rewrittenTo(await proxy(request("/pos/abc")))).toBe("https://frut.example.com/_not-found");
  });

  it("leaves /pos itself to its page (back to the launcher)", async () => {
    const res = await proxy(request("/pos"));
    expect(passesThrough(res)).toBe(true);
    expect(rewrittenTo(res)).toBeNull();
  });

  it("sends anonymous visitors of /admin to the PIN screen with the full path", async () => {
    const res = await proxy(request("/admin/unloading?tab=drafts"));
    expect(res.headers.get("location")).toBe(`https://frut.example.com${loginHref("/admin/unloading?tab=drafts")}`);
  });

  it("lets the owner through everywhere", async () => {
    await asOwner();
    for (const path of ["/admin", "/pos/3", "/api/ai/parse-invoices", "/api/pos/sales", "/api/notifications/transfer-request"]) {
      expect(passesThrough(await proxy(request(path))), path).toBe(true);
    }
  });
});

describe("proxy: APIs", () => {
  it("403 JSON (no-store) for staff on the owner-only AI routes", async () => {
    await asStaff(1);
    const res = await proxy(request("/api/ai/x"));
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "FORBIDDEN", message: "Solo el encargado puede hacer esto." } });
  });

  it("401 JSON (no-store) without a session on the POS routes; any session passes", async () => {
    const res = await proxy(request("/api/pos/sales"));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
    await asStaff(3);
    expect(passesThrough(await proxy(request("/api/pos/sales")))).toBe(true);
  });

  it("lets the internal bearer (n8n) reach the notification routes, nothing else without a session", async () => {
    vi.stubEnv("INTERNAL_API_SECRET", INTERNAL_SECRET);
    expect(passesThrough(await proxy(request("/api/notifications/transfer-request", { authorization: `Bearer ${INTERNAL_SECRET}` })))).toBe(true);
    expect((await proxy(request("/api/notifications/transfer-request", { authorization: "Bearer wrong" }))).status).toBe(401);
    expect((await proxy(request("/api/pos/sales", { authorization: `Bearer ${INTERNAL_SECRET}` }))).status).toBe(401);
  });

  it("gates /api/admin for the owner: no session is 401, before the route asks again", async () => {
    expect(config.matcher).toContain("/api/admin/:path*");
    const res = await proxy(request("/api/admin/purchase-order"));
    expect([res.status, res.headers.get("cache-control")]).toEqual([401, "no-store"]);
  });
});

describe("proxy: fails closed without a valid AUTH_SECRET", () => {
  it("503 JSON on APIs and a plain 503 on pages, and logs it", async () => {
    await asOwner();
    vi.stubEnv("AUTH_SECRET", "too-short");
    const api = await proxy(request("/api/pos/sales"));
    expect(api.status).toBe(503);
    expect(api.headers.get("cache-control")).toBe("no-store");
    expect(await api.json()).toEqual({ error: { code: "NOT_CONFIGURED", message: "Servicio no configurado. Revisa las variables de entorno." } });
    const page = await proxy(request("/admin"));
    expect(page.status).toBe(503);
    expect(await page.text()).toBe("Servicio no configurado. Revisa las variables de entorno.");
    expect(JSON.parse(String(vi.mocked(console.error).mock.calls[0][0]))).toMatchObject({ event: "proxy.failed", path: "/api/pos/sales", code: "NOT_CONFIGURED" });
  });

  it("503 as well when INTERNAL_API_SECRET is set but too short (never silently ignored)", async () => {
    vi.stubEnv("INTERNAL_API_SECRET", "short");
    const res = await proxy(request("/api/notifications/transfer-request", { authorization: "Bearer short" }));
    expect(res.status).toBe(503);
  });
});

describe("bearer helpers", () => {
  const req = (authorization?: string) => new Request("https://a/x", { headers: authorization ? { authorization } : {} });

  it("bearerToken reads `Bearer <token>` case-insensitively and trims", () => {
    expect(bearerToken(req("Bearer abc"))).toBe("abc");
    expect(bearerToken(req("  bearer   abc  "))).toBe("abc");
    expect(bearerToken(req("Basic abc"))).toBeNull();
    expect(bearerToken(req())).toBeNull();
  });

  it("matchesBearer accepts any configured secret and skips unconfigured (null) ones", () => {
    expect(matchesBearer(req("Bearer cron-secret-123456"), ["cron-secret-123456", null])).toBe(true);
    expect(matchesBearer(req("Bearer internal-secret-1234"), ["cron-secret-123456", "internal-secret-1234"])).toBe(true);
    expect(matchesBearer(req("Bearer nope"), ["cron-secret-123456", "internal-secret-1234"])).toBe(false);
    expect(matchesBearer(req(), ["cron-secret-123456"])).toBe(false);
    expect(matchesBearer(req("Bearer x"), [null])).toBe(false);
  });

  it("safeEqual compares exactly", () => {
    expect(safeEqual("a", "a")).toBe(true);
    expect(safeEqual("a", "ab")).toBe(false);
  });
});

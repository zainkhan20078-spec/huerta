import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_ANON_KEY, DEMO_SERVICE_ROLE_KEY, demoRoleFromHeaders, isDemoMode } from "@/lib/demo/config";
import { segmentsFromRequest } from "@/lib/demo/handler";
import { fixtureScripts } from "./fixture-schema";
import { BASE_URL, demoFetch, rawRequest, setupDemoEnv, type DemoEnv } from "./helpers";

let env: DemoEnv;

beforeAll(async () => {
  env = await setupDemoEnv(fixtureScripts);
});

afterAll(async () => {
  await env?.cleanup();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("demo mode gate", () => {
  it("is only on with DEMO_MODE=1 outside production", () => {
    vi.stubEnv("DEMO_MODE", "1");
    vi.stubEnv("NODE_ENV", "development");
    expect(isDemoMode()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(isDemoMode()).toBe(false);
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DEMO_MODE", "true");
    expect(isDemoMode()).toBe(false);
  });

  it("answers 404 for every route when demo mode is off", async () => {
    vi.stubEnv("DEMO_MODE", "0");
    for (const p of ["rest/v1/products?select=*", "storage/v1/bucket", "realtime/v1/websocket", "anything"]) {
      const res = await rawRequest(p);
      expect(res.status, p).toBe(404);
    }
    const preflight = await demoFetch(`${BASE_URL}/rest/v1/products`, { method: "OPTIONS", headers: { Origin: "http://localhost:3100" } });
    expect(preflight.status).toBe(404);
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();

    vi.stubEnv("DEMO_MODE", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect((await rawRequest("rest/v1/products?select=*")).status).toBe(404);
  });
});

describe("keys", () => {
  it("maps demo keys to roles; the bearer token decides like Supabase", () => {
    expect(demoRoleFromHeaders(new Headers({ apikey: DEMO_SERVICE_ROLE_KEY }))).toBe("service_role");
    expect(demoRoleFromHeaders(new Headers({ apikey: DEMO_ANON_KEY }))).toBe("anon");
    expect(demoRoleFromHeaders(new Headers({ apikey: DEMO_ANON_KEY, authorization: `Bearer ${DEMO_SERVICE_ROLE_KEY}` }))).toBe("service_role");
    expect(demoRoleFromHeaders(new Headers({ authorization: `Bearer ${DEMO_ANON_KEY}` }))).toBe("anon");
    expect(demoRoleFromHeaders(new Headers({ apikey: "real-looking-key" }))).toBeNull();
    expect(demoRoleFromHeaders(new Headers({ apikey: "nope", authorization: `Bearer ${DEMO_SERVICE_ROLE_KEY}` }))).toBeNull();
    expect(demoRoleFromHeaders(new Headers())).toBeNull();
  });

  it("returns 401 without a valid key", async () => {
    expect((await rawRequest("rest/v1/products?select=id", {}, null)).status).toBe(401);
    expect((await rawRequest("rest/v1/products?select=id", {}, "wrong")).status).toBe(401);
    expect((await rawRequest("rest/v1/products?select=id")).status).toBe(200);
  });
});

describe("routing", () => {
  it("answers realtime with 501 and auth/functions with 404 JSON", async () => {
    const rt = await rawRequest("realtime/v1/websocket?vsn=1.0.0");
    expect(rt.status).toBe(501);
    expect(rt.headers.get("content-type")).toContain("application/json");
    expect((await rawRequest("auth/v1/user")).status).toBe(404);
    expect((await rawRequest("functions/v1/hello", { method: "POST" })).status).toBe(404);
    expect((await rawRequest("graphql/v1")).status).toBe(404);
  });

  it("handles CORS preflight for localhost origins only", async () => {
    const ok = await demoFetch(`${BASE_URL}/rest/v1/products`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:3100", "Access-Control-Request-Method": "PATCH", "Access-Control-Request-Headers": "apikey, prefer" },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:3100");
    expect(ok.headers.get("access-control-allow-headers")).toContain("prefer");
    expect(ok.headers.get("access-control-allow-methods")).toContain("PATCH");

    const evil = await demoFetch(`${BASE_URL}/rest/v1/products`, { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();

    const get = await rawRequest("rest/v1/products?select=id&limit=1", { headers: { Origin: "http://127.0.0.1:3100" } });
    expect(get.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:3100");
    expect(get.headers.get("access-control-expose-headers")).toContain("Content-Range");
  });

  it("decodes path segments and rejects encoded separators", () => {
    const seg = (p: string) => segmentsFromRequest(new Request(`http://localhost:3100/api/demo-supabase/${p}`), undefined);
    expect(seg("storage/v1/object/public/b/a%20b.png")).toEqual(["storage", "v1", "object", "public", "b", "a b.png"]);
    expect(seg("rest/v1/products/")).toEqual(["rest", "v1", "products"]);
    expect(seg("storage/v1/object/b/..%2Fx")).toBeNull();
    expect(seg("storage/v1/object/b/..%5Cx")).toBeNull();
    expect(seg("storage/v1/object/b/a%00")).toBeNull();
    expect(seg("storage/v1/object/b/%E0%A4%A")).toBeNull();
  });

  it("rejects non-public schemas and unsupported methods", async () => {
    const profile = await rawRequest("rest/v1/products?select=id", { headers: { "Accept-Profile": "private" } });
    expect(profile.status).toBe(406);
    const put = await rawRequest("rest/v1/products", { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(put.status).toBe(405);
  });
});

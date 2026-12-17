import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

/**
 * GET /api/health with the real route(), service client and supabase-js: only the network
 * (fetch) is stubbed, so the probe request, its timeout and the answers are the real ones.
 */

const SUPABASE_URL = "https://abc123.supabase.co";
const SERVICE_KEY = "service-role-key";

const fetchMock = vi.fn<typeof fetch>();
let consoleError: MockInstance<typeof console.error>;

type HealthGet = (request: Request) => Promise<Response>;

/** A fresh route module per test, so getServiceClient() builds its client from this test's env and fetch. */
async function loadHealthGet(): Promise<HealthGet> {
  vi.resetModules();
  const { GET } = await import("@/app/api/health/route");
  return GET;
}

const healthRequest = () => new Request("http://localhost/api/health");

async function getHealth(): Promise<Response> {
  const GET = await loadHealthGet();
  return GET(healthRequest());
}

/** What PostgREST answers to a head-only exact count of the 3 shops. */
function countAnswer(): Response {
  return new Response(null, { status: 200, headers: { "content-range": "0-2/3" } });
}

/** A database that never answers: the request only ends when its signal aborts. */
function hangUntilAborted(_input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });
}

function loggedEvents(): string[] {
  return consoleError.mock.calls.map((args) => String(JSON.parse(String(args[0])).event));
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY);
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0123abc");
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("200 ok when the database answers, never cached", async () => {
    fetchMock.mockResolvedValue(countAnswer());
    const res = await getHealth();

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok", db: "up", commit: "0123abc" });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("probes with one head-only count of shops, bounded by a timeout signal", async () => {
    fetchMock.mockResolvedValue(countAnswer());
    await getHealth();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0];
    expect(String(input)).toBe(`${SUPABASE_URL}/rest/v1/shops?select=id`);
    expect(init?.method).toBe("HEAD");
    expect(new Headers(init?.headers).get("prefer")).toContain("count=exact");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("503 degraded when the database answers with an error, logged once", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500, statusText: "Internal Server Error" }));
    const res = await getHealth();

    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "degraded", db: "down", commit: "0123abc" });
    expect(loggedEvents()).toEqual(["health.db_down"]);
  });

  it("503 degraded when the database cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const res = await getHealth();

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", db: "down", commit: "0123abc" });
    expect(loggedEvents()).toEqual(["health.db_down"]);
  });

  it("503 degraded after about 2 s when the database hangs", async () => {
    fetchMock.mockImplementation(hangUntilAborted);
    // Load the module before starting the clock: a cold import is slow when every test file runs in parallel.
    const GET = await loadHealthGet();
    const startedAt = Date.now();
    const res = await GET(healthRequest());
    const elapsed = Date.now() - startedAt;

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", db: "down", commit: "0123abc" });
    expect(elapsed).toBeGreaterThanOrEqual(1_900);
    expect(elapsed).toBeLessThan(5_000);
  });

  it("reports commit null outside Vercel", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
    fetchMock.mockResolvedValue(countAnswer());
    const res = await getHealth();

    expect(await res.json()).toEqual({ status: "ok", db: "up", commit: null });
  });

  it("503 NOT_CONFIGURED without the Supabase variables, without calling the network or leaking config", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const res = await getHealth();

    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "NOT_CONFIGURED", message: "Servicio no configurado. Revisa las variables de entorno." } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loggedEvents()).toEqual(["route.failed"]);
  });
});

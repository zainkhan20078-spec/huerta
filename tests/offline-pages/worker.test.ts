import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPIES, META_HEADER, PAGE_TIMEOUT_MS, PICTURE_TIMEOUT_MS, PICTURES, STORAGE_TIMEOUT_MS, workerScript, type CopyMeta } from "@/lib/offline-pages/worker";
import { FakeCaches, ORIGIN, redirected } from "./browser";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-28T20:40:00Z");

type Listener = (event: Record<string, unknown>) => void;

/** Runs the text of /sw.js as a browser does: with nothing but its own scope. */
function start(script: string, network: (request: Request, init?: RequestInit) => Promise<Response>) {
  const caches = new FakeCaches();
  const listeners = new Map<string, Listener>();
  const registration = { unregister: vi.fn(async () => true) };
  const scope = { location: { origin: ORIGIN }, caches, registration, clients: { claim: vi.fn(async () => undefined) }, skipWaiting: vi.fn(async () => undefined), fetch: vi.fn(network), addEventListener: (type: string, listener: Listener) => listeners.set(type, listener) };
  new Function("self", script)(scope);
  const wait = async (type: string, event: Record<string, unknown> = {}) => {
    const work: Promise<unknown>[] = [];
    let answer: Promise<Response> | null = null;
    listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => work.push(p), respondWith: (p: Promise<Response>) => (answer = p), ...event });
    await Promise.all(work);
    return (await answer) as Response | null;
  };
  return {
    scope,
    caches,
    registration,
    wait,
    listeners,
    /** null: the worker leaves the request alone. */
    get: (path: string, init: { method?: string; mode?: string; destination?: string } = {}) => wait("fetch", { request: { url: new URL(path, ORIGIN).href, method: init.method ?? "GET", mode: init.mode ?? "navigate", destination: init.destination ?? "" } }),
    keep: async (address: string, more: Partial<CopyMeta> = {}, stamp = "1") => {
      const meta: CopyMeta = { address, kind: "till", who: "staff-1", label: "Caja <1>", at: NOW, saved: "lunes 28 de diciembre a las 21:40", skew: 0, until: NOW + 72 * HOUR, asked: NOW, delivered: 0, files: [], ...more };
      const cache = await caches.open(COPIES);
      await cache.put("/_next/static/x.js", new Response("stored code"));
      const headers = { [META_HEADER]: encodeURIComponent(JSON.stringify(meta)) };
      await cache.put(new Request(ORIGIN + address, { headers }), new Response(`copy ${stamp}`, { headers }));
    },
  };
}

const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const worker = (network: (request: Request, init?: RequestInit) => Promise<Response> = offline) => start(workerScript(true, false), network);
const text = (answer: Response | null) => answer!.text();

beforeEach(() => void vi.useFakeTimers({ now: NOW + 7 * HOUR }));
afterEach(() => void vi.useRealTimers());

describe("with a network", () => {
  it("a page is always the server's, whatever is stored", async () => {
    const w = worker(async () => new Response("from the server", { status: 200 }));
    await w.keep("/pos/1");
    expect(await text(await w.get("/pos/1"))).toBe("from the server");
  });

  it("hands the redirect to the PIN screen on as it is", async () => {
    const answer = redirected();
    const w = worker(async () => answer);
    await w.keep("/pos/1");
    expect(await w.get("/pos/1")).toBe(answer);
  });

  it("a server's fault stays one", async () => {
    const w = worker(async () => new Response("broken", { status: 500 }));
    await w.keep("/pos/1");
    expect((await w.get("/pos/1"))!.status).toBe(500);
  });
});

describe("without a network", () => {
  it("opens the copy of exactly that address", async () => {
    const w = worker();
    await w.keep("/pos/1", {}, "2");
    expect(await text(await w.get("/pos/1"))).toBe("copy 2");
    for (const other of ["/pos/2", "/pos/1?cerrar=1", "/admin/compra"]) expect(await text(await w.get(other))).toContain("Esta página necesita red.");
  });

  it("a disk that does not answer does not stand between a page and the network", async () => {
    const w = worker(async () => new Response("from the server"));
    await w.keep("/pos/1");
    w.caches.hangs = true;
    for (const [path, mode] of [["/pos/1", "navigate"], ["/_next/static/x.js", "no-cors"]] as const) {
      const answer = new Promise<string>((resolve) => w.listeners.get("fetch")!({ request: { url: ORIGIN + path, method: "GET", mode, destination: "" }, waitUntil: () => undefined, respondWith: (p: Promise<Response>) => void p.then((r) => r.text()).then(resolve) }));
      await vi.advanceTimersByTimeAsync(STORAGE_TIMEOUT_MS);
      expect(await answer).toBe("from the server");
    }
  });

  it("a picture is the network's, and the stored one when that is slow or gone", async () => {
    let network: () => Promise<Response> = async () => new Response("new picture");
    const w = worker(() => network());
    await (await w.caches.open(PICTURES)).put("/p/a.webp", new Response("stored picture"));
    const get = (path: string) => w.get(path, { mode: "no-cors", destination: "image" });
    expect(await text(await get("/p/a.webp"))).toBe("new picture");
    network = offline;
    expect(await text(await get("/p/a.webp"))).toBe("stored picture");
    await expect(get("/p/b.webp")).rejects.toThrow("Failed to fetch");
    let late: (r: Response) => void = () => undefined;
    network = () => new Promise((resolve) => (late = resolve));
    const slow = get("/p/a.webp").then((r) => r!.text());
    await vi.advanceTimersByTimeAsync(PICTURE_TIMEOUT_MS);
    expect(await slow).toBe("stored picture");
    // Nothing stored: a slow one is waited for.
    const waited = get("/p/b.webp").then((r) => r!.text());
    await vi.advanceTimersByTimeAsync(PICTURE_TIMEOUT_MS + 1);
    late(new Response("late picture"));
    expect(await waited).toBe("late picture");
  });

  it.each(["no answer", "a page that stops half-way"])("a weak signal: %s for 8 seconds gives the copy", async (what) => {
    const w = worker((_, init) => {
      const stopped = new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError"))));
      return what === "no answer" ? stopped : Promise.resolve({ type: "basic", body: {}, arrayBuffer: () => stopped } as unknown as Response);
    });
    await w.keep("/pos/1");
    const answer = w.get("/pos/1").then((response) => response!.text());
    await vi.advanceTimersByTimeAsync(PAGE_TIMEOUT_MS);
    expect(await answer).toBe("copy 1");
  });

  it("past its end it does not open, by the server's clock as far as it is known", async () => {
    const w = worker();
    await w.keep("/pos/1", { until: NOW + 7 * HOUR });
    expect(await text(await w.get("/pos/1"))).toContain("Eran demasiado viejos para vender con ellos y se han borrado.");
    await w.keep("/pos/1", { until: NOW + 7 * HOUR, skew: -60_000 }, "2");
    expect(await text(await w.get("/pos/1"))).toBe("copy 2");
    await w.keep("/admin/compra", { kind: "purchase", until: NOW });
    expect(await text(await w.get("/admin/compra"))).toContain("y se ha borrado");
  });

  it.each(["/pos/1", "/", "/admin"])("what has ended goes at the next page of any kind (%s): a clock set back finds nothing", async (path) => {
    for (const network of [offline, async () => new Response("online")]) {
      const w = worker(network);
      await w.keep("/admin/compra", { kind: "purchase", until: NOW });
      await w.keep("/pos/2");
      await w.get(path);
      vi.setSystemTime(NOW - 60_000);
      w.scope.fetch.mockImplementation(offline);
      expect(await text(await w.get("/admin/compra"))).toContain("Esta página necesita red.");
      expect(await text(await w.get("/pos/2"))).toBe("copy 1");
      vi.setSystemTime(NOW + 7 * HOUR);
    }
  });

  it("a tablet whose clock was reset by a power cut is told to set it, and sells nothing with a false date", async () => {
    vi.setSystemTime(Date.parse("2015-01-01T00:10:00Z"));
    const w = worker();
    await w.keep("/pos/1");
    const said = await text(await w.get("/pos/1"));
    expect(said).toContain("La hora de este aparato está mal: dice 1 de enero de 2015");
    expect(said).not.toContain("<h2>");
  });

  it("every other page says what can be opened, and a name cannot break it", async () => {
    const w = worker();
    await w.keep("/pos/1");
    await w.keep("/pos/2", { until: NOW });
    const answer = (await w.get("/"))!;
    expect(answer.status).toBe(503);
    const said = await answer.text();
    expect(said).toContain('<a href="/pos/1"><b>Caja &#60;1&#62;</b><small>Datos del lunes 28 de diciembre a las 21:40</small></a>');
    expect(said).not.toContain('href="/pos/2"');
  });
});

describe("what it never touches", () => {
  it("/api, a POST, what an open page fetches, and other origins", async () => {
    const w = worker();
    await w.keep("/pos/1");
    expect(await w.get("/api/pos/inventory?v=2&shop=1", { mode: "cors" })).toBeNull();
    expect(await w.get("/api/anything", { mode: "navigate" })).toBeNull();
    expect(await w.get("/api/pos/sales", { method: "POST", mode: "cors" })).toBeNull();
    expect(await w.get("/admin/compra", { method: "POST", mode: "navigate" })).toBeNull();
    expect(await w.get("/pos/1?_rsc=abc", { mode: "cors" })).toBeNull();
    expect(await w.get("https://project.supabase.co/_next/static/x.js", { mode: "cors" })).toBeNull();
    expect(w.scope.fetch).not.toHaveBeenCalled();
  });

  it("files with a name of their own come from the copy, the rest from the network", async () => {
    const w = worker(async () => new Response("network"));
    await w.keep("/pos/1");
    expect(await text(await w.get("/_next/static/x.js", { mode: "no-cors" }))).toBe("stored code");
    expect(await text(await w.get("/_next/static/y.js", { mode: "no-cors" }))).toBe("network");
  });
});

describe("the end", () => {
  it("«Salir» deletes the copies also when the page's own code did not", async () => {
    const w = worker();
    await w.keep("/admin/compra");
    w.caches.all.set("somebody-else", await w.caches.open("x"));
    expect(await w.get("/api/auth/logout", { method: "POST" })).toBeNull();
    expect([...w.caches.all.keys()].sort()).toEqual(["somebody-else", "x"]);
  });

  it("a new worker takes over at once and removes what has ended", async () => {
    const w = worker();
    await w.keep("/pos/1");
    await w.keep("/pos/2", { until: NOW });
    await w.wait("install");
    await w.wait("activate");
    expect(w.scope.skipWaiting).toHaveBeenCalled();
    expect(w.scope.clients.claim).toHaveBeenCalled();
    expect([...w.caches.all.get(COPIES)!.items.keys()].sort()).toEqual([`${ORIGIN}/_next/static/x.js`, `${ORIGIN}/pos/1`]);
  });

  it("switched off, /sw.js is a worker that deletes the copies and itself, and answers nothing", async () => {
    const w = start(workerScript(false, false), offline);
    await w.keep("/pos/1");
    await w.wait("install");
    await w.wait("activate");
    expect([...w.caches.all.keys()]).toEqual([]);
    expect(w.registration.unregister).toHaveBeenCalled();
    expect(w.listeners.has("fetch")).toBe(false);
  });
});

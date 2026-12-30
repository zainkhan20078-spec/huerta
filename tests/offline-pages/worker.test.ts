import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { APP_SIGN, COPIES, LATE_ANSWER_MS, META_HEADER, PAGE_TIMEOUT_MS, PICTURE_TIMEOUT_MS, PICTURES, RELEASE_HEADER, STORAGE_TIMEOUT_MS, workerScript, type CopyMeta } from "@/lib/offline-pages/worker";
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
    // The page itself comes after 8 seconds (below); the worker then listens for a while whose answer it was.
    await vi.advanceTimersByTimeAsync(PAGE_TIMEOUT_MS + LATE_ANSWER_MS);
    expect(await answer).toBe("copy 1");
  });

  it("past its end it does not open, by the server's clock as far as it is known", async () => {
    const w = worker();
    await w.keep("/pos/1", { until: NOW + 7 * HOUR });
    expect(await text(await w.get("/pos/1"))).toContain("los precios guardados son demasiado viejos para vender con ellos: son del lunes 28 de diciembre a las 21:40.");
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
    expect(said).toContain("La hora de este aparato está mal: dice jueves, 1 de enero de 2015, 1:10");
    expect(said).not.toContain("<h2>");
  });

  it("a clock days ahead: the shop's till is refused, not deleted, and opens once the clock is right", async () => {
    const w = worker();
    await w.keep("/pos/1");
    await w.keep("/pos/2", { who: "owner" });
    await w.keep("/admin/compra", { kind: "purchase", who: "owner", until: NOW + 24 * HOUR });
    vi.setSystemTime(NOW + 80 * HOUR);
    await w.wait("activate");
    for (const path of ["/pos/1", "/", "/pos/1"]) {
      const said = await text(await w.get(path));
      expect(said).toContain("Este aparato dice que es viernes, 1 de enero de 2027, 5:40. Si no es así, pon bien la fecha y la hora en los ajustes y toca «Reintentar».");
      expect(said).not.toContain("borrado");
    }
    vi.setSystemTime(NOW + HOUR);
    expect(await text(await w.get("/pos/1"))).toBe("copy 1");
    // What was drawn for the owner is gone for good.
    for (const path of ["/pos/2", "/admin/compra"]) expect(await text(await w.get(path))).toContain("Esta página necesita red.");
  });

  it.each([
    ["never answers", Infinity, "Sin red"],
    ["needs 3 seconds for each reading", 3_000, "copy 1"],
    ["needs 5 seconds for each reading", 5_000, "Sin red"],
  ])("a disk that %s and a network that never does: an answer after 8 seconds all the same", async (_, ms, expected) => {
    const w = worker(() => new Promise(() => undefined));
    await w.keep("/pos/1");
    if (ms === Infinity) w.caches.hangs = true;
    else w.caches.slowMs = ms;
    let said = "";
    w.listeners.get("fetch")!({ request: { url: `${ORIGIN}/pos/1`, method: "GET", mode: "navigate", destination: "" }, waitUntil: () => undefined, respondWith: (p: Promise<Response>) => void p.then((r) => r.text()).then((t) => (said = t)) });
    await vi.advanceTimersByTimeAsync(PAGE_TIMEOUT_MS);
    expect(said).toContain(expected);
  });

  it("a page of which there is no copy waits for a slow network as in any browser, behind a slow disk too", async () => {
    for (const slowMs of [0, 3_000]) {
      const w = worker(() => new Promise((resolve) => setTimeout(() => resolve(new Response("late page")), 20_000)));
      await w.keep("/pos/1");
      w.caches.slowMs = slowMs;
      const answer = w.get("/pos/2").then((r) => r!.text());
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await answer).toBe("late page");
    }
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

describe("a till stored while the tablet's clock was wrong", () => {
  const AT = NOW;
  /** What the page is told: null = refused, "ask" = it asks. `wrong`, `after` in hours: the clock at storing, the time since. */
  async function openAt(wrong: number, after: number, corrected: boolean, answer = "", who = "staff-1") {
    const w = worker();
    const skew = -wrong * HOUR;
    vi.setSystemTime(AT + (after + (corrected ? 0 : wrong)) * HOUR);
    const meta = { skew, asked: AT - skew, at: AT, until: AT + 72 * HOUR, who };
    await w.keep("/pos/1", meta);
    const headers = { [META_HEADER]: encodeURIComponent(JSON.stringify({ address: "/pos/1", kind: "till", label: "Caja", saved: "lunes 28 de diciembre a las 21:40", delivered: 0, files: [], ...meta })) };
    await (await w.caches.open(COPIES)).put(new Request(`${ORIGIN}/pos/1`, { headers }), new Response(`<head><script>window.__huertaCopy=${JSON.stringify({ address: "/pos/1", label: "a < b", ...meta }).replaceAll("<", "\\u003c")};document.currentScript.remove()</script>`, { headers }));
    const said = await text(await w.get(`/pos/1${answer}`));
    const json = /window\.__huertaCopy=(\{.*?\});document/.exec(said)?.[1];
    const copy = json === undefined ? null : (JSON.parse(json) as CopyMeta);
    return { said, copy, state: copy ? `skew ${copy.skew / HOUR}` : said.includes("¿Qué hora es?") ? "ask" : /está mal|dice que es|demasiado viejos|ha cambiado/.exec(said)?.[0] };
  }

  it.each([
    // Hours wrong at storing, hours since, put right without a network -> what happens.
    [0, 1, true, "skew 0"],
    [0, 71, true, "skew 0"],
    [0, 73, true, "dice que es"],
    // Behind.
    [-5, 1, true, "ask"],
    [-5, 1, false, "skew 5"], // reads earlier than the copy: as wrong as before
    [-5, 10, false, "ask"],
    [-80, 5, true, "ask"],
    [-80, 5, false, "skew 80"],
    [-80, 85, false, "ask"], // reads as five hours after: only a person can tell it from the line above but one
    [-80, 73, true, "dice que es"],
    [-80, 75, false, "está mal"],
    // Ahead.
    [5, 1, true, "skew 0"],
    [5, 1, false, "ask"],
    [5, 6, true, "ask"],
    [80, 1, true, "skew 0"],
    [80, 1, false, "skew -80"],
    [80, 71, true, "skew 0"],
    [80, 73, true, "dice que es"],
    [80, 73, false, "dice que es"],
    // A few minutes are nobody's business.
    [0.05, 1, true, "skew -0.05"],
  ])("%d h wrong, %d h later, corrected: %s -> %s", async (wrong, after, corrected, expected) => {
    expect((await openAt(wrong, after, corrected)).state).toBe(expected);
  });

  it.each([
    [-80, 5, true, "bien", "skew 0"],
    [-80, 85, false, "vieja", "demasiado viejos"],
    [-5, 10, false, "mal", "skew 5"],
    [5, 1, false, "mal", "skew -5"],
    [5, 6, true, "bien", "skew 0"],
    // Somebody asks for what is not on offer: too old is too old.
    [-80, 85, false, "mal", "ask"],
    [0, 73, true, "bien", "dice que es"],
    [-80, 73, true, "bien", "dice que es"],
  ])("%d h wrong, %d h later, corrected: %s, the answer «%s» -> %s", async (wrong, after, corrected, answer, expected) => {
    expect((await openAt(wrong, after, corrected, `?reloj=${answer}`)).state).toBe(expected);
  });

  it("the question names both times and offers the opening only of what is not too old", async () => {
    const { said } = await openAt(-80, 85, false);
    expect(said).toContain('<a href="/pos/1?reloj=bien"><b>martes, 29 de diciembre de 2026, 2:40</b>');
    expect(said).toContain('<a href="/pos/1?reloj=vieja"><b>viernes, 1 de enero de 2027, 10:40</b>');
    expect((await openAt(5, 1, false)).said).toContain('<a href="/pos/1?reloj=mal">');
  });

  it("once put right the page drops the difference, knows how far the clock was moved, and leaves the address as it was", async () => {
    const { said, copy } = await openAt(80, 1, true);
    expect(copy).toMatchObject({ skew: 0, asked: AT, at: AT, moved: { by: -80 * HOUR, from: AT + 80 * HOUR }, label: "a < b" });
    expect(said).toContain('history.replaceState(null,"","/pos/1");');
    expect(said).toContain("a \\u003c b");
  });

  it("no text shows a time that is not the tablet's, nor the same date as too old", async () => {
    for (const [wrong, after, corrected] of [[-80, 73, true], [80, 73, true], [-80, 75, false]] as const) {
      const { said } = await openAt(wrong, after, corrected);
      expect(said).toContain(new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid", dateStyle: "full", timeStyle: "short" }));
      if (said.includes("demasiado viejos")) expect(Date.now()).toBeGreaterThanOrEqual(AT + 72 * HOUR);
    }
  });

  it("the owner's is not opened by a changed clock, and does not say that a right clock is wrong", async () => {
    expect((await openAt(5, 1, true, "", "owner")).state).toBe("ha cambiado");
    expect((await openAt(-80, 5, true, "?reloj=bien", "owner")).said).toContain("se ha borrado");
    expect((await openAt(-5, 1, false, "", "owner")).state).toBe("skew 5");
  });
});

describe("after going back to an older release", () => {
  const app = { "content-type": "text/html; charset=utf-8", [APP_SIGN.header]: `${APP_SIGN.holds}, camera=(self)` };
  const left = (w: ReturnType<typeof worker>) => w.caches.all.has(COPIES);

  it("its first page with a network ends the copies and the worker: what is noted on it could not be added to them", async () => {
    const w = worker(async () => new Response("old release", { headers: app }));
    await w.keep("/pos/1");
    expect(await text(await w.get("/pos/1"))).toBe("old release");
    expect(left(w)).toBe(false);
    expect(w.registration.unregister).toHaveBeenCalled();
  });

  it("also when it answers after the copy has been opened", async () => {
    const w = worker(() => new Promise((resolve) => setTimeout(() => resolve(new Response("old release", { headers: app })), 12_000)));
    await w.keep("/pos/1");
    const answer = w.get("/pos/1").then((r) => r!.text());
    await vi.advanceTimersByTimeAsync(PAGE_TIMEOUT_MS + 1);
    expect(left(w)).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await answer).toBe("copy 1");
    expect(left(w)).toBe(false);
    expect(w.registration.unregister).toHaveBeenCalled();
  });

  it.each([
    ["this release", new Response("page", { headers: { ...app, [RELEASE_HEADER]: "1" } })],
    ["the page of a Wi-Fi that wants a log-in", new Response("log in", { headers: { "content-type": "text/html" } })],
    ["a fault of the server", new Response("broken", { status: 500, headers: app })],
    ["the way to the PIN", redirected()],
  ])("%s deletes nothing", async (_, answer) => {
    const w = worker(async () => answer);
    await w.keep("/pos/1");
    await w.get("/pos/1");
    expect(left(w)).toBe(true);
    expect(w.registration.unregister).not.toHaveBeenCalled();
  });

  it("this release says on every address that it knows of copies, and which app it is", async () => {
    const [{ source, headers }] = await nextConfig.headers!();
    expect(source).toBe("/:path*");
    expect(headers).toContainEqual({ key: RELEASE_HEADER, value: "1" });
    expect(headers.find((h) => h.key.toLowerCase() === APP_SIGN.header)?.value).toContain(APP_SIGN.holds);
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
    await w.keep("/pos/2", { until: NOW, who: "owner" });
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

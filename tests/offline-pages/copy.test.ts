import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { CopyMark } from "@/components/offline/CopyMark";
import { copyOf, filesOf, filesOfStyle, forgetCopies, keepShownPictures, keepsCopies, makeRoom, noteShopTablet, PICTURES_LIMIT, pictureSource, renewCopy, setKeeping, startWorker, stopOffline, timeOfDrawing, withMeta } from "@/lib/offline-pages/copy";
import { endOf, markOf, type CopyMark as Mark, type PageMark } from "@/lib/offline-pages/mark";
import { keepOrder, keptOrder } from "@/lib/offline-pages/order-kept";
import { ageText, fromAnotherDay } from "@/lib/offline-pages/words";
import { deliveredAfter, deliveredSoFar, keepDelivered, KEPT_EVENTS_KEY } from "@/lib/offline-pages/delivered-kept";
import { COPIES, META_HEADER, PICTURES, type CopyMeta } from "@/lib/offline-pages/worker";
import type { StoredEntry } from "@/lib/offline/outbox-store";
import { fakeBrowser, ORIGIN, redirected } from "./browser";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-28T20:40:00Z"); // 21:40 in Madrid
const till = (more: Partial<PageMark> = {}): PageMark => ({ kind: "till", who: "staff-1", label: "Caja L'Horta", at: NOW, sessionEnds: NOW + 500 * HOUR, ...more });
const compra = (more: Partial<PageMark> = {}): PageMark => ({ kind: "purchase", who: "owner", label: "Compra", at: NOW, sessionEnds: NOW + 12 * HOUR, ...more });

const page = (mark: Mark | null, version = "a") =>
  `<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/chunks/${version}.css?dpl=1&amp;x=2"/></head><body>${version}<script>self.__next_f.push([1,"[\\"/_next/static/chunks/${version}.js\\"]"])</script>${mark === null ? "" : renderToStaticMarkup(createElement(CopyMark, { mark }))}</body></html>`;
const html = (text: string, status = 200) => new Response(text, { status, headers: { "content-type": "text/html" } });

let pages: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let browser: ReturnType<typeof fakeBrowser>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW + 2_000 });
  pages = {};
  asked = [];
  browser = fakeBrowser((path) => {
    asked.push(path);
    if (pages[path]) return pages[path]();
    if (path.startsWith("/p/")) return new Response("picture", { headers: { "content-type": "image/webp" } });
    if (path.startsWith("/_next/static/")) return new Response(path.includes(".css") ? "@font-face{src:url(../media/f.woff2)}" : "code");
    return html("no", 404);
  });
  for (const name of ["caches", "localStorage", "navigator", "fetch", "window"] as const) vi.stubGlobal(name, browser[name]);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  setKeeping(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const names = () => [...browser.caches.all.keys()];
const items = () => [...(browser.caches.all.get(COPIES)?.items ?? new Map()).keys()].map((url: string) => url.replace(ORIGIN, "")).sort();
const addresses = () => items().filter((path) => !path.startsWith("/_next/"));
async function stored(address: string): Promise<{ text: string; meta: CopyMeta }> {
  const { request, response } = browser.caches.all.get(COPIES)!.items.get(ORIGIN + address)!;
  expect(response.headers.get(META_HEADER)).toBe(request.headers.get(META_HEADER));
  return { text: await response.clone().text(), meta: JSON.parse(decodeURIComponent(request.headers.get(META_HEADER)!)) as CopyMeta };
}

describe("what may be kept", () => {
  it("keeps a page with the server's mark, with every file it names and the fonts of its style sheets", async () => {
    pages["/pos/1"] = () => html(page(till()));
    expect(await renewCopy("/pos/1")).toBe("kept");
    expect(items()).toEqual(["/_next/static/chunks/a.css?dpl=1&x=2", "/_next/static/chunks/a.js", "/_next/static/media/f.woff2", "/pos/1"]);
    const { text, meta } = await stored("/pos/1");
    expect(meta).toMatchObject({ label: "Caja L'Horta", at: NOW, skew: -2_000, until: NOW + 72 * HOUR, saved: "lunes 28 de diciembre a las 21:40" });
    expect(text).toContain("<head><script>window.__huertaCopy={");
  });

  it.each([
    ["the PIN screen behind a redirect", () => redirected(), "login"],
    ["a page without the mark (an error, a till without products)", () => html(page(null)), "failed"],
    ["an error with the mark", () => html(page(till()), 500), "failed"],
    ["no answer", () => Promise.reject(new TypeError("network")), "failed"],
    ["a mark it cannot read", () => html(page(null).replace("</body>", `<div hidden="" data-huerta-copy="%7B%7D"></div>`)), "failed"],
  ])("never %s; what was there stays", async (_, answer, result) => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    const before = items();
    pages["/pos/1"] = answer;
    expect(await renewCopy("/pos/1")).toBe(result);
    expect(items()).toEqual(expect.arrayContaining(before));
    expect((await stored("/pos/1")).text).toContain("<body>a");
  });

  it("a page whose file does not come is not kept, and the older one stays whole", async () => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    const before = items();
    pages["/pos/1"] = () => html(page(till(), "b"));
    pages["/_next/static/chunks/b.js"] = () => html("gone", 404);
    expect(await renewCopy("/pos/1")).toBe("failed");
    expect(items()).toEqual(expect.arrayContaining(before));
    expect((await stored("/pos/1")).text).toContain("<body>a");
  });

  it("a new version takes the older one's place, files and all", async () => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    pages["/pos/1"] = () => html(page(till(), "b"));
    expect(await renewCopy("/pos/1")).toBe("kept");
    expect((await stored("/pos/1")).text).toContain("<body>b");
    expect(items()).toEqual(["/_next/static/chunks/b.css?dpl=1&x=2", "/_next/static/chunks/b.js", "/_next/static/media/f.woff2", "/pos/1"]);
  });

  it("what has not changed is not written again: only the page itself", async () => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    browser.caches.written.length = 0;
    await renewCopy("/pos/1");
    expect(browser.caches.written).toEqual(["/pos/1"]);
    // Another page of the same version shares the files.
    pages["/pos/2"] = () => html(page(till()));
    await renewCopy("/pos/2");
    expect(browser.caches.written).toEqual(["/pos/1", "/pos/2"]);
  });

  it("without room the pictures go first, and only then everything, for half an hour", async () => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    await keepShownPictures([ORIGIN + "/p/a.webp", ORIGIN + "/p/b.webp"], new Set(["/p/a.webp", "/p/b.webp"]));
    expect(browser.caches.all.get(PICTURES)!.items.size).toBe(2);
    pages["/pos/1"] = () => html(page(till(), "b"));
    browser.caches.room = 2; // three new things
    expect(await renewCopy("/pos/1")).toBe("kept");
    expect(names()).toEqual([COPIES]);

    pages["/pos/1"] = () => html(page(till(), "c"));
    browser.caches.room = 1;
    expect(await renewCopy("/pos/1")).toBe("failed");
    expect(names()).toEqual([]);
    browser.caches.room = Infinity;
    expect(await renewCopy("/pos/1")).toBe("failed");
    vi.setSystemTime(Date.now() + HOUR);
    expect(await renewCopy("/pos/1")).toBe("kept");
  });

  it("a sale that finds no room gets it", async () => {
    expect(await makeRoom()).toBe(false);
    vi.setSystemTime(Date.now() + HOUR);
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    expect(await makeRoom()).toBe(true);
    expect(names()).toEqual([]);
    vi.setSystemTime(Date.now() + HOUR);
  });

  it("a page it cannot read goes, with files nobody needs", async () => {
    const cache = await browser.caches.open(COPIES);
    await cache.put("/pos/9", new Response("?", { headers: { [META_HEADER]: "%7B" } }));
    await cache.put("/_next/static/chunks/left.js", new Response("?"));
    pages["/pos/1"] = () => html(page(till()));
    expect(await renewCopy("/pos/1")).toBe("kept");
    expect(addresses()).toEqual(["/pos/1"]);
    expect(items()).not.toContain("/_next/static/chunks/left.js");
  });

  it("a page of a version that did not say its files goes: they would be taken from under it", async () => {
    const cache = await browser.caches.open(COPIES);
    const old = encodeURIComponent(JSON.stringify({ address: "/pos/2", kind: "till", who: "staff-1", label: "", at: NOW, saved: "", skew: 0, until: NOW + HOUR }));
    await cache.put(new Request(`${ORIGIN}/pos/2`, { headers: { [META_HEADER]: old } }), new Response("old", { headers: { [META_HEADER]: old } }));
    pages["/pos/1"] = () => html(page(till()));
    expect(await renewCopy("/pos/1")).toBe("kept");
    expect(addresses()).toEqual(["/pos/1"]);
  });

  it("three days of Compra at most, the newest", async () => {
    for (const [i, address] of ["/admin/compra?dia=1", "/admin/compra?dia=2", "/admin/compra?dia=3", "/admin/compra"].entries()) {
      pages[address] = () => html(page(compra({ at: NOW + i })));
      await renewCopy(address);
    }
    expect(addresses()).toEqual(["/admin/compra", "/admin/compra?dia=2", "/admin/compra?dia=3"]);
  });
});

describe("who may see it", () => {
  it("the staff's till removes what the owner left, and nothing of anybody survives forgetCopies()", async () => {
    pages["/admin/compra"] = () => html(page(compra()));
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/admin/compra");
    await renewCopy("/pos/1");
    expect(addresses()).toEqual(["/pos/1"]);
    browser.caches.all.set("somebody-else", (await browser.caches.open("x")));
    await forgetCopies();
    expect(names()).toEqual(expect.not.arrayContaining([COPIES]));
    expect(names()).toContain("somebody-else");
  });

  it("a copy that was being made while somebody left is dropped", async () => {
    pages["/admin/compra"] = async () => {
      await forgetCopies(); // "Salir" in another tab
      return html(page(compra()));
    };
    expect(await renewCopy("/admin/compra")).toBe("failed");
    expect(addresses()).toEqual([]);
  });

  it("Compra opens for a day on the owner's phone, and on a shop's tablet no longer than his session", async () => {
    expect(endOf(compra(), false)).toBe(NOW + 24 * HOUR);
    expect(endOf(compra(), true)).toBe(NOW + 12 * HOUR);
    // His tills too, on any device: with the network they would ask for the PIN.
    expect(endOf(till({ who: "owner", sessionEnds: NOW + 12 * HOUR }), true)).toBe(NOW + 12 * HOUR);
    expect(endOf(till({ who: "owner", sessionEnds: NOW + 12 * HOUR }), false)).toBe(NOW + 12 * HOUR);
    expect(endOf(till({ sessionEnds: NOW + HOUR }), true)).toBe(NOW + 72 * HOUR);
    pages["/admin/compra"] = () => html(page(compra()));
    await renewCopy("/admin/compra");
    expect((await stored("/admin/compra")).meta.until).toBe(NOW + 24 * HOUR);
    noteShopTablet();
    await renewCopy("/admin/compra");
    expect((await stored("/admin/compra")).meta.until).toBe(NOW + 12 * HOUR);
  });
});

describe("the switch", () => {
  it("off, as the server draws it: no copies, no worker, no kept order", async () => {
    await startWorker();
    pages["/admin/compra"] = () => html(page(compra()));
    await renewCopy("/admin/compra");
    keepOrder("2026-12-29", ORDER);
    pages["/admin/compra"] = () => html(page("off"));
    expect(await renewCopy("/admin/compra")).toBe("off");
    expect(names()).toEqual([]);
    expect(await browser.navigator.serviceWorker.getRegistrations()).toEqual([]);
    expect(keptOrder("2026-12-29")).toBeNull();
    expect(keepsCopies()).toBe(false);
  });

  it("a browser without service workers does nothing and fails nowhere", async () => {
    vi.stubGlobal("navigator", {});
    await startWorker();
    await stopOffline();
    expect(await renewCopy("/pos/1")).toBe("failed");
    expect(asked).toEqual([]);
  });
});

const ORDER = { market_day: "2026-12-29", budget: null, budget_set: false, last_budget: null, last_budget_day: null, updated_at: "2026-12-29T03:50:00Z", lines: [{ product_id: "3f0e8c1e-7d1b-4c7e-9a53-0d5a3c1b2a10", crates: 4, calculated: 2, written_at: "2026-12-29T03:50:00Z" }] };

describe("opened from a copy", () => {
  const meta: CopyMeta = { address: "/pos/1", kind: "till", who: "staff-1", label: "</script>", at: NOW, saved: "", skew: 90 * 60_000, until: NOW + HOUR, asked: NOW, delivered: 0, files: [] };

  it("knows it for the data of that copy only", () => {
    expect(copyOf("2026-12-28T20:40:00.000Z")).toBeNull();
    browser.window.__huertaCopy = meta;
    expect(copyOf("2026-12-28T20:40:00.000Z")).toBe(meta);
    // Read since, in the same tab.
    expect(copyOf("2026-12-28T20:40:30.000Z")).toBeNull();
  });

  it("a till's clock is not set back to when the copy was drawn, and keeps what was known of the tablet's", () => {
    expect(timeOfDrawing("2026-12-28T20:40:00.000Z")).toBe("2026-12-28T20:40:00.000Z");
    browser.window.__huertaCopy = meta;
    vi.setSystemTime(NOW + 7 * HOUR);
    expect(timeOfDrawing("2026-12-28T20:40:00.000Z")).toBe(new Date(NOW + 8.5 * HOUR).toISOString());
  });

  it("cannot be broken by a name", () => {
    expect(withMeta("<head lang=es></head>", meta)).not.toContain("</script>\"");
    expect(markOf(page(till({ label: `"'<>&` })))).toMatchObject({ label: `"'<>&` });
  });

  it("shows what the server answered after the copy was made", () => {
    keepOrder("2026-12-29", ORDER);
    expect(keptOrder("2026-12-29")?.lines[0].crates).toBe(4);
    expect(keptOrder("2026-12-29")).toBe(keptOrder("2026-12-29"));
    for (const day of ["2026-12-30", "2026-12-31", "2027-01-01"]) keepOrder(day, ORDER);
    expect(keptOrder("2026-12-29")).toBeNull();
  });
});

describe("words and lists", () => {
  it("says the age by the days of Madrid", () => {
    expect(ageText(NOW, NOW + HOUR)).toBe("de hoy a las 21:40");
    expect(ageText(NOW, NOW + 7 * HOUR)).toBe("de ayer a las 21:40");
    expect(ageText(NOW, NOW + 50 * HOUR)).toBe("del lunes 28 de diciembre a las 21:40");
    expect([fromAnotherDay(NOW, NOW + 2 * HOUR), fromAnotherDay(NOW, NOW + 3 * HOUR)]).toEqual([false, true]);
  });

  it("finds each file once", () => {
    expect(filesOf(`"/_next/static/a.js" '/_next/static/a.js' \\"/_next/static/b.css\\" url(/_next/static/c.woff2) /_next/image?url=x`)).toEqual(["/_next/static/a.js", "/_next/static/b.css", "/_next/static/c.woff2"]);
    expect(filesOfStyle(`url(data:font) url("../media/a.woff2") url(https://else.where/x)`, "/_next/static/chunks/a.css")).toEqual(["/_next/static/media/a.woff2"]);
  });
});

describe("what was delivered after the copy was made", () => {
  const entry = (n: number, shop_id: 1 | 2 = 1): StoredEntry => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    seq: n,
    state: "pending",
    event: { event_id: `00000000-0000-4000-8000-00000000000${n}`, shop_id, day: "2026-12-28", occurred_at: "2026-12-28T20:00:00.000Z", kind: "cash_movement", payload: { direction: "out", reason: "supplier", amount: 60 } } as StoredEntry["event"],
    label: { title: "Dinero", detail: "proveedor" },
    attempts: 0,
  });
  const ids = (no: number) => deliveredAfter(no).map((k) => k.entry.seq);

  it("stays until a page asked for after it is stored, whatever the clock does", async () => {
    pages["/pos/1"] = () => html(page(till()));
    keepDelivered(entry(1), null);
    // Delivered while the page is on its way: it may or may not be in it.
    pages["/pos/1"] = () => {
      keepDelivered(entry(2), null);
      return html(page(till()));
    };
    vi.setSystemTime(NOW - 5 * HOUR);
    expect(await renewCopy("/pos/1")).toBe("kept");
    const { delivered } = (await stored("/pos/1")).meta;
    expect([delivered, ids(delivered), ids(0)]).toEqual([1, [2], [2]]);
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    expect(ids(0)).toEqual([]);
    expect(deliveredSoFar()).toBe(2);
  });

  it("is kept once, and another shop's stays with that shop's page", async () => {
    keepDelivered(entry(1), null);
    keepDelivered(entry(1), null);
    keepDelivered(entry(2, 2), null);
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    expect(ids(0)).toEqual([2]);
  });

  it("one that this version cannot read is left out alone, and a damaged list starts anew with the copies", async () => {
    keepDelivered(entry(1), null);
    const kept = JSON.parse(browser.localStorage.getItem(KEPT_EVENTS_KEY)!) as { last: number; list: unknown[] };
    browser.localStorage.setItem(KEPT_EVENTS_KEY, JSON.stringify({ last: 2, list: [...kept.list, { no: 2, entry: { ...entry(2), state: "of a later version" }, result: null }] }));
    expect([ids(0), deliveredSoFar()]).toEqual([[1], 2]);

    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    browser.localStorage.setItem(KEPT_EVENTS_KEY, "{");
    expect(ids(0)).toEqual([]);
    expect(await renewCopy("/pos/1")).toBe("failed");
    expect(names()).toEqual([]);
    expect(await renewCopy("/pos/1")).toBe("kept");
  });

  it("goes with the copies, and says so when there is no room for it", async () => {
    keepDelivered(entry(1), null);
    await forgetCopies();
    expect(browser.localStorage.getItem(KEPT_EVENTS_KEY)).toBeNull();
    vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem: () => { throw new DOMException("", "QuotaExceededError"); } } });
    expect(keepDelivered(entry(1), null)).toBe(false);
  });
});

describe("the pictures", () => {
  const shown = (...paths: string[]) => paths.map((path) => ORIGIN + path);

  it("keeps those shown, each once, and removes a product's that is gone", async () => {
    const products = new Set(["/p/a.webp", "https://x.supabase.co/b.webp"]);
    const optimised = "/_next/image?url=https%3A%2F%2Fx.supabase.co%2Fb.webp&w=384&q=75";
    pages["/p/a.webp"] = pages[optimised] = () => new Response("x".repeat(1000), { headers: { "content-type": "image/webp" } });
    await keepShownPictures([...shown("/p/a.webp", optimised), "https://x.supabase.co/b.webp", ...shown("/elsewhere.png")], products);
    const there = () => [...browser.caches.all.get(PICTURES)!.items.keys()].map((url) => url.replace(ORIGIN, ""));
    expect(there()).toEqual(["/p/a.webp", optimised]);
    expect(pictureSource(ORIGIN + optimised)).toBe("https://x.supabase.co/b.webp");
    browser.caches.written.length = 0;
    await keepShownPictures(shown("/p/a.webp"), products);
    expect(browser.caches.written).toEqual([]);
    await keepShownPictures([], new Set(["/p/a.webp"]));
    expect(there()).toEqual(["/p/a.webp"]);
  });

  it("stops at its limit, and keeps none while the switch is off", async () => {
    pages["/p/a.webp"] = pages["/p/b.webp"] = () => new Response(new Uint8Array(PICTURES_LIMIT * 0.6), { headers: { "content-type": "image/webp" } });
    const products = new Set(["/p/a.webp", "/p/b.webp"]);
    setKeeping(false);
    await keepShownPictures(shown("/p/a.webp"), products);
    expect(names()).toEqual([]);
    setKeeping(true);
    await keepShownPictures(shown("/p/a.webp", "/p/b.webp"), products);
    expect(browser.caches.all.get(PICTURES)!.items.size).toBe(1);
  });
});

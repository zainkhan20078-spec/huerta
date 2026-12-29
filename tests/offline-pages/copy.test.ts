import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { CopyMark } from "@/components/offline/CopyMark";
import { copyOf, filesOf, filesOfStyle, forgetCopies, noteShopTablet, renewCopy, startWorker, stopOffline, timeOfDrawing, withMeta } from "@/lib/offline-pages/copy";
import { endOf, markOf, type CopyMark as Mark, type PageMark } from "@/lib/offline-pages/mark";
import { keepOrder, keptOrder } from "@/lib/offline-pages/order-kept";
import { ageText, fromAnotherDay } from "@/lib/offline-pages/words";
import { COPY_PREFIX, META_HEADER, type CopyMeta } from "@/lib/offline-pages/worker";
import { fakeBrowser, redirected } from "./browser";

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
    if (path.startsWith("/_next/static/")) return new Response(path.includes(".css") ? "@font-face{src:url(../media/f.woff2)}" : "code");
    return html("no", 404);
  });
  for (const name of ["caches", "localStorage", "navigator", "fetch", "window"] as const) vi.stubGlobal(name, browser[name]);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const names = () => [...browser.caches.all.keys()];
const addresses = () => names().map((name) => name.split("|")[1]).sort();
async function stored(address: string): Promise<{ text: string; meta: CopyMeta }> {
  const name = names().find((n) => n.split("|")[1] === address)!;
  const response = (await (await browser.caches.open(name)).match(address))!;
  return { text: await response.text(), meta: JSON.parse(decodeURIComponent(response.headers.get(META_HEADER)!)) as CopyMeta };
}

describe("what may be kept", () => {
  it("keeps a page with the server's mark, with every file it names and the fonts of its style sheets", async () => {
    pages["/pos/1"] = () => html(page(till()));
    expect(await renewCopy("/pos/1")).toBe("kept");
    const cache = [...browser.caches.all.values()][0];
    expect([...cache.items.keys()].map((url) => url.replace("http://shop.test", "")).sort()).toEqual(["/_next/static/chunks/a.css?dpl=1&x=2", "/_next/static/chunks/a.js", "/_next/static/media/f.woff2", "/pos/1"]);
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
    const before = names();
    pages["/pos/1"] = answer;
    expect(await renewCopy("/pos/1")).toBe(result);
    expect(names()).toEqual(before);
  });

  it("a page whose file does not come is not kept, and the older one stays whole", async () => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    const before = names();
    pages["/pos/1"] = () => html(page(till(), "b"));
    pages["/_next/static/chunks/b.js"] = () => html("gone", 404);
    expect(await renewCopy("/pos/1")).toBe("failed");
    expect(names()).toEqual(before);
  });

  it("a new version takes the older one's place, files and all", async () => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    pages["/pos/1"] = () => html(page(till(), "b"));
    expect(await renewCopy("/pos/1")).toBe("kept");
    expect(names()).toHaveLength(1);
    expect((await stored("/pos/1")).text).toContain("<body>b");
    expect(await browser.caches.match("/_next/static/chunks/a.js")).toBeUndefined();
  });

  it("without room every copy goes: the sales need it more", async () => {
    pages["/pos/1"] = () => html(page(till()));
    await renewCopy("/pos/1");
    browser.caches.room = 1;
    pages["/pos/1"] = () => html(page(till(), "b"));
    expect(await renewCopy("/pos/1")).toBe("failed");
    expect(names()).toEqual([]);
  });

  it("a copy it cannot read goes, and stands in nobody's way", async () => {
    await (await browser.caches.open(`${COPY_PREFIX}/pos/9|1`)).put("/pos/9", new Response("?", { headers: { [META_HEADER]: "%7B" } }));
    await browser.caches.open(`${COPY_PREFIX}/pos/1|0`); // a tab that was closed half-way
    pages["/pos/1"] = () => html(page(till()));
    expect(await renewCopy("/pos/1")).toBe("kept");
    expect(addresses()).toEqual(["/pos/1"]);
    expect(names()).toHaveLength(1);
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
    expect(names().filter((n) => n.startsWith(COPY_PREFIX))).toEqual([]);
    expect(names()).toContain("somebody-else");
  });

  it("a copy that was being made while somebody left is dropped", async () => {
    pages["/admin/compra"] = async () => {
      await forgetCopies(); // "Salir" in another tab
      return html(page(compra()));
    };
    expect(await renewCopy("/admin/compra")).toBe("failed");
    expect(names()).toEqual([]);
  });

  it("Compra opens for a day on the owner's phone, and on a shop's tablet no longer than his session", async () => {
    expect(endOf(compra(), false)).toBe(NOW + 24 * HOUR);
    expect(endOf(compra(), true)).toBe(NOW + 12 * HOUR);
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
  const meta: CopyMeta = { address: "/pos/1", kind: "till", who: "staff-1", label: "</script>", at: NOW, saved: "", skew: 90 * 60_000, until: NOW + HOUR };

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

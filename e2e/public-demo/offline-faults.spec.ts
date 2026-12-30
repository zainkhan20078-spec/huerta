import path from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { correctedTime } from "@/lib/closing/clock";
import { DEAF_MS, openClosing, typeAmount } from "../support/closing";
import { expect, test } from "../support/fixtures";
import { enterPin } from "../support/login";
import { showAllProducts, ticket, weighAndTap } from "../support/till";
import { Gate, GATE_URL, settableClock } from "./gate";

/** What an attacker found in "Abrir sin red" (specs/OFFLINE.md): each of these was wrong once. */

test.use({ baseURL: GATE_URL });
test.setTimeout(150_000);

let gate: Gate;
test.beforeEach(async () => {
  gate = new Gate();
  await gate.open();
});
test.afterEach(() => gate.close());

const shots = process.env.OFFLINE_SHOTS;
const shoot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
const line = (page: Page) => page.getByText(/^Sin red\. Datos /);
/** The pages that open without a network, however they are stored. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const found: string[] = [];
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) if (/^\/(pos|admin)\//.test(new URL(request.url).pathname)) found.push(new URL(request.url).pathname);
    return found.sort();
  });
const waitKept = (page: Page, address: string) => expect.poll(() => kept(page), { timeout: 40_000 }).toContain(address);
const events = () => gate.count("POST /api/pos/events 200");

async function openTill(page: Page, shop = 1): Promise<void> {
  await page.goto(`/login?next=/pos/${shop}`);
  await page.getByRole("button", { name: "Entrar con el PIN 5678" }).click();
  await expect(page.locator("[data-till]")).toBeVisible();
  await waitKept(page, `/pos/${shop}`);
}
async function openOwner(page: Page, screen: string): Promise<void> {
  await page.goto(`/login?next=${screen}`);
  await enterPin(page, "1234");
  await expect(page).toHaveURL(new RegExp(`${screen}$`));
}
/** The page cannot be stored again, but everything else goes on: what was delivered is newer than the copy. */
const freeze = () => {
  gate.block = /^\/pos\/\d$/;
};

test("money noted after the copy was made is still there without a network, and counts once", async ({ page }) => {
  await openTill(page);
  freeze();
  const money = page.getByRole("dialog", { name: "Dinero" });
  const door = async () => {
    await page.getByRole("button", { name: "Dinero", exact: true }).click();
    await expect(money).toBeVisible();
  };
  await door();
  await typeAmount(page, "60");
  await money.getByRole("button", { name: /^Apuntar 60,00/ }).click();
  await expect.poll(events, { timeout: 30_000 }).toBe(1);
  await page.waitForTimeout(9_000); // a poll has it, and the tablet has forgotten it

  gate.set("shut");
  await page.reload();
  await expect(line(page)).toBeVisible();
  await door();
  await expect(money.getByText("−60,00 €")).toHaveCount(1);
  await expect(money.getByText("Hoy no se ha sacado ni metido dinero.")).toBeHidden();
  await shoot(page, "money-kept");
  await page.keyboard.press("Escape");

  gate.block = null;
  gate.set("open");
  await expect(line(page)).toBeHidden({ timeout: 40_000 });
  await door();
  await expect(money.getByText("−60,00 €")).toHaveCount(1);
  await page.keyboard.press("Escape");
  // From a copy that has it already: still once.
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("huerta.copy-events") ?? '{"list":[]}').list.length), { timeout: 40_000 }).toBe(0);
  gate.set("shut");
  await page.reload();
  await expect(line(page)).toBeVisible();
  await door();
  await expect(money.getByText("−60,00 €")).toHaveCount(1);
  expect(events()).toBe(1);
});

test("an evening closed after the copy was made stays closed", async ({ page }) => {
  await openTill(page);
  freeze();
  await openClosing(page);
  await page.getByRole("button", { name: "Terminar", exact: true }).click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: "Terminar así" }).click();
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await expect.poll(events, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(9_000);
  gate.set("shut");
  await page.reload();
  await expect(line(page)).toBeVisible();
  await openClosing(page);
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await shoot(page, "closed-stays-closed");
});

test("packaged goods without a network: three with an offer and one thrown away arrive once, in units", async ({ page }) => {
  await openTill(page);
  const inventory = async () => (await (await page.request.get("/api/pos/inventory?v=2&shop=1")).json()) as { products: { id: string; name: string; offer_units: number | null; offer_price: number | null; unit_price: number | null }[]; inventory: { shop_id: number; product_id: string; remaining_units?: number }[] };
  const before = await inventory();
  const cola = before.products.find((p) => p.offer_units === 2)!;
  const unitsOf = (data: typeof before) => data.inventory.find((r) => r.shop_id === 1 && r.product_id === cola.id)!.remaining_units!;
  gate.set("shut");
  await page.reload();
  await expect(line(page)).toBeVisible();
  await page.getByRole("radiogroup", { name: "Categoría" }).getByRole("radio", { name: "Envasados" }).click();
  const tile = page.locator("[data-till] button[data-initial]").filter({ hasText: cola.name });
  for (let i = 0; i < 3; i += 1) await tile.click();
  const cents = Math.round((cola.offer_price! + cola.unit_price!) * 100);
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(page).getByText(/^Cobrado /)).toContainText((cents / 100).toFixed(2).replace(".", ","));

  await page.getByRole("radio", { name: "Merma" }).click();
  await tile.click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("dialog").getByRole("button", { name: /^Apuntar 1 / }).click();
  await page.waitForTimeout(11_000); // the ten seconds of "Deshacer"
  await page.reload();
  await expect(line(page)).toBeVisible();
  gate.set("open");
  await expect.poll(() => gate.count("POST /api/pos/sales 200"), { timeout: 40_000 }).toBe(1);
  await expect.poll(events, { timeout: 40_000 }).toBe(1);
  await expect.poll(async () => unitsOf(await inventory())).toBe(unitsOf(before) - 4);
  expect([gate.count("POST /api/pos/sales 200"), events()]).toEqual([1, 1]);
});

/** Makes what is stored `ms` older, for the page and for the worker: moves the difference between the two clocks. */
const age = (page: Page, ms: number) =>
  page.evaluate(async (ms) => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const answer = await cache.match(request);
        const raw = answer?.headers.get("x-huerta-copy");
        if (!answer || !raw) continue;
        const meta = JSON.parse(decodeURIComponent(raw)) as { skew: number };
        const headers = { "content-type": "text/html; charset=utf-8", "x-huerta-copy": encodeURIComponent(JSON.stringify({ ...meta, skew: meta.skew + ms })) };
        const html = (await answer.text()).replace(`"skew":${meta.skew},`, `"skew":${meta.skew + ms},`);
        await cache.put(new Request(request.url, { headers }), new Response(html, { headers }));
      }
    }
  }, ms);

test("on a shop's tablet the owner's list and his tills end with his session", async ({ page, context }) => {
  await openTill(page);
  await openOwner(page, "/admin/compra");
  await waitKept(page, "/admin/compra");
  await page.goto("/pos/2");
  await waitKept(page, "/pos/2");
  await context.clearCookies();
  gate.set("shut");
  await age(page, 13 * 3_600_000);
  for (const address of ["/pos/2", "/admin/compra"]) {
    await page.goto(address);
    await expect(page.getByRole("heading", { name: "Sin red", exact: true })).toBeVisible();
    await expect(line(page)).toBeHidden();
  }
});

test("what has ended is deleted when any page is opened: a clock set back does not bring it back", async ({ page, context }) => {
  await openTill(page);
  await openOwner(page, "/admin/compra");
  await waitKept(page, "/admin/compra");
  await context.clearCookies();
  await age(page, 25 * 3_600_000);
  await page.goto("/"); // with a network
  await expect.poll(() => kept(page)).toEqual([]);
  await age(page, -24 * 3_600_000);
  gate.set("shut");
  await page.goto("/admin/compra");
  await expect(page.getByText("Esta página necesita red.")).toBeVisible();
});

/** For somebody who sets the tablet's clock: to so many hours from the right time. Before the first page. */
async function clockOf(page: Page, context: BrowserContext): Promise<(hours: number) => Promise<void>> {
  gate.clock = true;
  await context.addInitScript(settableClock);
  return async (hours) => {
    await page.evaluate(async (ms) => {
      localStorage.setItem("test.clock", String(ms));
      window.postMessage({ testClock: ms });
      (await navigator.serviceWorker.getRegistration())?.active?.postMessage({ testClock: ms });
    }, hours * 3_600_000);
    await page.waitForTimeout(300);
  };
}

test("a tablet whose clock runs days ahead says so, and its till opens once the clock is right", async ({ page, context }) => {
  const setClock = await clockOf(page, context);
  await openTill(page);
  gate.set("shut");
  await setClock(80);
  for (const address of ["/pos/1", "/", "/pos/1"]) {
    await page.goto(address);
    await expect(page.getByText(/^Este aparato dice que es .*pon bien la fecha y la hora en los ajustes y toca «Reintentar»/)).toBeVisible();
  }
  await shoot(page, "clock-ahead");
  expect(await kept(page)).toEqual(["/pos/1"]);
  await setClock(0);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(line(page)).toBeVisible();
  await expect(page.locator("[data-till]")).toBeVisible();
});

for (const [hours, asks] of [[80, false], [-80, true], [-5, true]] as const) {
  test(`a till stored with a clock ${hours} hours wrong opens once the clock is right, and what waited keeps its day`, async ({ page, context }) => {
    const setClock = await clockOf(page, context);
    const sold: { sold_at: string; sent_at?: string }[] = [];
    page.on("request", (r) => void (r.url().endsWith("/api/pos/sales") && r.method() === "POST" && sold.push(r.postDataJSON() as (typeof sold)[number])));
    const sell = async () => {
      await showAllProducts(page);
      await weighAndTap(page, "Naranja", 500);
      await ticket(page).getByRole("button", { name: "Cobrar" }).click();
      await expect(ticket(page).getByText(/^Cobrado /)).toBeVisible();
    };

    await openTill(page);
    await setClock(hours);
    await page.reload();
    await expect(page.locator("[data-till]")).toBeVisible();
    const skew = () => page.evaluate(async () => (JSON.parse(decodeURIComponent((await caches.match("/pos/1"))!.headers.get("x-huerta-copy")!)) as { skew: number }).skew / 3_600_000);
    await expect.poll(async () => Math.round(await skew()), { timeout: 40_000 }).toBe(-hours);
    // The first poll tells the tablet how wrong its clock is; from then on what it notes has its time for good.
    const polls = gate.count("GET /api/pos/inventory 200");
    await expect.poll(() => gate.count("GET /api/pos/inventory 200"), { timeout: 40_000 }).toBeGreaterThan(polls);
    await page.waitForTimeout(500);
    gate.set("shut");
    await sell();
    sold.length = 0;
    await setClock(0);
    await page.goto("/pos/1");
    if (asks) {
      await expect(page.getByRole("heading", { name: "¿Qué hora es?" })).toBeVisible();
      await shoot(page, `which-time${hours}`);
      await page.getByRole("link", { name: /Es la que dice este aparato/ }).click();
    }
    await expect(line(page)).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    await expect(page.getByText(/^La hora de esta tablet está mal/)).toBeHidden();
    await shoot(page, `put-right${hours}`);
    await sell();
    gate.set("open");
    await expect.poll(() => gate.count("POST /api/pos/sales 200"), { timeout: 40_000 }).toBe(2);
    // As the server takes them: both are minutes old.
    for (const { sold_at, sent_at } of sold.slice(-2)) expect(Math.abs(Date.now() - Date.parse(correctedTime(sold_at, sent_at)))).toBeLessThan(3 * 60_000);
  });
}

test("after going back to an older release no old copy hides what was noted on it", async ({ page }) => {
  await openTill(page);
  gate.older = true;
  await page.reload();
  await expect(page.locator("[data-till]")).toBeVisible();
  await expect.poll(() => kept(page)).toEqual([]);
  gate.set("shut");
  // The browser's own page or ours, as the worker is gone already or not.
  await page.reload().catch(() => undefined);
  await expect(page.locator("[data-till]")).toBeHidden();
  await expect(line(page)).toBeHidden();
});

/** What the owner's screens leave in the browser, besides the copies. */
const owners = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => /^(huerta\.(cierre\.visto|compra\.|copy-|draft\..*\.productos$)|frt\.admin\.)/.test(key)));

for (const leaves of ["with «Salir»", "with «Salir» before the page has its code", "without it, and staff enter"]) {
  test(`the owner's takings do not stay in the browser: he leaves ${leaves}`, async ({ page }) => {
    await openOwner(page, "/admin/cierre");
    await page.goto(`/admin/cierre?dia=${await page.evaluate(() => new Date(Date.now() - 86_400_000).toLocaleDateString("sv", { timeZone: "Europe/Madrid" }))}`);
    const seen = () => page.evaluate(() => localStorage.getItem("huerta.cierre.visto"));
    await expect.poll(seen).toContain("cents");
    // His own reload keeps it: the notice goes by it.
    await page.reload();
    expect(await seen()).toContain("cents");
    await page.evaluate(() => localStorage.setItem("huerta.pedido.2026-12-29", "waits"));
    if (leaves.startsWith("with «Salir»")) {
      if (leaves === "with «Salir»") await page.getByRole("button", { name: "Salir" }).click();
      else await page.evaluate(() => document.querySelector<HTMLFormElement>('form[action="/api/auth/logout"]')!.submit());
      await expect(page.getByRole("heading", { name: "¿Dónde trabajas hoy?" })).toBeVisible();
    } else await openTill(page);
    await expect.poll(() => owners(page)).toEqual([]);
    expect(new URL(page.url()).search).toBe("");
    expect(await page.evaluate(() => localStorage.getItem("huerta.pedido.2026-12-29"))).toBe("waits");
  });
}

test("a full device: the sale goes before the copies", async ({ page, context }) => {
  await openTill(page);
  await showAllProducts(page);
  gate.release = 2; // every file is new
  const cdp = await context.newCDPSession(page);
  await cdp.send("Storage.overrideQuotaForOrigin", { origin: GATE_URL, quotaSize: 2_300_000 });
  await page.evaluate(() => void window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(6_000);
  await weighAndTap(page, "Naranja", 500);
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(page).getByText(/^Cobrado /)).toBeVisible();
  await expect.poll(() => gate.count("POST /api/pos/sales 200")).toBe(1);
});

test("no room at all: a sale deletes the copies and is stored", async ({ page, context }) => {
  await openTill(page);
  await showAllProducts(page);
  await page.waitForTimeout(6_000);
  const usage = await page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Storage.overrideQuotaForOrigin", { origin: GATE_URL, quotaSize: usage });
  gate.set("shut"); // nothing leaves: it has to be on the tablet
  await weighAndTap(page, "Naranja", 500);
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(page).getByText(/^Cobrado /)).toBeVisible();
  expect(await kept(page)).toEqual([]);
  gate.set("open");
  await expect.poll(() => gate.count("POST /api/pos/sales 200"), { timeout: 40_000 }).toBe(1);
});

test("switched off, nothing of the order is written for a copy", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOwner(page, "/admin/ajustes");
  const card = page.getByRole("article", { name: "Abrir sin red" });
  await card.getByRole("switch").click();
  await page.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
  await expect(card.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await page.goto("/admin/compra");
  const label = (await page.getByRole("checkbox").first().getAttribute("aria-label"))!.replace(": comprado", "");
  await page.getByRole("button", { name: `Ver ${label}`, exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByRole("dialog").getByRole("button", { name: "Sumar 1", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Listo" }).click();
  await expect.poll(() => gate.count("POST /api/admin/purchase-order 200")).toBe(1);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("huerta.copy-")))).toEqual([]);
});

/** Nothing of the line named `name` is above or below the part of the ticket's list that can be seen: [above, below] in px. */
const cut = (page: Page, name: RegExp) =>
  ticket(page)
    .getByRole("listitem")
    .filter({ hasText: name })
    .evaluate((li) => {
      const list = li.closest("ol")!.parentElement!.getBoundingClientRect(); // what scrolls
      const box = li.getBoundingClientRect();
      return [Math.max(0, Math.round(list.top - box.top)), Math.max(0, Math.round(box.bottom - list.bottom))];
    });
const packaged = async (page: Page, names: RegExp[]) => {
  await page.getByRole("radiogroup", { name: "Categoría" }).getByRole("radio", { name: "Envasados" }).click();
  for (const name of names) {
    await page.locator("[data-till] button[data-initial]").filter({ hasText: name }).click();
    await expect.poll(() => cut(page, name)).toEqual([0, 0]);
  }
};

// Another system draws text a little wider: Chromium on Linux does, and a tablet may (staff-faults.spec.ts).
for (const [what, spacing] of [["", "0"], [", with text a little wider", "0.4px"]] as const) {
  test(`at 1024x600 the bar without a network leaves the newest line of the ticket whole${what}`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    await openTill(page);
    gate.set("shut");
    await page.reload();
    await expect(line(page)).toBeVisible();
    await page.addStyleTag({ content: `body { letter-spacing: ${spacing} }` });
    await packaged(page, [/Refresco de cola/, /Huevos Demo/]);
    // One row, also with the longest words, day and month there are.
    const bar = page.getByRole("status").filter({ hasText: /\. Datos del / });
    await bar.evaluate((el) => {
      const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (words.nextNode()) words.currentNode.nodeValue = words.currentNode.nodeValue!.replace(/(lunes|martes|miércoles|jueves|viernes|sábado|domingo),? \d+ de [a-z]+/, "miércoles 30 de septiembre").replace("Sin red", "Sesión caducada");
    });
    await expect(bar).toContainText("Sesión caducada. Datos del miércoles 30 de septiembre");
    expect((await bar.boundingBox())!.height).toBeLessThan(30);
    await shoot(page, `bar-1024x600${spacing === "0" ? "" : "-wider"}`);
  });
}

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 1024, height: 600 }]) {
  test(`with its page on the tablet the till does not ask to stay open, and its keys stay where they are (${size.width})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openTill(page);
    const header = page.locator("[data-till] header").first();
    const height = async () => Math.round((await header.boundingBox())!.height);
    const before = await height();
    gate.set("shut");
    await page.getByRole("button", { name: "Dinero", exact: true }).click();
    await typeAmount(page, "60");
    await page.getByRole("dialog", { name: "Dinero" }).getByRole("button", { name: /^Apuntar 60,00/ }).click();
    // Below 1280 px for screen readers only.
    await expect(page.getByText("Lo apuntado está guardado en la tablet y se envía cuando vuelva la red.").first()).toBeAttached();
    await expect(page.getByText("No cierres esta pantalla")).toHaveCount(0);
    await shoot(page, `pill-${size.width}`);
    expect(await height()).toBe(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    // As another system or tablet draws it, and far wider than any was seen to.
    for (const spacing of ["0.4px", "0.8px", "1px"]) {
      await page.addStyleTag({ content: `body { letter-spacing: ${spacing} }` });
      // The keys' row may have taken a second line before the pill came: here only the pill is asked about.
      const without = await header.evaluate((el) => {
        const pill = [...el.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith("Sin conexi"))!;
        const whole = el.getBoundingClientRect().height;
        pill.style.display = "none";
        const alone = el.getBoundingClientRect().height;
        pill.style.display = "";
        return [Math.round(whole), Math.round(alone)];
      });
      expect(without[0], spacing).toBe(without[1]);
      // What is shown of it is shown whole.
      expect(await page.locator("[data-till] header [role=status]").filter({ visible: true }).evaluateAll((all) => all.flatMap((el) => [el, ...el.querySelectorAll("span")]).filter((el) => el.clientWidth > 1 && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)).map((el) => el.textContent)), spacing).toEqual([]);
    }
  });
}

test("a bar that comes and goes over an open ticket leaves its newest line whole", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await openTill(page);
  gate.set("shut");
  await page.reload();
  await expect(line(page)).toBeVisible();
  const bar = page.locator("[role=status]").filter({ has: page.getByText(/^(Sin red|Sesión caducada)\. Datos /) });
  await bar.evaluate((el) => (el.style.display = "none"));
  await packaged(page, [/Huevos Demo/, /Miel Demo/, /Zacusc/, /Agua Demo/]);
  await bar.evaluate((el) => (el.style.display = ""));
  await expect(line(page)).toBeVisible();
  await expect.poll(() => cut(page, /Agua Demo/)).toEqual([0, 0]);
  await shoot(page, "bar-appears");
  // And when it goes by itself, with the network back.
  gate.set("open");
  await expect(line(page)).toBeHidden({ timeout: 40_000 });
  await expect.poll(() => cut(page, /Agua Demo/)).toEqual([0, 0]);
});

test("a picture that does not come, network or not, switch on or off: the name takes its place", async ({ page }) => {
  await openTill(page);
  await page.route("**/demo/products/naranja.webp", (route) => route.fulfill({ status: 404 }));
  await page.evaluate(async () => {
    for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
  });
  await page.reload();
  const orange = page.locator("[data-till] button[data-initial]").filter({ hasText: /^Naranja(?! de)/ }).first();
  await expect(orange.locator("[data-face-name]")).toHaveText("Naranja");
  // Once, and the price with it.
  await expect(orange).toHaveText(/^\s*Naranja\s*\d,\d\d\s*€\/kg/);
});

for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  test(`without a network the tiles have their pictures, or the name in their place (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openTill(page);
    const pictures = () => page.locator("[data-till] button img").evaluateAll((all) => all.filter((img) => (img as HTMLImageElement).naturalWidth > 0).length);
    await expect.poll(pictures).toBeGreaterThan(3);
    const shown = await pictures();
    await page.waitForTimeout(6_000);
    gate.set("shut");
    await page.reload();
    await expect(line(page)).toBeVisible();
    await expect.poll(pictures).toBeGreaterThanOrEqual(shown);
    await shoot(page, `till-offline-${width}`);

    // A tab nobody has looked at: no tile is empty. It has its picture, or its name on its face.
    await showAllProducts(page);
    const tiles = page.locator("[data-till] button[data-initial]");
    const without = tiles.filter({ has: page.locator("[data-face-name]") });
    await expect.poll(() => without.count()).toBeGreaterThan(3);
    await without.first().scrollIntoViewIfNeeded();
    const inSight = () =>
      tiles.evaluateAll((all) =>
        all
          .filter((tile) => tile.getBoundingClientRect().top < innerHeight && tile.getBoundingClientRect().bottom > 0)
          .filter((tile) => (tile.querySelector("img")?.naturalWidth ?? 0) === 0 && tile.querySelector("[data-face-name]") === null)
          .map((tile) => tile.getAttribute("aria-label")),
      );
    await expect.poll(inSight).toEqual([]);
    await shoot(page, `till-no-picture-${width}`);
  });
}

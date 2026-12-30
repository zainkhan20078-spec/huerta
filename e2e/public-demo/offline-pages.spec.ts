import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { enterPin } from "../support/login";
import { productButton, queuedSaleCount, serverStock, showAllProducts, ticket, weighAndTap } from "../support/till";
import { Gate, GATE_URL, WORDS } from "./gate";

/** "Abrir sin red": the till and "Compra" open again without a network, from a production build. */

test.use({ baseURL: GATE_URL });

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

/** The addresses this browser keeps a whole page of. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    if (!(await caches.keys()).includes("huerta-copy")) return [];
    const all = await (await caches.open("huerta-copy")).keys();
    return all.map((request) => new URL(request.url)).filter((url) => !url.pathname.startsWith("/_next/")).map((url) => url.pathname + url.search).sort();
  });
const workers = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
const waitKept = (page: Page, address: string) => expect.poll(() => kept(page), { timeout: 30_000 }).toContain(address);
/** What is known of a copy changes whenever it is made again. */
const copyName = (page: Page, address: string) => page.evaluate(async (a) => (await (await caches.open("huerta-copy")).keys()).find((request) => new URL(request.url).pathname === a)?.headers.get("x-huerta-copy") ?? null, address);

async function openTill(page: Page, shop = 1): Promise<void> {
  await page.goto(`/login?next=/pos/${shop}`);
  await page.getByRole("button", { name: "Entrar con el PIN 5678" }).click();
  await showAllProducts(page);
  await expect(productButton(page, "Naranja")).toBeVisible();
  await waitKept(page, `/pos/${shop}`);
}

async function openOwner(page: Page, screen: string): Promise<void> {
  await page.goto(`/login?next=${screen}`);
  await enterPin(page, "1234");
  await expect(page).toHaveURL(new RegExp(`${screen}$`));
}

async function openCompra(page: Page): Promise<void> {
  await openOwner(page, "/admin/compra");
  await expect(page.getByRole("heading", { level: 1, name: /^Compra para / }).filter({ visible: true })).toBeVisible();
  await waitKept(page, "/admin/compra");
}

/** The till says the date, "Compra" how long ago. */
const line = (page: Page) => page.getByText(/^Sin red\. Datos (de (hoy|ayer)|del \S+ \d+ de \S+) a las \d\d:\d\d\.$/);
const nothingHere = (page: Page) => page.getByText("Esta página necesita red.");

test("a till that restarts without a network opens, sells, and the sale arrives once", async ({ page }) => {
  await openTill(page);
  const before = await serverStock(page, 1, "Naranja");
  gate.set("shut");
  await page.reload();
  await expect(line(page)).toBeVisible();
  await showAllProducts(page);
  await weighAndTap(page, "Naranja", 500);
  if (shots) await page.waitForTimeout(3_000);
  await shoot(page, "till-offline");
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(page).getByText(/^Cobrado /)).toBeVisible();
  expect(await queuedSaleCount(page)).toBe(1);

  // This till opens without a network, so "Cerrar tienda" does not ask for the screen to stay open.
  await page.getByRole("button", { name: "Cerrar tienda" }).click();
  await expect(page.getByText("Sin conexión. Lo apuntado está guardado en la tablet y se envía cuando vuelva la red.")).toBeVisible();
  await page.getByRole("button", { name: "Volver a la venta" }).click();

  // Once more: the sale waits on the tablet, not in the page.
  await page.reload();
  await expect(line(page)).toBeVisible();
  expect(await queuedSaleCount(page)).toBe(1);

  gate.set("open");
  await expect(line(page)).toBeHidden({ timeout: 40_000 });
  await expect.poll(() => queuedSaleCount(page), { timeout: 40_000 }).toBe(0);
  await expect.poll(() => serverStock(page, 1, "Naranja")).toBe(before - 500);
  expect(gate.count("POST /api/pos/sales 200")).toBe(1);

  // Every other address says what can be opened.
  gate.set("shut");
  await page.goto("/");
  await expect(nothingHere(page)).toBeVisible();
  await shoot(page, "no-network-1280");
  await page.getByRole("link", { name: /^Caja Tienda 1/ }).click();
  await expect(line(page)).toBeVisible();
});

test("prices of another day are asked about before anything is sold", async ({ page }) => {
  await openTill(page);
  gate.set("shut");
  // On top of the suite's own shift at night (support/clock.js), which hears only the first.
  await page.addInitScript((ms) => {
    const Real = Date;
    globalThis.Date = new Proxy(Real, {
      construct: (target, args) => Reflect.construct(target, args.length > 0 ? args : [target.now() + ms]) as object,
      get: (target, key) => (key === "now" ? () => target.now() + ms : (Reflect.get(target, key) as unknown)),
    });
  }, 24 * 3_600_000);
  await page.reload();
  const question = page.getByRole("dialog", { name: /^Precios del \S+ \d+ de \S+ a las / });
  await expect(question).toBeVisible();
  await shoot(page, "till-yesterday");
  await question.getByRole("button", { name: "Vender con estos precios" }).click();
  await expect(question).toBeHidden();
  // What the tablet takes for today, for somebody to see that it is wrong.
  await expect(page.getByText(/^En esta tablet es \S+ \d+ de \S+, \d\d:\d\d\.$/)).toBeVisible();
});

test("a session that ended without a network: the sale waits for the PIN and arrives once", async ({ page, context }) => {
  await openTill(page);
  gate.set("shut");
  await page.reload();
  await showAllProducts(page);
  await weighAndTap(page, "Naranja", 500);
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  await expect(page.getByText("Sin conexión: 1 venta por enviar")).toBeVisible();
  await context.clearCookies();
  gate.set("open");
  const expired = page.getByRole("link", { name: /^Sesión caducada: 1 venta por enviar/ });
  await expect(expired).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText(/^Sesión caducada\. Datos del/)).toBeVisible();
  await expired.click();
  await page.getByRole("button", { name: "Entrar con el PIN 5678" }).click();
  await expect.poll(() => gate.count("POST /api/pos/sales 200"), { timeout: 40_000 }).toBe(1);
  await expect.poll(() => queuedSaleCount(page)).toBe(0);
});

test("a weak signal: after 8 seconds without the page, the copy", async ({ page }) => {
  await openTill(page);
  gate.set("silent");
  await page.reload({ timeout: 30_000 });
  await expect(line(page)).toBeVisible();
});

test.describe("on the owner's phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Compra opens again at the market, with its ticks and a change that arrives once", async ({ page }) => {
    await openCompra(page);
    gate.set("shut");
    await page.reload();
    await expect(line(page)).toBeVisible();
    const boxes = page.getByRole("checkbox");
    const ids = await Promise.all([0, 1].map((i) => boxes.nth(i).getAttribute("aria-label")));
    for (const name of ids) await page.getByRole("checkbox", { name: name!, exact: true }).click();
    const product = ids[0]!.replace(": comprado", "");
    await page.getByRole("button", { name: `Ver ${product}`, exact: true }).click();
    const sheet = page.getByRole("dialog", { name: product });
    await page.waitForTimeout(500); // its keys are deaf for 400 ms
    await sheet.getByRole("button", { name: "Sumar 1", exact: true }).click();
    await sheet.getByRole("button", { name: "Listo" }).click();
    await expect(page.getByText("Sin conexión: 1 cambio por enviar").filter({ visible: true })).toBeVisible();
    await shoot(page, "compra-offline");
    const row = await page.getByRole("checkbox", { name: ids[0]!, exact: true }).innerText();

    await page.reload();
    await expect(line(page)).toBeVisible();
    for (const name of ids) await expect(page.getByRole("checkbox", { name: name!, exact: true })).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => page.getByRole("checkbox", { name: ids[0]!, exact: true }).innerText()).toBe(row);

    gate.set("open");
    await expect.poll(() => gate.count("POST /api/admin/purchase-order 200"), { timeout: 40_000 }).toBe(1);
    await expect(line(page)).toBeHidden({ timeout: 40_000 });
    await expect(page.getByText(/por enviar/)).toHaveCount(0);
    expect(gate.count("POST /api/admin/purchase-order 200")).toBe(1);
    await page.reload();
    await expect(page.getByRole("checkbox", { name: ids[0]!, exact: true })).toHaveText(row, { useInnerText: true });
  });

  test("a change that arrived just before the signal went is not lost from the list", async ({ page }) => {
    await openCompra(page);
    gate.block = /^\/admin\/compra/; // the page can no longer be made again
    const label = (await page.getByRole("checkbox").first().getAttribute("aria-label"))!;
    await page.getByRole("button", { name: `Ver ${label.replace(": comprado", "")}`, exact: true }).click();
    const sheet = page.getByRole("dialog");
    await page.waitForTimeout(500);
    await sheet.getByRole("button", { name: "Sumar 1", exact: true }).click();
    await sheet.getByRole("button", { name: "Listo" }).click();
    await expect.poll(() => gate.count("POST /api/admin/purchase-order 200")).toBe(1);
    const row = await page.getByRole("checkbox", { name: label, exact: true }).innerText();
    gate.set("shut");
    await page.reload();
    await expect(line(page)).toBeVisible();
    await expect.poll(() => page.getByRole("checkbox", { name: label, exact: true }).innerText()).toBe(row);
  });

  test("«Salir» leaves nothing on the device", async ({ page }) => {
    await openCompra(page);
    await page.goto("/admin");
    await page.getByRole("button", { name: "Salir" }).click();
    await expect(page.getByRole("heading", { name: "¿Dónde trabajas hoy?" })).toBeVisible();
    expect(await kept(page)).toEqual([]);
    gate.set("shut");
    await page.goto("/admin/compra");
    await expect(nothingHere(page)).toBeVisible();
    await expect(page.getByRole("link")).toHaveCount(0);
    await shoot(page, "no-network-390");
  });
});

test("staff who enter after the owner cannot open his page, nor another shop's till", async ({ page }) => {
  await openCompra(page);
  await openTill(page, 1);
  expect(await kept(page)).toEqual(["/pos/1"]);
  gate.set("shut");
  for (const address of ["/admin/compra", "/pos/2"]) {
    await page.goto(address);
    await expect(nothingHere(page)).toBeVisible();
  }
});

test("a new release is what the next load with a network shows, and what is kept from then on", async ({ page }) => {
  const scaleKey = (words: string) => page.getByRole("button", { name: words, exact: true });
  await openTill(page);
  await expect(scaleKey(WORDS.old)).toBeVisible();

  // Released while the tablet has no network: it goes on with what it has.
  gate.release = 2;
  gate.set("shut");
  await page.reload();
  await expect(line(page)).toBeVisible();
  await expect(scaleKey(WORDS.old)).toBeVisible();

  // The network returns: nothing reloads under anybody's hands, but the copy is already the new version.
  const old = await copyName(page, "/pos/1");
  gate.set("open");
  await expect(line(page)).toBeHidden({ timeout: 40_000 });
  await expect(scaleKey(WORDS.old)).toBeVisible();
  await expect.poll(() => copyName(page, "/pos/1"), { timeout: 40_000 }).not.toBe(old);
  await waitKept(page, "/pos/1");
  gate.set("shut");
  await page.reload();
  await expect(scaleKey(WORDS.new)).toBeVisible();

  gate.set("open");
  await page.reload();
  await expect(scaleKey(WORDS.new)).toBeVisible();
  await expect(line(page)).toBeHidden();
});

test("switched off in «Funciones»: this device keeps nothing from that moment, and the till that is open neither", async ({ page, context }) => {
  await openCompra(page);
  expect(await workers(page)).toBe(1);
  await page.goto("/admin/ajustes");
  const card = page.getByRole("article", { name: "Abrir sin red" });
  await card.scrollIntoViewIfNeeded();
  await shoot(page, "funciones");
  await card.getByRole("switch").click();
  await page.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
  await expect(card.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => kept(page)).toEqual([]);
  await expect.poll(() => workers(page)).toBe(0);
  const till = await context.newPage();
  await till.goto("/pos/1");
  await showAllProducts(till);
  await till.waitForTimeout(4_000);
  expect(await kept(till)).toEqual([]);
  expect(await workers(till)).toBe(0);
});

test("with the switch off, /sw.js alone cures a device whose pages do nothing about it", async ({ page, context }) => {
  await openCompra(page);
  // Another device of the same shop switches it off: this one only hears of it from the server.
  const elsewhere = await context.browser()!.newContext({ baseURL: GATE_URL, storageState: await context.storageState() });
  const owner = await elsewhere.newPage();
  await owner.goto("/admin/ajustes");
  await owner.getByRole("article", { name: "Abrir sin red" }).getByRole("switch").click();
  await owner.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
  await expect(owner.getByRole("article", { name: "Abrir sin red" }).getByRole("switch")).toHaveAttribute("aria-checked", "false");
  // The demo keeps a visitor's changes in his cookies.
  await context.addCookies((await elsewhere.cookies()));
  await elsewhere.close();

  await page.goto("/"); // a page without a line of this feature
  await expect.poll(() => kept(page), { timeout: 20_000 }).toEqual([]);
  await expect.poll(() => workers(page)).toBe(0);
});

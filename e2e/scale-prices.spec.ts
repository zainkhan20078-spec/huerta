import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { cobrarCorner, DEAF_MS, expectOneLook, greenKey, openClosing, picture, SIZES, tabletOf } from "./support/closing";
import { findProduct, inventory, openTill, TILL_SYNC_TIMEOUT } from "./support/till";
import { openUnloading } from "./support/owner";

/**
 * "Precios nuevos": Tienda 3 sells on its own scale. Its tablet lists what to key into it; the owner sees what is
 * still unconfirmed. The seed has published every price and nobody has confirmed one: the list starts long.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(150_000);

const NAMES = ["Tomate Daniela", "Naranja", "Plátano de Canarias"] as const;
/** The server has an entry ten seconds after "Ya están puestos". */
const HELD = 10_000;

let tablet: Page;
let corner: { right: number; bottom: number };

test.beforeAll(async ({ browser }) => {
  const till = await (await browser.newContext({ storageState: "e2e/.auth/staff-1.json" })).newPage();
  await openTill(till);
  corner = await cobrarCorner(till);
  await till.context().close();
  tablet = await tabletOf(browser, 3);
});
test.afterAll(() => tablet.context().close());

const doorKey = () => tablet.getByRole("radio", { name: /^Precios nuevos/ });
const rows = () => tablet.getByRole("list", { name: "Precios por poner" }).getByRole("checkbox");
const rowOf = (name: string) => tablet.getByRole("checkbox", { name: new RegExp(`^${name},`) });
const openList = async () => {
  await doorKey().click();
  await expect(tablet.getByRole("heading", { name: "Precios nuevos para la balanza" })).toBeVisible();
  await tablet.waitForTimeout(DEAF_MS);
};
const done = async () => {
  // A key that has just appeared hears nothing for a moment.
  await tablet.waitForTimeout(DEAF_MS);
  await greenKey(tablet).click();
  await tablet.waitForTimeout(DEAF_MS);
};

/** The list in the three sizes: pictures, one look, and the figures at 56 px. */
async function look(name: string): Promise<void> {
  for (const size of SIZES) {
    await tablet.setViewportSize(size);
    await tablet.waitForTimeout(300);
    await picture(tablet, name);
    await expectOneLook(tablet, size.width === 1280 ? corner : null, `${name} ${size.width}`);
  }
  await tablet.setViewportSize(SIZES[0]);
}

const priceOf = async (owner: Page, name: string) => findProduct(await inventory(owner), name)!.current_retail_price_per_kg;

/** A price as the owner changes it, without an invoice: to `to`, or a little up or down. */
async function changePrice(owner: Page, name: string, to?: number): Promise<string> {
  const current = await priceOf(owner, name);
  const typed = (to ?? (current >= 2.5 ? current - 0.2 : current + 0.2)).toFixed(2).replace(".", ",");
  await openUnloading(owner);
  await owner.getByRole("button", { name: "Cambiar un precio" }).click();
  const chooser = owner.getByRole("dialog", { name: "Cambiar un precio" });
  await chooser.getByLabel("Producto", { exact: true }).fill(name);
  await chooser.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  const dialog = owner.getByRole("dialog", { name, exact: true });
  await dialog.getByLabel("Precio de venta (€/kg)", { exact: true }).fill(typed);
  await dialog.getByRole("button", { name: `Cambiar a ${typed} €/kg` }).click();
  await expect(dialog).toBeHidden();
  return typed;
}

/** The owner's two screens say the same of Tienda 3. */
async function ownerReads(owner: Page, resumen: RegExp): Promise<void> {
  await expect(async () => {
    await owner.goto("/admin");
    await expect(owner.getByRole("link", { name: /^Precios para las balanzas/ })).toContainText(resumen, { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

test("the seed's list: all of it confirmed at once, and taken back within ten seconds", async () => {
  await expect(doorKey()).toHaveAccessibleName(/^Precios nuevos, \d+$/);
  const count = Number((await doorKey().innerText()).replace(/\D/g, ""));
  await openList();
  await expect(rows()).toHaveCount(count);
  await look("K-01-first");

  const sent: string[] = [];
  tablet.on("request", (r) => r.url().endsWith("/api/pos/events") && sent.push(r.url()));
  await done();
  await expect(tablet.getByRole("status").filter({ hasText: `Apuntado: ${count} precios puestos.` })).toBeVisible();
  await expect(tablet.getByRole("list", { name: "Últimos precios" })).toBeVisible();
  await expect(doorKey()).toHaveAccessibleName("Precios nuevos");
  await look("K-02-confirmed");
  await tablet.getByRole("button", { name: "Deshacer" }).click();
  await expect(rows()).toHaveCount(count);
  expect(sent).toEqual([]);

  await done();
  await expect.poll(() => sent.length, { timeout: HELD + 8_000 }).toBe(1);
  await expect(tablet.getByText(/Estos se confirmaron hoy a las \d\d:\d\d\./)).toBeVisible();
});

test("three prices change: the list has them, with figures of 56 px, and the owner sees them waiting", async ({ owner }) => {
  for (const name of NAMES) await changePrice(owner, name);
  await expect(rows()).toHaveCount(3, { timeout: TILL_SYNC_TIMEOUT });
  await expect(doorKey()).toHaveAccessibleName("Precios nuevos, 3");
  const sizes = await tablet.getByRole("list", { name: "Precios por poner" }).locator(".text-readout").evaluateAll((all) => all.map((e) => getComputedStyle(e).fontSize));
  expect(sizes).toEqual(["56px", "56px", "56px"]);
  for (const box of await rows().all()) expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(80);
  await look("K-03-three");

  await ownerReads(owner, /Tienda 3: 3 sin confirmar desde las \d\d:\d\d/);
  await picture(owner, "K-10-resumen");
  await owner.setViewportSize({ width: 390, height: 844 });
  await picture(owner, "K-10-resumen");
  await owner.setViewportSize({ width: 1280, height: 800 });
  await owner.getByRole("link", { name: /^Precios para las balanzas/ }).click();
  const section = owner.getByRole("region", { name: "Precios nuevos para las balanzas" });
  await expect(section).toContainText("Tienda 3: 3 sin confirmar, desde hoy a las");
  await owner.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await section.getByRole("button", { name: "Copiar la lista" }).click();
  await expect(owner.getByText("Lista copiada: 3 precios")).toBeVisible();
  const copied = await owner.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^Precios nuevos para la balanza, /);
  expect(copied).toMatch(/Naranja: \d+,\d\d €\/kg \(antes \d+,\d\d\)/);
  for (const size of [SIZES[0], SIZES[2]]) {
    await owner.setViewportSize(size);
    await section.scrollIntoViewIfNeeded();
    await picture(owner, "K-11-descarga");
    expect(await owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  }
});

test("the tablet opens on the list by day, and every other screen has one row that leads there", async () => {
  const row = tablet.getByRole("button", { name: /^3 precios nuevos para la balanza/ });
  await tablet.reload();
  // From 20:00 it is closing time and the tablet opens as before; the suite runs by day (e2e/support/clock.js).
  const hour = await tablet.evaluate(() => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hourCycle: "h23" }).format(Date.now())));
  if (hour < 20) await expect(tablet.getByRole("heading", { name: "Precios nuevos para la balanza" })).toBeVisible();
  await tablet.getByRole("radio", { name: "Merma" }).click();
  await look("K-03-row");
  await row.click();
  await expect(tablet.getByRole("heading", { name: "Precios nuevos para la balanza" })).toBeVisible();
  await expect(row).toBeHidden();
  await openClosing(tablet);
  await picture(tablet, "K-03-row-closing");
  // On the list of the evening; never inside a step, where it would push what is being counted.
  await expect(row).toBeVisible();
  await tablet.getByRole("button", { name: /^Qué queda/ }).click();
  await expect(tablet.getByRole("button", { name: "Contar otro" })).toBeVisible();
  await expect(row).toBeHidden();
  await tablet.getByRole("button", { name: "Pasos" }).click();
  await tablet.waitForTimeout(DEAF_MS);
  await row.click();
  await expect(tablet.getByRole("heading", { name: "Precios nuevos para la balanza" })).toBeVisible();
  // As after the key: a row that has just appeared hears nothing for a moment.
  await tablet.waitForTimeout(DEAF_MS);
});

test("ticks stay over another screen and a reload; a price that changes loses its tick and is asked about", async ({ owner }) => {
  await rowOf("Naranja").click();
  await rowOf("Plátano de Canarias").click();
  await rowOf("Tomate Daniela").click();
  await rowOf("Tomate Daniela").click();
  await tablet.getByRole("radio", { name: "Merma" }).click();
  await openList();
  await tablet.reload();
  await openList();
  await expect(tablet.getByText("2 de 3 marcados.")).toBeVisible();
  await rowOf("Tomate Daniela").click();
  await expect(tablet.getByText("Los 3 marcados.")).toBeVisible();

  // To a price it has not had: not back to the confirmed one.
  await changePrice(owner, "Tomate Daniela", (await priceOf(owner, "Tomate Daniela")) + 0.35);
  await expect(tablet.getByText(/^Ha cambiado: ponía \d+,\d\d\.$/)).toBeVisible({ timeout: TILL_SYNC_TIMEOUT });
  await expect(rowOf("Tomate Daniela")).toHaveAttribute("aria-checked", "false");
  await look("K-04-changed");
  await done();
  await expect(tablet.getByText("Queda 1 sin marcar: Tomate Daniela. ¿Está puesto también?")).toBeVisible();
  await look("K-05-question");
  await tablet.waitForTimeout(DEAF_MS);
  await tablet.getByRole("button", { name: "Sí, todos puestos" }).click();
  await expect(tablet.getByRole("status").filter({ hasText: "Apuntado: 3 precios puestos." })).toBeVisible();
  await look("K-06-done");
  await tablet.waitForTimeout(HELD);
  await ownerReads(owner, /Tienda 3: confirmado a las \d\d:\d\d/);
});

test("without a network: kept on the tablet, the rows stay away, and it arrives later", async ({ owner }) => {
  const confirmedPrice = await priceOf(owner, "Naranja");
  await changePrice(owner, "Naranja");
  await expect(rows()).toHaveCount(1, { timeout: TILL_SYNC_TIMEOUT });
  // And back to the confirmed price: it stays on the list and says why.
  await changePrice(owner, "Naranja", confirmedPrice);
  await expect(tablet.getByText(/^Cambió y ha vuelto a \d+,\d\d\. Comprueba/)).toBeVisible({ timeout: TILL_SYNC_TIMEOUT });
  await look("K-07-came-back");
  await tablet.context().setOffline(true);
  await expect(tablet.getByText(/^Sin conexión: la lista es de las /)).toBeVisible();
  await look("K-07-offline");
  await done();
  // Nothing is ticked, but the row says it came back: it is asked about.
  await expect(tablet.getByText(/^Naranja cambió y ha vuelto a \d+,\d\d €\/kg\. ¿Está puesto\?$/)).toBeVisible();
  await tablet.waitForTimeout(DEAF_MS);
  await tablet.getByRole("button", { name: "Sí, está puesto" }).click();
  await expect(tablet.getByRole("status").filter({ hasText: "Apuntado: 1 precio puesto. Se envía cuando vuelva la conexión." })).toBeVisible();
  await tablet.waitForTimeout(HELD + 2_000);
  await expect(rows()).toHaveCount(0);
  await expect(doorKey()).toHaveAccessibleName("Precios nuevos");
  await tablet.context().setOffline(false);
  await ownerReads(owner, /Tienda 3: confirmado a las/);
  await expect(rows()).toHaveCount(0);
});

test("the tablet cannot store: it says so and nothing is taken for done", async ({ owner }) => {
  await changePrice(owner, "Naranja");
  await expect(rows()).toHaveCount(1, { timeout: TILL_SYNC_TIMEOUT });
  await tablet.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      throw new DOMException("full", "QuotaExceededError");
    };
    Object.assign(window, { mend: () => (IDBObjectStore.prototype.put = put) });
  });
  await done();
  await expect(tablet.getByText("No se pudo guardar en la tablet. La lista sigue aquí: toca «Ya están puestos» otra vez.")).toBeVisible();
  await expect(rows()).toHaveCount(1);
  await look("K-08-not-stored");
  await tablet.evaluate(() => (window as unknown as { mend: () => void }).mend());
});

test("codes, a long name and sixty prices stay whole in every size, and the key still fits its bar", async () => {
  // The seed has no scale codes: they are written into the tablet's poll.
  await tablet.route("**/api/pos/inventory?**", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { closing?: { prices?: Array<Record<string, unknown>> } };
    const [first] = body.closing?.prices ?? [];
    if (body.closing && first) {
      body.closing.prices = [
        { ...first, code: "12" },
        { ...first, product_id: "00000000-0000-4000-8000-000000000102", name: "Almendra Largueta tostada", code: "102", price_per_kg: 12.5, old_price_per_kg: 11.9 },
        ...Array.from({ length: 58 }, (_, i) => ({ ...first, product_id: `00000000-0000-4000-8000-${String(200 + i).padStart(12, "0")}`, name: `Producto de prueba ${i + 1}`, code: String(200 + i) })),
      ];
    }
    await route.fulfill({ response, json: body });
  });
  await expect(tablet.getByRole("checkbox", { name: /^Almendra Largueta tostada, código 102, ahora 12,50 €\/kg/ })).toBeVisible({ timeout: TILL_SYNC_TIMEOUT });
  await expect(doorKey()).toHaveAccessibleName("Precios nuevos, 60");
  await look("K-09-sixty");
  for (const size of SIZES) {
    await tablet.setViewportSize(size);
    const box = (await tablet.getByRole("radiogroup", { name: "Pantalla" }).boundingBox())!;
    expect(box.x + box.width, `the bar at ${size.width}`).toBeLessThanOrEqual(size.width);
  }
  await tablet.setViewportSize(SIZES[0]);
  await tablet.unroute("**/api/pos/inventory?**");
});

test("switched off halfway the key and the list go; switched on again the list is as it was", async ({ owner }) => {
  await expect(rows()).toHaveCount(1, { timeout: TILL_SYNC_TIMEOUT });
  const toggle = async (on: boolean) => {
    await owner.goto("/admin/ajustes");
    const name = "Precios nuevos para la balanza";
    const shop = owner.getByRole("article", { name }).getByRole("switch", { name: "Tienda 3" });
    await shop.click();
    const dialog = owner.getByRole("dialog", { name: `¿${on ? "Encender" : "Apagar"} «${name}» en Tienda 3?` });
    if (await dialog.isVisible({ timeout: 2_000 }).catch(() => false)) await dialog.getByRole("button", { name: on ? "Encender" : "Apagar" }).click();
    await expect(shop).toHaveAttribute("aria-checked", String(on));
  };
  await toggle(false);
  await expect(doorKey()).toBeHidden({ timeout: TILL_SYNC_TIMEOUT });
  await expect(tablet.getByRole("heading", { name: "Precios nuevos para la balanza" })).toBeHidden();
  await openUnloading(owner);
  await expect(owner.getByRole("region", { name: "Precios nuevos para las balanzas" })).toBeHidden();
  await toggle(true);
  await expect(doorKey()).toBeVisible({ timeout: TILL_SYNC_TIMEOUT });
  await openList();
  await expect(rows()).toHaveCount(1);
  await done();
  await tablet.waitForTimeout(HELD);
});

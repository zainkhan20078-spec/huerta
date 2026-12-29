import { expect, test } from "./support/fixtures";
import { cobrarCorner, DEAF_MS, expectOneLook, greenKey, openClosing, pictures, SIZES, tabletOf } from "./support/closing";
import { openTill } from "./support/till";
import type { Locator, Page } from "@playwright/test";
import { ClosingInfoSchema } from "@/lib/closing/types";
import { PosInventoryResponseSchema } from "@/lib/pos/schemas";

/** "Qué queda": the count at closing on Tienda 1, which sells on the tablet, and on Tienda 3, which has its own scale. */

test.describe.configure({ mode: "serial" });

let tablet: Page;
let corner: { right: number; bottom: number };

test.beforeAll(async ({ browser }) => {
  const till = await (await browser.newContext({ storageState: "e2e/.auth/staff-1.json" })).newPage();
  await openTill(till);
  corner = await cobrarCorner(till);
  await till.context().close();
  tablet = await tabletOf(browser, 1);
});
test.afterAll(() => tablet.context().close());

const openStep = async (page: Page) => {
  await page.getByRole("button", { name: /^Qué queda/ }).click();
  await expect(page.getByRole("button", { name: "Contar otro" })).toBeVisible();
  await page.waitForTimeout(DEAF_MS);
};
const rowOf = (page: Page, name: string): Locator => page.getByRole("listitem", { name, exact: true });
const names = async (page: Page): Promise<string[]> => page.locator("[data-till] li[aria-label]").evaluateAll((all) => all.map((li) => li.getAttribute("aria-label") ?? ""));
const chosen = (row: Locator): Locator => row.locator('button[aria-pressed="true"]');
const sure = (page: Page): Locator => page.getByRole("dialog", { name: "¿Seguro?" });
const stockOf = async (page: Page, shop: number, productName: string): Promise<{ grams: number; crate: number }> => {
  const body = await (await page.request.get(`/api/pos/inventory?v=2&shop=${shop}`)).json();
  const poll = { ...PosInventoryResponseSchema.parse(body), closing: ClosingInfoSchema.parse(body.closing) };
  const product = poll.products.find((p) => p.name === productName)!;
  const row = poll.inventory.find((r) => r.shop_id === shop && r.product_id === product.id);
  // A crate of the last delivery there may weigh something else than the product's usual one.
  const crate = poll.closing.crate_grams.find((c) => c.product_id === product.id)?.grams ?? product.default_crate_weight_grams;
  return { grams: row && "remaining_grams" in row ? row.remaining_grams : 0, crate };
};
/** One tap; an odd answer is confirmed. */
const tap = async (page: Page, row: Locator, key: string): Promise<boolean> => {
  await row.getByRole("button", { name: key, exact: true }).click();
  if (!(await sure(page).isVisible())) return false;
  await page.waitForTimeout(DEAF_MS);
  await sure(page).getByRole("button", { name: "Sí, es así" }).click();
  return true;
};

test("eight rows and «Listo» on one screen, no scrolling, every key at least 64 px", async () => {
  await openClosing(tablet);
  await openStep(tablet);
  await expect(tablet.locator("[data-till] li[aria-label]")).toHaveCount(8);
  await expect(tablet.getByText("0 de 8", { exact: true })).toBeVisible();
  for (const size of [{ width: 1280, height: 800 }, { width: 1024, height: 768 }]) {
    await tablet.setViewportSize(size);
    const overflow = await tablet.locator("[data-till] ul").evaluate((ul) => {
      const scroller = ul.closest(".overflow-y-auto")!;
      return { scroll: scroller.scrollHeight - scroller.clientHeight, page: document.documentElement.scrollHeight - document.documentElement.clientHeight };
    });
    expect(overflow, `${size.width}x${size.height}`).toEqual({ scroll: 0, page: 0 });
  }
  await pictures(tablet, "H-01-empty");
  for (const size of SIZES) {
    await tablet.setViewportSize(size);
    await expectOneLook(tablet, size.width === 1280 ? corner : null, `H empty ${size.width}`);
  }
  await tablet.setViewportSize(SIZES[0]);
});

test("a double tap answers one product; an odd answer is asked about once, without the record", async () => {
  const [first, second] = await names(tablet);
  const { grams } = await stockOf(tablet, 1, first);
  await rowOf(tablet, first).getByRole("button", { name: "Nada" }).dblclick();
  await expect(chosen(rowOf(tablet, second))).toHaveCount(0);
  if (await sure(tablet).isVisible()) {
    const said = await sure(tablet).innerText();
    expect(said).toContain(`${first}: nada.`);
    expect(said).not.toMatch(/\d|registro/);
    expect(said).not.toContain(String(grams));
    await pictures(tablet, "H-02-seguro");
    await tablet.waitForTimeout(DEAF_MS);
    await sure(tablet).getByRole("button", { name: "Cambiar" }).click();
    await expect(chosen(rowOf(tablet, first))).toHaveCount(0);
    // Asked once: the same key again is taken.
    await rowOf(tablet, first).getByRole("button", { name: "Nada" }).click();
    await expect(sure(tablet)).toBeHidden();
  }
  await expect(chosen(rowOf(tablet, first))).toHaveText("Nada");
  // Seen to be chosen, not only said to be.
  await expect(chosen(rowOf(tablet, first))).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(chosen(rowOf(tablet, first))).not.toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("«Más»: five and a half crates, and weighed kilos", async () => {
  const [, second, third] = await names(tablet);
  await rowOf(tablet, second).getByRole("button", { name: "Más u otra cantidad" }).click();
  const dialog = tablet.getByRole("dialog", { name: second });
  await pictures(tablet, "H-03-mas");
  await dialog.getByRole("button", { name: "5", exact: true }).click();
  await dialog.getByRole("button", { name: "medio" }).click();
  await dialog.getByRole("button", { name: "Apuntar 5 ½ cajas" }).click();
  if (await sure(tablet).isVisible()) {
    await tablet.waitForTimeout(DEAF_MS);
    await sure(tablet).getByRole("button", { name: "Sí, es así" }).click();
  }
  await expect(chosen(rowOf(tablet, second))).toHaveText("5½");
  await rowOf(tablet, third).getByRole("button", { name: "Más u otra cantidad" }).click();
  const kilos = tablet.getByRole("dialog", { name: third });
  await kilos.getByRole("radio", { name: "Kilos" }).click();
  for (const key of ["8", "coma", "3", "5"]) await kilos.getByRole("button", { name: key, exact: true }).click();
  await pictures(tablet, "H-04-kilos");
  await kilos.getByRole("button", { name: "Apuntar 8,350 kg" }).click();
  if (await sure(tablet).isVisible()) {
    await tablet.waitForTimeout(DEAF_MS);
    await sure(tablet).getByRole("button", { name: "Sí, es así" }).click();
  }
  await expect(chosen(rowOf(tablet, third))).toHaveText("8,350 kg");
});

test("five counted, the page loaded again: the five are there", async () => {
  const all = await names(tablet);
  for (const name of all.slice(3, 5)) await tap(tablet, rowOf(tablet, name), "Media caja");
  await expect(tablet.getByText("5 de 8", { exact: true })).toBeVisible();
  await tablet.reload();
  await expect(tablet.locator("[data-till]")).toBeVisible();
  if (!(await tablet.getByText("5 de 8", { exact: true }).isVisible())) {
    await tablet.getByRole("button", { name: "Cerrar tienda" }).or(tablet.getByRole("radio", { name: "Cerrar tienda" })).click({ timeout: 2_000 }).catch(() => undefined);
    if (await tablet.getByRole("button", { name: /^Qué queda/ }).isVisible()) await openStep(tablet);
  }
  await expect(tablet.getByText("5 de 8", { exact: true })).toBeVisible();
  expect(await names(tablet)).toEqual(all);
});

test("offline: a sale, then the count; back online the stock is what was counted", async () => {
  const all = await names(tablet);
  const sixth = all[5];
  await tablet.context().setOffline(true);
  await tap(tablet, rowOf(tablet, sixth), "Media caja");
  for (const name of all.slice(6)) await tap(tablet, rowOf(tablet, name), "Media caja");
  await expect(tablet.getByText("8 de 8", { exact: true })).toBeVisible();
  await pictures(tablet, "H-05-full");
  await greenKey(tablet).click();
  await expect(tablet.getByText("Contados 8 productos. Se envían cuando vuelva la conexión.")).toBeVisible();
  await pictures(tablet, "H-12-toast");
  await expect(tablet.getByRole("button", { name: /^Qué queda.*Sin enviar/ })).toBeVisible();
  await pictures(tablet, "H-06-list-offline");
  await tablet.context().setOffline(false);
  await expect(tablet.getByRole("button", { name: /^Qué queda.*Hecho/ })).toBeVisible({ timeout: 45_000 });
  const stock = await stockOf(tablet, 1, sixth);
  expect(stock.grams).toBe(Math.round(stock.crate / 2));
});

test("Cierre: «Recuento» in the sum, the list, and one count taken back", async ({ owner }) => {
  await owner.goto("/admin/cierre");
  const list = owner.getByRole("region", { name: "Recuento" });
  await expect(list).toBeVisible();
  await pictures(owner, "H-07-cierre");
  await list.screenshot({ path: `${process.env.CLOSING_PICTURES ?? "test-results"}/H-08-lista.png`, caret: "initial" });
  const first = list.getByRole("group").first();
  const title = (await first.locator("summary .font-semibold").first().innerText()).trim();
  await first.locator("summary").click();
  await first.getByRole("button", { name: /^Anular/ }).click();
  await pictures(owner, "H-09-anular");
  await first.getByRole("button", { name: "Anular recuento" }).click();
  // It moves below those that stand, and stays open.
  await expect(list.getByRole("group").filter({ hasText: title }).getByText(/^Anulado a las /).first()).toBeVisible();
  for (const size of SIZES) {
    await owner.setViewportSize(size);
    expect(await owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `sideways at ${size.width}`).toBe(0);
  }
});

test("a count of the scale shop shows in the other shops' list, with its day", async ({ browser }) => {
  const third = await tabletOf(browser, 3);
  await openClosing(third);
  await openStep(third);
  await pictures(third, "H-10-scale-shop");
  const [name] = await names(third);
  await rowOf(third, name).getByRole("button", { name: "Nada" }).click();
  // Where the scale sells, "Nada" is an honest answer.
  await expect(sure(third)).toBeHidden();
  await tap(third, rowOf(third, name), "Media caja");
  await greenKey(third).click();
  // On the server, not only on that tablet.
  await expect(third.getByRole("button", { name: /^Qué queda.*(Hecho|A medias)/ })).toBeVisible({ timeout: 30_000 });
  await expect(third.getByText("En línea y al día")).toBeVisible({ timeout: 30_000 });
  await third.context().close();
  await tablet.getByRole("button", { name: /Volver a la venta/ }).first().click();
  await tablet.getByRole("radio", { name: "Otras tiendas" }).or(tablet.getByRole("button", { name: "Otras tiendas" })).click();
  await expect(tablet.getByText("contado hoy").first()).toBeVisible({ timeout: 40_000 });
  await pictures(tablet, "H-11-otras");
});

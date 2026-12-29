import { expect, test } from "./support/fixtures";
import { cobrarCorner, DEAF_MS, expectOneLook, openClosing, pictures, pressGreen, SIZES, tabletOf, typeAmount } from "./support/closing";
import { openTill } from "./support/till";
import type { Page } from "@playwright/test";

/** "Contar el dinero", "Dinero" and the owner's month. The demo counts the drawer in every shop. Invented figures. */

test.describe.configure({ mode: "serial" });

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

const key = async (name: string | RegExp) => {
  await tablet.getByRole("button", { name, exact: typeof name === "string" }).first().click();
  await tablet.waitForTimeout(DEAF_MS);
};
/** A closed shop shows its rows again with "Cambiar algo". */
const openStep = async () => {
  const change = tablet.getByRole("button", { name: "Cambiar algo" });
  await expect(change.or(tablet.getByRole("button", { name: /^Contar el dinero/ })).first()).toBeVisible();
  if (await change.isVisible()) await key("Cambiar algo");
  await key(/^Contar el dinero/);
};
/** The last thing missing closes the shop. */
const saved = () => expect(tablet.getByRole("button", { name: /^Contar el dinero.*Hecho/ }).or(tablet.getByRole("heading", { name: "Tienda cerrada" })).first()).toBeVisible({ timeout: 30_000 });
const look = async (name: string, page: Page = tablet) => {
  await pictures(page, name);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expectOneLook(page, size.width === 1280 ? corner : null, `${name} ${size.width}`);
  }
  await page.setViewportSize(SIZES[0]);
};

test("Dinero: a supplier paid, and taken back", async () => {
  await tablet.getByRole("button", { name: "Dinero", exact: true }).click();
  const dialog = tablet.getByRole("dialog", { name: "Dinero" });
  await expect(dialog).toBeVisible();
  await pictures(tablet, "G-01-money-empty");
  await typeAmount(tablet, "60");
  await dialog.getByRole("button", { name: /^Apuntar 60,00/ }).click();
  await expect(tablet.getByText(/^Apuntado: proveedor, 60,00/)).toBeVisible();
  await tablet.getByRole("button", { name: "Dinero", exact: true }).click();
  await pictures(tablet, "G-02-money-noted");
  await dialog.getByRole("button", { name: "Gasto o devolución" }).click();
  await typeAmount(tablet, "4,50");
  await dialog.getByRole("button", { name: /^Apuntar 4,50/ }).click();
  await tablet.getByRole("button", { name: "Dinero", exact: true }).click();
  await dialog.getByRole("button", { name: "Quitar" }).last().click();
  await expect(dialog.getByText("quitado")).toBeVisible();
  await dialog.getByRole("button", { name: "Cerrar" }).click();
});

test("«No lo sé» and a missing Bizum give no verdict", async () => {
  await openClosing(tablet);
  await openStep();
  await look("G-03-form");
  // The first count ever: nobody can fill in what the drawer opened with.
  if (await tablet.getByText("¿Con cuánto dinero se abrió?", { exact: false }).isVisible()) {
    await typeAmount(tablet, "100");
    await key("Siguiente");
  }
  await typeAmount(tablet, "31015");
  await expect(tablet.getByRole("button", { name: /^Poner 310,15/ })).toBeVisible();
  await look("G-04-comma");
  await key(/^Poner 310,15/);
  await key("Siguiente");
  // An answer moves on to the count by itself, and "Escribir el total" types into the count.
  await key("No lo sé");
  await expect(tablet.getByText("¿Cuántos billetes de 50 €?")).toBeVisible();
  await typeAmount(tablet, "300+150+22");
  await expect(tablet.getByRole("button", { name: /^50 €/ })).toContainText("472");
  await look("G-04b-long-sum");
  for (let i = 0; i < 10; i += 1) await tablet.getByRole("button", { name: /^borrar$/i }).click();
  await key("Escribir el total");
  await expect(tablet.getByRole("button", { name: /^Dinero contado/ })).toHaveAttribute("aria-pressed", "true");
  await typeAmount(tablet, "290,85");
  await pressGreen(tablet, "Ver resultado");
  await expect(tablet.getByText("Falta el Bizum.")).toBeVisible();
  await look("G-05-only-bizum-missing");
  await key("Corregir");
  // Everything is answered: a key changes nothing until a figure is chosen.
  await typeAmount(tablet, "7");
  await expect(tablet.getByText("Toca primero lo que quieras cambiar.")).toBeVisible();
  await expect(tablet.getByRole("button", { name: /^Tarjeta/ })).toContainText("310,15");
  await key(/^Tarjeta/);
  await key(/^Bizum/);
  await look("G-06-form-filled");
});

test("counted by notes and coins, the result, the change, saved", async () => {
  for (let i = 0; i < 8; i += 1) await tablet.getByRole("button", { name: /^borrar$/i }).click();
  await typeAmount(tablet, "24");
  await key("Contar por billetes y monedas");
  for (const [piece, many] of [["50 €", "2"], ["20 €", "5"], ["10 €", "4"], ["5 €", "3"], ["2 €", "9"], ["1 €", "9"], ["0,50 €", "9"]] as const) {
    await tablet.getByRole("button", { name: new RegExp(`^${piece}`) }).click();
    await typeAmount(tablet, many);
  }
  await look("G-07-pieces");
  await pressGreen(tablet, "Ver resultado");
  await look("G-08-result");
  await key("Apuntar un pago");
  await pictures(tablet, "G-09-money-from-result");
  await tablet.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();
  await key("Dejar otra cantidad");
  await look("G-10-leave");
  await pressGreen(tablet, "Ver resultado");
  await pressGreen(tablet, /^Guardar y dejar/);
  await saved();
  await look("G-11-list-done");
  await openStep();
  await look("G-12-saved");
  await tablet.getByRole("button", { name: "Pasos" }).click();
  await tablet.waitForTimeout(DEAF_MS);
});

test("offline: the result at once, saved, and sent later; refused is said", async () => {
  await tablet.context().setOffline(true);
  await openStep();
  await key("Corregir");
  await pressGreen(tablet, "Ver resultado");
  await look("G-13-offline-result");
  await pressGreen(tablet, /^Guardar/);
  await look("G-14-offline-list");
  await tablet.context().setOffline(false);
  await expect(tablet.getByText("En línea y al día")).toBeVisible({ timeout: 30_000 });
  await tablet.route("**/api/pos/events", (route) => route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: { code: "ENTRY_DAY_NOT_ALLOWED", message: "Ese día ya no se puede cambiar desde aquí." } }) }));
  await openStep();
  await key("Corregir");
  await pressGreen(tablet, "Ver resultado");
  await pressGreen(tablet, /^Guardar/);
  // The list leads to it.
  await expect(tablet.locator("[data-green-key]")).toHaveText("Revisar", { timeout: 30_000 });
  await pictures(tablet, "G-15-refused-list");
  await pressGreen(tablet, "Revisar");
  await look("G-15-refused");
  await tablet.unroute("**/api/pos/events");
  // Given up, and the shop is closed with what is there: while the day runs Cierre has its table once a shop has closed.
  await key("Quitar");
  await key("Sí, quitar");
  await key("Terminar");
  await key("Terminar así");
  await expect(tablet.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await expect(tablet.getByText("Todo enviado.")).toBeVisible({ timeout: 30_000 });
});

test("a payment noted while an earlier evening is counted is of that evening", async ({ owner }) => {
  const day = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  const sent: { kind: string; day: string }[] = [];
  owner.on("request", (r) => {
    if (r.url().endsWith("/api/pos/events")) sent.push(r.postDataJSON());
  });
  await owner.goto(`/pos/3?cerrar=${day}&paso=dinero`);
  await expect(owner.getByRole("heading", { level: 1, name: "Contar el dinero" })).toBeVisible();
  await owner.waitForTimeout(DEAF_MS);
  const correct = owner.getByRole("button", { name: "Corregir" });
  if (await correct.isVisible()) await correct.click();
  await owner.getByRole("button", { name: "Apuntar", exact: true }).click();
  const dialog = owner.getByRole("dialog", { name: /^Dinero del / });
  await expect(dialog.getByRole("button", { name: "Otra salida" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Otra entrada" })).toBeVisible();
  await pictures(owner, "G-22-money-earlier-day");
  // The form behind it has a pad of its own.
  for (const digit of "12") await dialog.getByRole("button", { name: digit, exact: true }).click();
  await dialog.getByRole("button", { name: /^Apuntar 12,00/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => sent.map((e) => [e.kind, e.day])).toEqual([["cash_movement", day]]);
});

test("the owner: the column in Cierre and the month, with its gaps", async ({ owner }) => {
  await owner.goto("/admin/cierre");
  await expect(owner.getByRole("columnheader", { name: "Contar el dinero" }).or(owner.getByText("Contar el dinero")).first()).toBeVisible();
  await pictures(owner, "G-16-cierre");
  // The shop's evening has the drawer's sum, every count and the way to the month.
  await owner.getByRole("table", { name: "El día de cada tienda" }).getByRole("button", { name: "Tienda 3" }).click();
  const evening = owner.getByRole("dialog", { name: /^Tienda 3, / });
  await expect(evening.getByText(/^Contado \d+ (vez|veces)$/)).toBeVisible();
  await expect(evening.getByRole("link", { name: "Ver el mes" })).toBeVisible();
  await pictures(owner, "G-21-shop-evening");
  await evening.getByRole("button", { name: "Cerrar" }).click();
  await owner.goto("/admin/cierre/dinero?tienda=3");
  await expect(owner.getByRole("heading", { level: 1, name: /^Dinero de la Tienda 3/ })).toBeVisible();
  await pictures(owner, "G-17-month");
  // The chosen shop must be read: what is written on it is not the colour behind it.
  for (const shop of [1, 2, 3]) {
    await owner.goto(`/admin/cierre/dinero?tienda=${shop}`);
    const chosen = owner.getByRole("navigation", { name: "Tienda" }).getByRole("link", { name: `Tienda ${shop}` });
    await expect(chosen).toHaveAttribute("aria-current", "page");
    const [ink, behind] = await chosen.evaluate((a) => [getComputedStyle(a).color, getComputedStyle(a).backgroundColor]);
    expect([shop, ink]).toEqual([shop, "rgb(255, 255, 255)"]);
    expect(behind).not.toBe(ink);
    await pictures(owner, `G-20-month-tienda-${shop}`);
  }
  await owner.goto("/admin/cierre/dinero?tienda=3");
  await expect(owner.getByRole("heading", { level: 1, name: /^Dinero de la Tienda 3/ })).toBeVisible();
  await owner.locator("details summary").first().click();
  await pictures(owner, "G-18-month-day");
  await owner.goto("/admin/cierre/dinero?tienda=1&mes=2026-06");
  await expect(owner.getByText(/^Todavía no se ha contado el dinero en /)).toBeVisible();
  await pictures(owner, "G-19-month-empty");
});

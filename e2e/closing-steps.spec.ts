import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { DEAF_MS, greenKey, openClosing, picture, pictures, pressGreen, tabletOf, typeAmount } from "./support/closing";
import { enableScaleSimulator, openTill, ticket, weighAndTap } from "./support/till";

/**
 * The frame of "Cerrar tienda" with steps in it, before the real ones exist: the example steps of
 * tests/support/example-steps. They are not in the product, so this runs only by hand:
 *   node tests/support/example-steps/use.mjs on
 *   EXAMPLE_STEPS=1 npx playwright test e2e/closing-steps.spec.ts     (on a new DEMO_DATA_DIR: an evening closes once)
 *   node tests/support/example-steps/use.mjs off
 */
test.skip(process.env.EXAMPLE_STEPS !== "1", "only with the example steps (see above)");
test.describe.configure({ mode: "serial" });

const EVENTS = "/api/pos/events";
const listRow = (page: Page, title: string) => page.locator("section button, section div").filter({ has: page.getByText(title, { exact: true }) }).first();

function sentKinds(page: Page): string[] {
  const kinds: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith(EVENTS)) kinds.push((r.postDataJSON() as { kind: string }).kind);
  });
  return kinds;
}

test("Tienda 1, a customer in the middle: two taps, and the step, its figures and the ticket are there", async ({ till }) => {
  test.setTimeout(120_000);
  await openTill(till);
  await enableScaleSimulator(till);
  await weighAndTap(till, "Naranja", 500);
  await weighAndTap(till, "Lechuga", 250);
  await openClosing(till);
  await expect(till.getByText(/^Hay un ticket sin cobrar de /)).toBeVisible();
  await expect(till.getByRole("heading", { name: "Faltan 2 pasos" })).toBeVisible();
  await pictures(till, "02-list-shop1-open-ticket");

  await till.getByRole("button", { name: /^Contar el dinero/ }).first().click();
  await till.waitForTimeout(DEAF_MS);
  await till.getByRole("button", { name: "No lo sé" }).click();
  await typeAmount(till, "282,25+");
  await till.context().setOffline(true);

  await till.getByRole("button", { name: "Volver a la venta" }).click(); // one tap out
  await expect(ticket(till).getByRole("listitem")).toHaveCount(2);
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(till).getByText(/^Cobrado /)).toBeVisible();
  await till.getByRole("button", { name: "Cerrar tienda" }).click(); // one back
  await expect(till.getByRole("heading", { level: 1, name: "Contar el dinero" })).toBeVisible();
  await expect(till.getByText("282,25 €").first()).toBeVisible();
  await picture(till, "05-step-offline");

  await till.context().setOffline(false);
  await expect(till.getByText("En línea y al día", { exact: true })).toBeVisible({ timeout: 20_000 });
  await till.reload();
  await openClosing(till);
  await expect(till.getByRole("heading", { level: 1, name: "Contar el dinero" })).toBeVisible();
  await expect(till.getByText("282,25 €").first()).toBeVisible();
  await till.getByRole("button", { name: "Pasos" }).click();
  await expect(listRow(till, "Contar el dinero")).toContainText("A medias");
});

test("Tienda 3, the whole evening without a network: saving the last step closes the shop, once", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await tabletOf(browser, 3);
  const sent = sentKinds(page);
  await openClosing(page);
  await page.context().setOffline(true);

  await pressGreen(page, "Contar qué queda");
  const keys = page.getByRole("button", { name: "Nada", exact: true });
  const products = await keys.count();
  expect(products).toBeGreaterThan(0);
  for (let i = 0; i < products - 1; i++) await keys.nth(i).click();
  await expect(greenKey(page)).toBeDisabled();
  // Left with one to go: what was counted is kept and on its way.
  await page.getByRole("button", { name: "Pasos" }).click();
  await expect(listRow(page, "Qué queda")).toContainText(`${products - 1} de ${products}`);
  await expect(listRow(page, "Qué queda")).toContainText("A medias");
  await pictures(page, "07-list-half-offline");
  await page.waitForTimeout(DEAF_MS);
  await pressGreen(page, "Contar qué queda");
  await keys.nth(products - 1).click();
  await pressGreen(page, "Listo");
  await expect(listRow(page, "Qué queda")).toContainText("Sin enviar");

  // Between midnight and 06:00 the demo's evening has a total already: it is put right then.
  await page.getByRole("button", { name: /^Ventas de la balanza/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ventas de la balanza" })).toBeVisible();
  await typeAmount(page, "282,25+310,15");
  await pressGreen(page, /^Apuntar 592,40\s€$/);
  await expect(listRow(page, "Ventas de la balanza")).toContainText("592,40");

  // "Terminar" while something is missing asks once, and "Volver" leaves all as it was.
  await page.getByRole("button", { name: "Terminar", exact: true }).click();
  await expect(page.getByText("Falta: contar el dinero. ¿Terminar así?")).toBeVisible();
  await expect(greenKey(page)).toHaveCount(0);
  await pictures(page, "08-finish-question");
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: "Volver", exact: true }).last().click();
  await page.waitForTimeout(DEAF_MS);

  await pressGreen(page, "Contar el dinero");
  await page.getByRole("button", { name: "No lo sé" }).click();
  await typeAmount(page, "290,85");
  await page.waitForTimeout(DEAF_MS);
  // A tired thumb taps twice: the second one presses nothing of what comes after.
  await greenKey(page).dblclick();
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  // The two counts, the total, the drawer and the closing: each once.
  await expect(page.getByText(/^Quedan 5 cosas por enviar\. Se envían solas/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Terminar", exact: true })).toHaveCount(0);
  await expect(greenKey(page)).toHaveCount(0);
  await pictures(page, "09-closed-offline");

  sent.length = 0;
  await page.context().setOffline(false);
  await expect(page.getByText("Todo enviado.")).toBeVisible({ timeout: 30_000 });
  expect(sent.at(-1)).toBe("day_finish");
  expect(sent.filter((k) => k === "day_finish")).toHaveLength(1);
  await pictures(page, "10-closed");

  // It is there after a reload, and what is changed is saved without closing again.
  await page.reload();
  await openClosing(page);
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await page.getByRole("button", { name: "Cambiar algo" }).click();
  await expect(page.getByRole("heading", { name: /^Cerrada a las \d\d:\d\d$/ })).toBeVisible();
  await pictures(page, "11-changing");
  await page.waitForTimeout(DEAF_MS);
  sent.length = 0;
  await page.getByRole("button", { name: /^Ventas de la balanza/ }).click();
  await page.waitForTimeout(DEAF_MS);
  await typeAmount(page, "595,60");
  await pressGreen(page, /^Apuntar 595,60\s€$/);
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await expect.poll(() => sent).toEqual(["scale_sales"]);
  await page.context().close();
});

test("asked and refused: the row says it, the green key leads there, and the step opens on it", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await tabletOf(browser, 3);
  await page.route(`**${EVENTS}`, (route) => {
    const { kind } = route.request().postDataJSON() as { kind: string };
    if (kind === "scale_sales") return route.fulfill({ status: 422, json: { error: { code: "INVALID_PAYLOAD", message: "Ese periodo pisa otro cierre ya guardado." } } });
    return route.continue();
  });
  await openClosing(page);
  await page.getByRole("button", { name: "Cambiar algo" }).click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: /^Ventas de la balanza/ }).click();
  await page.waitForTimeout(DEAF_MS);
  await typeAmount(page, "600");
  await pressGreen(page, /^Apuntar 600,00\s€$/);
  await expect(listRow(page, "Ventas de la balanza")).toContainText("No se pudo guardar");
  await pictures(page, "12-refused-list");
  await pressGreen(page, "Revisar");
  await expect(page.getByText("Ese periodo pisa otro cierre ya guardado.")).toBeVisible();
  await pictures(page, "13-refused-step");
  await page.getByRole("button", { name: "Corregir" }).click();
  await expect(greenKey(page)).toHaveText(/^Apuntar 600,00\s€$/);
  await page.unroute(`**${EVENTS}`);
  await page.waitForTimeout(DEAF_MS);
  await pressGreen(page, /^Apuntar 600,00\s€$/);
  await expect(listRow(page, "Ventas de la balanza")).toContainText("600,00");
  await expect(page.getByText("Todo enviado.")).toBeVisible({ timeout: 20_000 });
  await page.context().close();
});

test("a tablet that cannot store keeps the form and says so once", async ({ browser }) => {
  const page = await tabletOf(browser, 2);
  await openClosing(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    Object.assign(window, { mend: () => (IDBObjectStore.prototype.put = put) });
    IDBObjectStore.prototype.put = function () {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: /^Contar el dinero/ }).first().click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: "No lo sé" }).click();
  await typeAmount(page, "150");
  await pressGreen(page, "Guardar y dejar 100,00 €".replace(" €", " €"));
  await expect(page.getByText("No se pudo guardar en la tablet. Apúntalo en papel.")).toBeVisible();
  await expect(page.getByText(/^150,00\s€$/).first()).toBeVisible();
  await pictures(page, "14-not-stored");
  await page.evaluate(() => (window as unknown as { mend: () => void }).mend());
  await page.getByRole("button", { name: "Probar otra vez" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Cerrar tienda" })).toBeVisible();
  await expect(listRow(page, "Contar el dinero")).toContainText(/contado|falta el Bizum/);
  await page.context().close();
});

test("the owner opens any shop's evening from Cierre, puts it right and goes back there", async ({ owner }) => {
  const day = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  await owner.goto(`/pos/3?cerrar=${day}&paso=ventas`);
  await expect(owner.getByRole("heading", { level: 1, name: "Ventas de la balanza" })).toBeVisible();
  await expect(owner.getByRole("button", { name: "Volver a la venta" })).toHaveCount(0);
  await picture(owner, "15-owner-step");
  await owner.getByRole("button", { name: "Pasos" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: /^(Terminar el|Cerrar tienda)/ })).toBeVisible();
  await expect(listRow(owner, "Qué queda")).toHaveCount(0);
  await pictures(owner, "16-owner-list");
  await owner.getByRole("link", { name: "Volver al cierre" }).click();
  await expect(owner).toHaveURL(new RegExp(`/admin/cierre\\?dia=${day}$`), { timeout: 15_000 });
});

test("next morning the till offers the evening nobody finished, once, and «Ahora no» hides it", async ({ till }) => {
  test.setTimeout(90_000);
  // The poll says it is 09:00 and that this shop has counted its drawer before.
  await till.route("**/api/pos/inventory?v=2*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.server_time = `${body.closing.today}T09:00:00+01:00`;
    Object.assign(body.closing.days[0], { finished_at: null, state: "detail", cash: { status: "none", cash_in: 0, cash_out: 0 } });
    body.closing.days[0].float.counted_before = true;
    await route.fulfill({ response, json: body });
  });
  await openTill(till);
  const line = till.getByText(/^El \S+ \d+ quedó sin terminar: falta contar el dinero\.$/);
  await expect(line).toBeVisible({ timeout: 20_000 });
  await pictures(till, "18-unfinished-line");
  await till.getByRole("button", { name: /^Terminar el / }).click();
  await expect(till.getByRole("heading", { level: 1, name: /^Terminar el / })).toBeVisible();
  await expect(till.getByRole("radiogroup", { name: "Día" })).toBeVisible();
  await expect(listRow(till, "Qué queda")).toHaveCount(0);
  await pictures(till, "19-unfinished-list");
  await till.getByRole("radio", { name: /^Hoy, / }).click();
  await expect(till.getByRole("heading", { level: 1, name: "Cerrar tienda" })).toBeVisible();
  await till.getByRole("button", { name: "Volver a la venta" }).click();
  await till.getByRole("button", { name: "Ahora no" }).click();
  await expect(line).toBeHidden();
});

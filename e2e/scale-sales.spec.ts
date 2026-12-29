import { expect, test } from "./support/fixtures";
import { cobrarCorner, DEAF_MS, expectOneLook, greenKey, openClosing, pictures, pressGreen, SIZES, tabletOf, typeAmount } from "./support/closing";
import { openTill } from "./support/till";
import type { Page } from "@playwright/test";

/** "Ventas de la balanza" on Tienda 3, which sells on its own scale. The seed has typed its last evenings. */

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
  await tablet.getByRole("button", { name }).click();
  await tablet.waitForTimeout(DEAF_MS);
};
const openStep = () => key(/^Ventas de la balanza/);
const look = async (name: string) => {
  await pictures(tablet, name);
  for (const size of SIZES) {
    await tablet.setViewportSize(size);
    await expectOneLook(tablet, size.width === 1280 ? corner : null, `${name} ${size.width}`);
  }
  await tablet.setViewportSize(SIZES[0]);
};
/** What the hint under the row says the last evening took, in cents. */
const lastTotal = async () => Math.round(Number((await tablet.getByText(/^El .+: [\d.]+,\d\d\s€$/).first().innerText()).replace(/^.*: /, "").replace(/[^\d,]/g, "").replace(",", ".")) * 100);
const text = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Before 06:00 the closing is yesterday's, which the seed has typed already: then its figure is changed. */
async function emptyForm(): Promise<void> {
  const change = tablet.getByRole("button", { name: "Cambiar" });
  const pad = tablet.getByRole("button", { name: /^borrar$/i });
  await expect(change.or(pad).first()).toBeVisible();
  if (!(await change.isVisible())) return;
  await change.click();
  for (let i = 0; i < 9; i += 1) await pad.click();
}

test("a normal evening: the figure, the green key, and one question", async () => {
  await openClosing(tablet);
  await openStep();
  await emptyForm();
  await look("E-01-empty");
  const figure = text((await lastTotal()) - 2_000);
  let taps = 2; // "Cerrar tienda" and the step's row
  await typeAmount(tablet, figure);
  taps += figure.length;
  await look("E-02-typed");
  await pressGreen(tablet, /^Apuntar /);
  taps += 1;
  await expect(tablet.getByText("¿Está ya borrado el total en la balanza?")).toBeVisible();
  await look("E-03-cleared");
  await key("Sí, está borrado");
  taps += 1;
  console.info(`taps of a normal evening: ${taps} (${figure.length} of them the figure ${figure})`);
  await expect(tablet.getByRole("button", { name: /^Ventas de la balanza.*Hecho/ })).toBeVisible();
  await look("E-04-list-done");
});

test("opened again, changed: a late sale, and what stood before stays in sight", async () => {
  await openStep();
  await expect(tablet.getByText(/, guardado a las /)).toBeVisible();
  await look("E-05-saved");
  await key("Cambiar");
  await typeAmount(tablet, "+3,20");
  await pressGreen(tablet, /^Apuntar /);
  await key("Sí, está borrado");
  await openStep();
  await expect(tablet.getByText(/^Antes: /).first()).toBeVisible();
  await look("E-06-changed");
});

test("the questions: far too high, the same paper again, half as much again, nothing sold, two scales", async () => {
  await key("Cambiar");
  const clear = async () => {
    for (let i = 0; i < 16; i += 1) await tablet.getByRole("button", { name: /^borrar$/i }).click();
  };
  const ask = async (figure: string, question: RegExp, name: string) => {
    await clear();
    await typeAmount(tablet, figure);
    await pressGreen(tablet, /^Apuntar /);
    await expect(tablet.getByText(question).first()).toBeVisible();
    await look(name);
    await tablet.getByRole("button", { name: /^(Total cobrado|Balanza 1)/ }).first().click();
  };
  const last = await lastTotal();
  await ask(text(last * 10), /es mucho más que un día normal/, "E-07-much-higher");
  await ask(text(last), /es justo lo/, "E-08-repeat");
  await ask(text(last * 2 - 1_000), /¿Este total lleva también/, "E-09-not-reset");
  await clear();
  await typeAmount(tablet, text(last - 1_000));
  await tablet.getByRole("button", { name: "Otra balanza" }).click();
  await tablet.getByRole("button", { name: /^Balanza 2/ }).click();
  await look("E-10-two-scales");
  await tablet.getByRole("button", { name: "¿Qué número es?" }).click();
  await look("E-11-help");
  await tablet.getByRole("button", { name: "¿Qué número es?" }).click();
  await typeAmount(tablet, "88,50");
  await pressGreen(tablet, /^Apuntar /);
  await expect(tablet.getByText("¿Están ya borradas las dos?")).toBeVisible();
  await look("E-12-both-cleared");
  await key("No, o no lo sé");
  await expect(tablet.getByText("¿Cuál falta?")).toBeVisible();
  await look("E-13-which");
  await tablet.getByRole("button", { name: "Balanza 2", exact: true }).click();
  await tablet.waitForTimeout(DEAF_MS);
});

test("offline: the same questions, and it goes when the network is back; refused is said", async () => {
  await tablet.context().setOffline(true);
  await openStep();
  await key("Cambiar");
  await typeAmount(tablet, "+1,00");
  await pressGreen(tablet, /^Apuntar /);
  await look("E-14-offline-question");
  await key("Sí, las dos");
  await expect(tablet.getByRole("button", { name: /^Ventas de la balanza.*Sin enviar/ })).toBeVisible();
  await look("E-15-offline-list");
  await tablet.context().setOffline(false);
  await expect(tablet.getByRole("button", { name: /^Ventas de la balanza.*Hecho/ })).toBeVisible({ timeout: 30_000 });
  await tablet.route("**/api/pos/events", (route) => route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: { code: "INVALID_PAYLOAD", message: "Ese periodo pisa otro cierre ya guardado." } }) }));
  await openStep();
  await key("Cambiar");
  await typeAmount(tablet, "+1,00");
  await pressGreen(tablet, /^Apuntar /);
  await key("Sí, las dos");
  await expect(tablet.getByRole("button", { name: /^Ventas de la balanza.*No se pudo guardar/ })).toBeVisible({ timeout: 30_000 });
  await openStep();
  await look("E-16-refused");
  await tablet.unroute("**/api/pos/events");
  await expect(greenKey(tablet)).toHaveCount(0);
});

test("the first evening ever asks how many scales there are", async ({ browser }) => {
  const fresh = await tabletOf(browser, 3);
  // The seed has typed evenings: the tablet is told there are none, as in a shop that starts.
  await fresh.route("**/api/pos/inventory*", async (route) => {
    const response = await route.fetch();
    const poll = await response.json();
    if (poll.closing) {
      poll.closing.scale_totals = [];
      for (const day of poll.closing.days) day.booking = null;
    }
    await route.fulfill({ response, json: poll });
  });
  await openClosing(fresh);
  // The next poll brings the empty history.
  await fresh.waitForTimeout(12_000);
  await fresh.getByRole("button", { name: /^Ventas de la balanza/ }).click();
  await expect(fresh.getByText("¿Cuántas balanzas cobran en esta tienda?")).toBeVisible();
  await pictures(fresh, "E-17-first-ever");
  await fresh.waitForTimeout(DEAF_MS);
  await fresh.getByRole("button", { name: "2", exact: true }).click();
  await pictures(fresh, "E-18-first-ever-two");
  await fresh.context().close();
});

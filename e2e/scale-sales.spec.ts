import { randomUUID } from "node:crypto";
import { addDays, madridToday } from "@/lib/time";
import { expect, test } from "./support/fixtures";
import { cobrarCorner, DEAF_MS, expectOneLook, greenKey, openClosing, picture, pictures, pressGreen, SIZES, tabletOf, typeAmount } from "./support/closing";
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
  // A ticket of today in Tienda 3 (day-close.spec.ts makes one) rightly keeps the step from the staff. Said at once, in place of a
  // minute of waiting for a key that will not come.
  const today = await tablet.request.get("/api/pos/inventory?v=2&shop=3");
  const { closing } = (await today.json()) as { closing?: { days: Array<{ tickets: { count: number } }> } };
  expect(closing?.days[1]?.tickets.count ?? 0, "this spec needs a demo database no other spec has sold in: npm run test:e2e").toBe(0);
});
test.afterAll(() => tablet.context().close());

/** The owner's screen in the tablet's and the phone's size, pictured and never sideways. */
async function eachSize(page: Page, name: string): Promise<void> {
  for (const size of [SIZES[0], SIZES[2]]) {
    await page.setViewportSize(size);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name).toBe(0);
    await picture(page, name);
  }
  await page.setViewportSize(SIZES[0]);
}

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

test("the owner adds the products of one evening in Cierre: by keyboard, pasted, nothing lost on leaving", async ({ owner, till }) => {
  // The last evening before today that has a total of its own (the shop may have been shut).
  let day = "";
  for (let back = 2; back <= 8 && day === ""; back += 1) {
    const tried = addDays(madridToday(), -back);
    await owner.goto(`/admin/cierre/productos?tienda=3&dia=${tried}`);
    if (await owner.getByRole("heading", { name: "Las líneas" }).isVisible()) day = tried;
  }
  await owner.goto(`/admin/cierre?dia=${day}&tienda=3`);
  await owner.getByRole("dialog").getByRole("link", { name: /^(Añadir|Cambiar) productos$/ }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Productos de la balanza" })).toBeVisible();
  const total = Math.round(Number((await owner.getByText(/^Total cobrado: /).locator("strong").innerText()).replace(/[^\d,]/g, "").replace(",", ".")) * 100);
  const save = owner.getByRole("button", { name: "Guardar productos" });
  await expect(save).toBeDisabled();
  await eachSize(owner, "F-01-empty");

  // Forty lines from a paper, pasted: the money adds up to the total, to the cent.
  const names = await owner.getByRole("combobox").first().locator("optgroup option").allInnerTexts();
  const cents = Array.from({ length: 40 }, (_, i) => (i < 39 ? Math.floor(total / 40) : total - 39 * Math.floor(total / 40)));
  await owner.getByRole("button", { name: "Pegar lista" }).click();
  await owner.getByRole("textbox", { name: /^Una línea por producto/ }).fill(cents.map((c, i) => `${200 + i}\t1,000\t${text(c)}`).join("\n"));
  await owner.getByRole("button", { name: "Poner las líneas" }).click();
  await expect(owner.getByText("Línea 200: falta decir qué producto es.").first()).toBeVisible();

  // Three of them by hand: the codes the shop does not know yet are asked, by keyboard.
  const product = (code: number) => owner.getByRole("combobox", { name: `Producto, código ${code}` });
  for (let i = 0; i < 40; i += 1) await product(200 + i).selectOption(i === 39 ? "No está en Huerta" : { label: names[i % names.length] });
  await owner.getByRole("textbox", { name: "Artículos distintos" }).fill("40");
  await owner.getByRole("textbox", { name: "Suma de pesos, kg" }).fill("40,000");
  await owner.getByRole("textbox", { name: "Artículos distintos" }).press("Enter");
  await expect(owner.getByRole("textbox", { name: "Suma de pesos, kg" })).toBeFocused();
  await owner.getByRole("textbox", { name: "Suma de importes, €" }).fill(text(total + 100));
  await expect(owner.getByRole("group", { name: "Sin explicar" })).toContainText(/faltan 1,00/);

  // Closing the window by mistake loses nothing.
  await owner.reload();
  await expect(owner.getByRole("textbox", { name: "Artículos distintos" })).toHaveValue("40");
  await expect(owner.getByRole("textbox", { name: "Importe en euros, código 200" })).toHaveValue(text(cents[0]));
  await eachSize(owner, "F-02-typed");

  await owner.getByRole("textbox", { name: "Suma de importes, €" }).fill(text(total));
  await expect(save).toBeEnabled();
  await save.click();
  await expect(owner.getByRole("dialog")).toContainText("Sin artículo conocido");
  await eachSize(owner, "F-03-confirm");
  await owner.getByRole("dialog").getByRole("button", { name: "Guardar productos" }).click();
  await expect(owner.getByText("40 líneas guardadas.")).toBeVisible();
  await eachSize(owner, "F-04-saved");

  // Opened again: what was saved is there, and the key of the evening says so.
  await owner.goto(`/admin/cierre?dia=${day}&tienda=3`);
  await owner.getByRole("dialog").getByRole("link", { name: "Cambiar productos" }).click();
  await expect(owner.getByText("Este día ya tiene productos.", { exact: false })).toBeVisible();
  await expect(owner.getByRole("textbox", { name: "Importe en euros, código 200" })).toHaveValue(text(cents[0]));
  await owner.getByRole("textbox", { name: "Importe en euros, código 200" }).press("Enter");
  await expect(owner.getByRole("textbox", { name: "Peso en kg, código 201" })).toBeFocused();
  await eachSize(owner, "F-05-again");

  // Changing that total on the tablet: the owner is told first, and can go back.
  await owner.goto(`/pos/3?cerrar=${day}&paso=ventas`);
  const atStake = owner.getByText("Este total tiene 40 productos apuntados.", { exact: false });
  await expect(atStake).toBeVisible();
  await eachSize(owner, "F-07-before-changing");
  await owner.getByRole("button", { name: "Cambiar", exact: true }).click();
  const back = owner.getByRole("button", { name: "Dejarlo como está" });
  await expect(atStake).toBeVisible();
  await expect(back).toBeVisible();
  await eachSize(owner, "F-08-changing");
  await back.click();
  await expect(owner.getByRole("button", { name: "Cambiar", exact: true })).toBeVisible();
  await owner.goto(`/admin/cierre/productos?tienda=3&dia=${day}`);
  await expect(owner.getByText("Este día ya tiene productos.", { exact: false })).toBeVisible();

  // Saved again over itself, then the total is put right: the lines went with the old one and are offered again.
  await owner.getByRole("button", { name: "Guardar productos" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Guardar productos" }).click();
  await expect(owner.getByText("40 líneas guardadas.")).toBeVisible();
  const entry = { shop_id: 3, day, occurred_at: new Date().toISOString(), sent_at: new Date().toISOString(), unsent_sales: 0, kind: "scale_sales" };
  const scales = [{ scale_no: 1, printed_total: (total + 200) / 100, was_reset: true, deducts: false }];
  const answers = { much_higher: "yes", much_lower: "yes", repeat: "yes_today", includes_previous: "only_today", skipped_day: "only_today", later_total: "only_its_own" };
  const asked = await owner.request.post("/api/pos/events", { data: { ...entry, event_id: randomUUID(), payload: { day_from: day, scales, answers } } });
  const replaces = (await asked.json()).error.details.data.booking_id as string;
  const corrected = await owner.request.post("/api/pos/events", { data: { ...entry, event_id: randomUUID(), payload: { day_from: day, replaces, scales, answers } } });
  expect(corrected.status()).toBe(200);
  await owner.goto(`/admin/cierre/productos?tienda=3&dia=${day}`);
  await expect(owner.getByText("El total se cambió después de apuntar los productos", { exact: false })).toBeVisible();
  await expect(owner.getByRole("textbox", { name: "Importe en euros, código 200" })).toHaveValue(text(cents[0]));
  await expect(owner.getByRole("group", { name: "Sin explicar" })).toContainText(/Total cobrado\s*faltan 2,00/);
  await eachSize(owner, "F-06-total-corrected");

  // The owner's alone.
  await till.goto(`/admin/cierre/productos?tienda=3&dia=${day}`);
  await expect(till).toHaveURL(/\/login/);
});

import { expect, test } from "./support/fixtures";
import { DEAF_MS, openClosing, pictures, pressGreen, typeAmount } from "./support/closing";
import { enableScaleSimulator, openTill, ticket, weighAndTap } from "./support/till";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import type { ShopId } from "@/lib/contracts";
import { e2eEnv } from "./env";
import { enterPin } from "./support/login";

/**
 * "Cerrar tienda" where the shop sells on the tablet, and what is left when somebody stops halfway. Each case
 * needs a new demo database, and the sales it charges must fall on the day being closed: run it after 06:00.
 */

test.describe.configure({ mode: "serial" });

/**
 * To run it at night: a script that puts Date some hours ahead, given to the server with NODE_OPTIONS="--require …"
 * and to every browser here, or the pages would not match the server's.
 */
const later = process.env.LATER_CLOCK;
const shifted = async (context: BrowserContext) => {
  if (later) await context.addInitScript({ path: later });
};

/** A tablet of its own for `shop`, on the same clock. */
async function tablet(browser: Browser, shop: ShopId): Promise<Page> {
  const context = await browser.newContext();
  await shifted(context);
  const page = await context.newPage();
  await page.goto(`/pos/${shop}`);
  await enterPin(page, e2eEnv().staffPin);
  await expect(page.locator("[data-till]")).toBeVisible();
  return page;
}

const key = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name, exact: typeof name === "string" }).first().click();
  await page.waitForTimeout(DEAF_MS);
};
const sell = async (page: Page, grams: number, pay?: "Bizum") => {
  await weighAndTap(page, "Naranja", grams);
  if (pay) await ticket(page).getByRole("radio", { name: pay }).click();
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(page).getByText(/^Cobrado /)).toBeVisible();
};
const euros = (text: string) => Number(/([\d.]+,\d\d)\s€/.exec(text)![1].replace(/\./g, "").replace(",", "."));
const typed = (eur: number) => eur.toFixed(2).replace(".", ",");
const cobrado = async (page: Page) => euros(await page.getByText("Cobrado", { exact: true }).locator("xpath=ancestor::div[2]").innerText());
/** What the tickets say was paid by Bizum; 0 where it is not filled in. */
const byBizum = async (page: Page) => {
  const row = await page.getByRole("button", { name: /^Bizum/ }).innerText();
  return row.includes("según los tickets") ? euros(row) : 0;
};

/** Opening 100, card and Bizum as they are, and the total counted. */
async function count(page: Page, counted: (takings: number, bizum: number) => number): Promise<void> {
  const first = page.getByText("¿Con cuánto dinero se abrió?", { exact: false });
  await expect(page.getByText("Cobrado", { exact: true })).toBeVisible();
  if (await first.isVisible()) {
    await typeAmount(page, "100");
    await key(page, "Siguiente");
  }
  await key(page, /^Tarjeta/);
  const [takings, bizum] = [await cobrado(page), await byBizum(page)];
  await key(page, "Nada");
  // Where the Bizum is known the cursor is at the count already.
  if (await page.getByRole("button", { name: /^50 €/ }).isVisible()) await key(page, "Escribir el total");
  else await key(page, /^Dinero contado/);
  await typeAmount(page, typed(counted(takings, bizum)));
}

test("a shop that sells on the tablet: one sale still unsent, and one charged after the count", async ({ till }) => {
  test.setTimeout(150_000);
  await shifted(till.context());
  await openTill(till);
  await enableScaleSimulator(till);
  await sell(till, 1_000);
  await till.context().setOffline(true);
  // By Bizum, and only this tablet knows of it: it is in the takings and in the Bizum, or in neither.
  await sell(till, 2_000, "Bizum");
  await openClosing(till);
  await key(till, /^Contar el dinero/);
  let takings = 0;
  await count(till, (t, bizum) => 100 + (takings = t) - bizum);
  await pictures(till, "T1-01-form-offline");
  await pressGreen(till, "Ver resultado");
  // Both sales are in, the unsent one too.
  await pictures(till, "T1-02-result-offline");
  const off = await till.getByRole("status").filter({ hasText: /Cuadra|Faltan|Sobran/ }).first().innerText();
  await pressGreen(till, /^Guardar/);
  await till.context().setOffline(false);
  await expect(till.getByText("Todo enviado.").or(till.getByText("En línea y al día")).first()).toBeVisible({ timeout: 45_000 });
  await till.getByRole("button", { name: "Volver a la venta" }).first().click();
  await sell(till, 500);
  const late = euros(await ticket(till).getByText(/^Cobrado /).innerText());
  await openClosing(till);
  const change = till.getByRole("button", { name: "Cambiar algo" });
  if (await change.isVisible()) await key(till, "Cambiar algo");
  await key(till, /^Contar el dinero/);
  await expect(till.getByText(`Después de contar se cobraron ${typed(late)}`, { exact: false })).toBeVisible({ timeout: 45_000 });
  await pictures(till, "T1-03-saved-with-a-late-sale");
  expect(off).toContain("Cuadra");
  // The server's answer is the one the tablet gave: the late sale changed nothing.
  await expect(till.getByRole("status").filter({ hasText: /Cuadra|Faltan|Sobran/ }).first()).toHaveText(off);
  console.info(`takings ${takings}, verdict "${off.trim()}", charged after the count ${late}`);
});

test("«Terminar» keeps a total that only lacks its last answer, and never half a count", async ({ browser }) => {
  test.setTimeout(150_000);
  const page = await tablet(browser, 3);
  const sent: { kind: string; payload: { scales?: { was_reset?: boolean; printed_total?: number }[] } }[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/pos/events")) sent.push(r.postDataJSON());
  });
  await openClosing(page);
  await key(page, /^Contar el dinero/);
  await typeAmount(page, "55");
  await key(page, "Pasos");
  await key(page, /^Ventas de la balanza/);
  await typeAmount(page, "592,40");
  await pressGreen(page, /^Apuntar /);
  await key(page, "Pasos");
  await pictures(page, "T3-01-list-halfway");
  await key(page, "Terminar");
  await expect(page.getByText(/¿Terminar así\?/)).toBeVisible();
  await pictures(page, "T3-02-finish-anyway");
  await expect.poll(() => sent.map((e) => e.kind)).toEqual(["scale_sales"]);
  expect(sent[0].payload.scales).toEqual([expect.objectContaining({ printed_total: 592.4, was_reset: false })]);
  await key(page, "Terminar así");
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await expect.poll(() => sent.map((e) => e.kind)).toEqual(["scale_sales", "day_finish"]);
  await pictures(page, "T3-03-closed");
  // The half count is still there.
  await key(page, "Cambiar algo");
  await expect(page.getByRole("button", { name: /^Contar el dinero.*A medias/ })).toBeVisible();
  await page.context().close();
});

test("a count whose result was seen goes with «Terminar», the change to leave as nobody's", async ({ browser }) => {
  test.setTimeout(150_000);
  const page = await tablet(browser, 1);
  const sent: { kind: string; payload: { float_left?: number | null } }[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/pos/events")) sent.push(r.postDataJSON());
  });
  await openClosing(page);
  const change = page.getByRole("button", { name: "Cambiar algo" });
  if (await change.isVisible()) await key(page, "Cambiar algo");
  await key(page, /^Contar el dinero/);
  await key(page, "Corregir");
  await pressGreen(page, "Ver resultado");
  await key(page, "Pasos");
  expect(sent).toEqual([]);
  // The shop is closed already: leaving a seen result stores nothing until "Terminar".
  await pictures(page, "T1-04-list-result-not-saved");
  await page.context().close();
});

test("Tienda 2, its till off after selling: the total is the owner's", async ({ owner, browser }) => {
  test.setTimeout(150_000);
  const page = await tablet(browser, 2);
  await enableScaleSimulator(page);
  await page.getByRole("radiogroup", { name: "Categoría" }).getByRole("radio", { name: "Todo" }).click();
  await sell(page, 1_000);
  await shifted(owner.context());
  await owner.goto("/admin/ajustes");
  const toggle = owner.getByRole("article", { name: "Caja de la tienda" }).getByRole("switch", { name: "Tienda 2" });
  await toggle.click();
  await owner.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await openClosing(page);
  // The row says whose it is, and is no key.
  await expect(page.getByText("Lo apunta el encargado")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Ventas de la balanza")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ventas de la balanza/ })).toHaveCount(0);
  await pictures(page, "T2-01-list-owners");
  await page.context().close();
});

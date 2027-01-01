import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { z } from "zod";
import { toCents } from "@/lib/money";
import { skippedToSentence, TODAY_UNTIL_HOUR } from "@/lib/purchase/day";
import { purchaseTitle } from "@/lib/purchase/words";
import { addDays, madridParts, madridToday } from "@/lib/time";
import { e2eEnv } from "./env";
import { expect, test } from "./support/fixtures";
import { findProduct, inventory } from "./support/till";

/**
 * "Cierre del día": the owner reaches it from the admin navigation, the day adds up, its
 * figures are the nightly report's (read as Vercel Cron reads it, without sending), and the
 * table and its CSV follow the search. A day without sales gets no verdict. From the end of
 * the day close, "Compra para mañana" shows the 04:30 advice for tomorrow, crate by crate.
 */

const NightlyReportSchema = z.object({
  report: z.object({
    shop_totals: z.array(z.object({ shop_name: z.string(), revenue: z.number(), tickets: z.number().int() })).length(3),
    combined: z.object({ revenue: z.number(), tickets: z.number().int() }),
  }),
});

/** A figure of "Por tienda" ("1.234,50", "117") as a whole number: cents, or a count. */
const whole = (text: string) => Number(text.replace(/[.,]/g, ""));

/** The rows "Ventas" and "Tickets" of "Por tienda": one figure per shop, then the shops together. */
async function byShop(owner: Page): Promise<Array<{ revenueCents: number; tickets: number }>> {
  const table = owner.getByRole("table", { name: "Los kilos y los euros del día en cada tienda" });
  const cells = async (label: string) => {
    const row = table.getByRole("row").filter({ has: owner.getByRole("rowheader", { name: label }) });
    return (await row.getByRole("cell").allInnerTexts()).map(whole);
  };
  const [revenue, tickets] = [await cells("Ventas"), await cells("Tickets")];
  return revenue.map((revenueCents, i) => ({ revenueCents, tickets: tickets[i] }));
}

test("the owner closes the day: it adds up and agrees with the nightly report", async ({ owner, request }) => {
  // One sale in every shop: a shop-day without sales per product cannot be checked.
  const orange = findProduct(await inventory(owner), "Naranja");
  if (orange === null) throw new Error("Naranja is not on sale");
  for (const shopId of [1, 2, 3]) {
    const sold = await owner.request.post("/api/pos/sales", {
      data: {
        sale_id: randomUUID(),
        shop_id: shopId,
        payment_method: "cash",
        items: [{ product_id: orange.id, grams_sold: 500, price_per_kg: orange.current_retail_price_per_kg }],
        sold_at: new Date().toISOString(),
      },
    });
    expect(sold.status(), `sale in shop ${shopId}`).toBe(200);
  }

  const response = await request.get("/api/cron/nightly-report?dry_run=1", { headers: { Authorization: `Bearer ${e2eEnv().cronSecret}` } });
  expect(response.status()).toBe(200);
  const { report } = NightlyReportSchema.parse(await response.json());

  await owner.goto("/admin");
  await owner.getByRole("navigation", { name: "Secciones del encargado" }).getByRole("link", { name: "Cierre" }).click();
  await expect(owner).toHaveURL(/\/admin\/cierre$/);
  await expect(owner.getByRole("heading", { level: 1, name: /^Cierre del / })).toBeVisible();
  // Before 06:00 the screen opens on yesterday: ask for today, whose sales were just made.
  await owner.goto(`/admin/cierre?dia=${madridToday()}`);
  await expect(owner.getByText("Cuadra al gramo, según lo registrado.")).toBeVisible();

  expect(await byShop(owner)).toEqual([...report.shop_totals, report.combined].map((s) => ({ revenueCents: toCents(s.revenue), tickets: s.tickets })));

  // The table follows the search, and so does the download.
  await owner.getByRole("searchbox", { name: "Buscar producto" }).fill("naranja");
  const table = owner.getByRole("table", { name: "Cada producto, en kilos: Las 3 tiendas" });
  const products = table.getByRole("rowheader").getByRole("button");
  await expect(products).toHaveText(["Naranja"]);
  await products.click();
  // Its own sum: one column per shop and one for the three.
  await expect(owner.getByRole("table", { name: "Naranja, tienda por tienda" }).getByRole("columnheader")).toHaveText(["Kilos", "Tienda 1", "Tienda 2", "Tienda 3", "Las 3"]);

  const downloading = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "Descargar la tabla en CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^cierre-\d{4}-\d{2}-\d{2}-filtrado\.csv$/);
  const csv = readFileSync(await download.path(), "utf8");
  expect(csv.startsWith('\uFEFF"Producto";"Categoría";"Unidad";')).toBe(true);
  const lines = csv.trimEnd().split("\r\n");
  expect(lines.map((l) => l.split(";")[0])).toEqual(['\uFEFF"Producto"', '"Naranja"', '"TOTAL"']);
});

test("a past day is shown as closed, and the day after today is not offered", async ({ owner }) => {
  await owner.goto(`/admin/cierre?dia=${madridToday()}`);
  // An open day says until when its figures go.
  const asOf = owner.getByText(/Datos hasta las\s\d{2}:\d{2}\./);
  await expect(asOf).toBeVisible();
  await expect(owner.getByRole("link", { name: /^Día siguiente/ })).toHaveCount(0);
  await owner.getByRole("link", { name: /^Día anterior/ }).click();
  await expect(owner.getByRole("link", { name: /^Día siguiente/ })).toBeVisible();
  await expect(owner).toHaveURL(/\/admin\/cierre(\?dia=\d{4}-\d{2}-\d{2})?$/);
  await expect(asOf).toHaveCount(0);

  // Before the demo's history: no sales, so no verdict and no zeros. Tienda 3 sells on its scale: its row says what is missing there.
  await owner.goto(`/admin/cierre?dia=${addDays(madridToday(), -40)}`);
  await expect(owner.getByText("La 1 y la 2 no se pueden comprobar.")).toBeVisible();
  const sold = owner.getByRole("row").filter({ has: owner.getByRole("rowheader", { name: "Ventas" }) });
  await expect(sold.getByRole("cell")).toHaveText(["s/d", "s/d", "s/d", "s/d"]);
  await expect(owner.getByText("Cuadra al gramo")).toHaveCount(0);
});

const MorningForecastSchema = z.object({
  forecast: z.object({
    closed: z.object({ event_name: z.string() }).nullable(),
    products: z.array(z.object({ product_name: z.string(), recommended_crates: z.number().int() })),
  }),
});

test("after closing, the buying screen for tomorrow matches the 04:30 advice", async ({ owner, request }) => {
  const today = madridToday();
  const tomorrow = addDays(today, 1);
  const forecastFor = async (day: string) => {
    const response = await request.get(`/api/cron/morning-forecast?dry_run=1&date=${day}`, {
      headers: { Authorization: `Bearer ${e2eEnv().cronSecret}` },
    });
    expect(response.status()).toBe(200);
    return MorningForecastSchema.parse(await response.json()).forecast;
  };
  // The day bought for: tomorrow, or the next one the shops open on, on the eve of a holiday.
  let day = tomorrow;
  let forecast = await forecastFor(day);
  const tomorrowClosed = forecast.closed !== null;
  while (forecast.closed !== null && day < addDays(today, 5)) {
    day = addDays(day, 1);
    forecast = await forecastFor(day);
  }
  expect(forecast.closed, `the shops open on ${day}`).toBeNull();

  await owner.goto(`/admin/cierre?dia=${madridToday()}`);
  await owner.getByRole("link", { name: "Ver la compra de mañana" }).click();
  // The plain address shows tomorrow only from noon on.
  await expect(owner).toHaveURL(/\/admin\/compra(\?dia=\d{4}-\d{2}-\d{2})?$/);
  const heading = (of: string) => owner.getByRole("heading", { level: 1, name: purchaseTitle(of, today) });
  if (tomorrowClosed) {
    // Before the shops open the link asks for tomorrow itself; later the plain address goes past it, and says so.
    if (madridParts(new Date()).hour >= TODAY_UNTIL_HOUR) {
      await expect(owner).toHaveURL(/\/admin\/compra$/);
      await expect(heading(day)).toBeVisible();
      await expect(owner.getByText(skippedToSentence(day, today)!).filter({ visible: true })).toBeVisible();
      await owner.goto(`/admin/compra?dia=${tomorrow}`);
    }
    await expect(heading(tomorrow)).toBeVisible();
    await expect(owner.getByText("Mañana no hay compra: las tiendas cierran por ")).toBeVisible();
    await owner.getByRole("link", { name: /^Ver la compra del / }).click();
    await expect(owner).toHaveURL(new RegExp(`/admin/compra\\?dia=${day}$`));
  }
  await expect(heading(day)).toBeVisible();

  // Until closing the screen counts on what is still to sell today, so it may ask for more than the message would now.
  const open = await owner.getByText(/^Cuenta con lo que falta por vender hoy\./).isVisible();

  // The demo's seed writes two figures of the owner's on the next market day, and his figures stand over the calculation. Where
  // the screen must say exactly what the message says, take them back first.
  const mine = owner.getByRole("button", { name: "Quitar mis cantidades" }).filter({ visible: true });
  if (!open && (await mine.isVisible())) {
    const removed = owner.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/admin/purchase-order") && r.ok());
    await mine.click();
    await owner.getByRole("dialog").getByRole("button", { name: "Quitar mis cantidades" }).click();
    await removed;
    await expect(mine).toHaveCount(0);
  }

  await owner.getByRole("radio", { name: /^Todos / }).click();
  const table = owner.getByRole("table", { name: "Cajas que comprar de cada producto" });
  await expect(table.getByRole("rowheader").getByRole("button").first()).toBeVisible();
  const all = await table
    .locator("tbody tr:has(td)")
    .evaluateAll((trs) => trs.map((tr) => [tr.querySelector("th button")?.textContent ?? "", tr.querySelector("td")?.textContent ?? ""]));
  // Every product can be ordered here: those without a figure show none.
  const shown = all.filter(([, text]) => text !== "–");
  expect(shown).toHaveLength(forecast.products.length);
  const crates = new Map(shown.map(([name, text]) => [name, Number(text)]));
  for (const p of forecast.products) {
    if (open) expect(crates.get(p.product_name), p.product_name).toBeGreaterThanOrEqual(p.recommended_crates);
    else expect(crates.get(p.product_name), p.product_name).toBe(p.recommended_crates);
  }
  const total = [...crates.values()].reduce((acc, n) => acc + n, 0);
  await expect(owner.getByRole("term").filter({ hasText: "Comprar para un día" }).locator("..").getByRole("definition")).toHaveText(new RegExp(`${total.toLocaleString("es-ES")}\\s*cajas?$`));

  const downloading = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "Descargar la lista en CSV" }).click();
  const csv = readFileSync(await (await downloading).path(), "utf8");
  expect(csv.startsWith('\uFEFF"Producto";"Categoría";"Unidad";"Comprar (cajas)";')).toBe(true);

  // On a phone the same address is the list for the market, and what is ticked off is still there after a reload.
  await owner.setViewportSize({ width: 390, height: 844 });
  const boxes = owner.getByRole("checkbox");
  await expect(boxes).toHaveCount([...crates.values()].filter((n) => n > 0).length);
  // With the shelves full there is nothing to tick off.
  if (total === 0) return;
  await boxes.first().click();
  await owner.reload();
  await expect(boxes.first()).toBeChecked();
  await expect(owner.getByRole("progressbar", { name: "Cajas compradas" })).not.toHaveAttribute("aria-valuenow", "0");
});

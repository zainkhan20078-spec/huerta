import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { z } from "zod";
import { toCents } from "@/lib/money";
import { addDays, madridToday } from "@/lib/time";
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
  const asOf = owner.getByText(/Datos hasta las \d{2}:\d{2}\./);
  await expect(asOf).toBeVisible();
  await expect(owner.getByRole("link", { name: /^Día siguiente/ })).toHaveCount(0);
  await owner.getByRole("link", { name: /^Día anterior/ }).click();
  await expect(owner.getByRole("link", { name: /^Día siguiente/ })).toBeVisible();
  await expect(owner).toHaveURL(/\/admin\/cierre(\?dia=\d{4}-\d{2}-\d{2})?$/);
  await expect(asOf).toHaveCount(0);

  // Before the demo's history: no sales, so no verdict and no zeros.
  await owner.goto(`/admin/cierre?dia=${addDays(madridToday(), -40)}`);
  await expect(owner.getByText("No se puede comprobar: ninguna tienda tiene ventas por producto ese día.")).toBeVisible();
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
  const tomorrow = addDays(madridToday(), 1);
  const response = await request.get(`/api/cron/morning-forecast?dry_run=1&date=${tomorrow}`, {
    headers: { Authorization: `Bearer ${e2eEnv().cronSecret}` },
  });
  expect(response.status()).toBe(200);
  const { forecast } = MorningForecastSchema.parse(await response.json());

  await owner.goto(`/admin/cierre?dia=${madridToday()}`);
  await owner.getByRole("link", { name: "Compra para mañana" }).click();
  await expect(owner).toHaveURL(/\/admin\/compra$/);
  await expect(owner.getByRole("heading", { level: 2, name: /^Compra para mañana · / })).toBeVisible();
  if (forecast.closed !== null) {
    await expect(owner.getByText(`Las tiendas cierran ese día (${forecast.closed.event_name}): no hay recomendación`)).toBeVisible();
    return;
  }

  const table = owner.getByRole("table", { name: "Compra recomendada por producto, en cajas y kilos" });
  const shown = await table
    .locator("tbody tr")
    .evaluateAll((trs) => trs.map((tr) => [tr.querySelector("th button span span")?.textContent ?? "", tr.querySelector("td")?.textContent ?? ""]));
  expect(Object.fromEntries(shown)).toEqual(Object.fromEntries(forecast.products.map((p) => [p.product_name, String(p.recommended_crates)])));

  const downloading = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "Descargar CSV" }).click();
  const csv = readFileSync(await (await downloading).path(), "utf8");
  expect(csv.startsWith('\uFEFF"Producto";"Categoría";"Unidad";"Comprar (cajas)";')).toBe(true);

  await owner.getByRole("link", { name: "Lista para el mercado" }).click();
  await expect(owner.getByRole("heading", { level: 2, name: /^Lista para el mercado · / })).toBeVisible();
  await expect(owner.getByRole("listitem")).toHaveCount(forecast.products.filter((p) => p.recommended_crates > 0).length);
});

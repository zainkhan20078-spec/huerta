import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { z } from "zod";
import { toCents } from "@/lib/money";
import { addDays, madridToday } from "@/lib/time";
import { e2eEnv } from "./env";
import { expect, test } from "./support/fixtures";
import { centsIn } from "./support/money";
import { findProduct, inventory } from "./support/till";

/**
 * "Cierre del día": the owner reaches it from the admin navigation, the day adds up, its
 * figures are the nightly report's (read as Vercel Cron reads it, without sending), and the
 * table and its CSV follow the search. A day without sales gets no verdict.
 */

const NightlyReportSchema = z.object({
  report: z.object({
    shop_totals: z.array(z.object({ shop_name: z.string(), revenue: z.number(), tickets: z.number().int() })).length(3),
    combined: z.object({ revenue: z.number(), tickets: z.number().int() }),
  }),
});

/** A card of "Caja del día": revenue and tickets of one shop, or of all ("Total"). */
async function summaryCard(owner: Page, name: string): Promise<{ revenueCents: number; tickets: number }> {
  const card = owner.getByRole("region", { name: "Caja del día" }).getByRole("heading", { level: 3, name, exact: true }).locator("..");
  const revenue = await card.getByRole("paragraph").first().innerText();
  const tickets = await card.locator("dl > div").filter({ has: owner.getByText("Tiques", { exact: true }) }).getByRole("definition").innerText();
  return { revenueCents: centsIn(revenue), tickets: Number(tickets.replace(/\./g, "")) };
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
  await expect(owner.getByRole("heading", { level: 2, name: /^Cierre del día · / })).toBeVisible();
  await expect(owner.getByText("El día cuadra, según lo registrado")).toBeVisible();

  for (const shop of report.shop_totals) {
    expect(await summaryCard(owner, shop.shop_name), shop.shop_name).toEqual({ revenueCents: toCents(shop.revenue), tickets: shop.tickets });
  }
  expect(await summaryCard(owner, "Total")).toEqual({ revenueCents: toCents(report.combined.revenue), tickets: report.combined.tickets });

  // The table follows the search, and so does the download.
  await owner.getByRole("searchbox", { name: "Buscar producto" }).fill("naranja");
  const table = owner.getByRole("table", { name: "Movimientos del día por producto" });
  await expect(table.locator("tbody tr")).toHaveCount(1);
  const row = table.getByRole("row", { name: /^Naranja/ });
  await row.getByRole("button").click();
  await expect(table.locator("tbody tr")).toHaveCount(4); // the product and one row per shop

  const downloading = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "Descargar CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^cierre-\d{4}-\d{2}-\d{2}-filtrado\.csv$/);
  const csv = readFileSync(await download.path(), "utf8");
  expect(csv.startsWith('\uFEFF"Producto";"Categoría";"Unidad";')).toBe(true);
  const lines = csv.trimEnd().split("\r\n");
  expect(lines.map((l) => l.split(";")[0])).toEqual(['\uFEFF"Producto"', '"Naranja"', '"TOTAL"']);
});

test("a past day is shown as closed, and the day after today is not offered", async ({ owner }) => {
  await owner.goto("/admin/cierre");
  await expect(owner.getByText("Día abierto")).toBeVisible();
  await expect(owner.getByRole("button", { name: "Día siguiente" })).toBeDisabled();
  await owner.getByRole("link", { name: "Día anterior" }).click();
  await expect(owner).toHaveURL(/\/admin\/cierre\?dia=\d{4}-\d{2}-\d{2}$/);
  await expect(owner.getByText("Día cerrado")).toBeVisible();

  // Before the demo's history: no sales, so no verdict and no zeros.
  await owner.goto(`/admin/cierre?dia=${addDays(madridToday(), -40)}`);
  await expect(owner.getByText("No se puede comprobar: sin datos de ventas por producto")).toBeVisible();
  await expect(owner.getByRole("region", { name: "Caja del día" }).getByText("Sin datos de ventas").first()).toBeVisible();
  await expect(owner.getByText("El día cuadra, según lo registrado")).toHaveCount(0);
});

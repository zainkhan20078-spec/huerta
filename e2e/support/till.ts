import { expect, type Locator, type Page, type Response } from "@playwright/test";
import type { Product, ShopId } from "@/lib/contracts";
import { POLLING_RECONCILE_MS } from "@/lib/pos/live-catalog-store";
import { PosInventoryResponseSchema, type PosInventoryResponse } from "@/lib/pos/schemas";
import { centsIn } from "./money";

/**
 * The demo has no Realtime, so an open till sees a change made elsewhere (owner, server) at
 * its next reconciliation with the server. Wait for up to two of them.
 */
export const TILL_SYNC_TIMEOUT = 2 * POLLING_RECONCILE_MS + 4_000;

/** Every product on screen: the till opens on "Más vendidos", which may not hold the one a test needs. */
export async function showAllProducts(page: Page): Promise<void> {
  await page.getByRole("radiogroup", { name: "Categoría" }).getByRole("radio", { name: "Todo" }).click();
}

/** The Shop 1 till: the page the staff session (auth.setup.ts) unlocks, on the "Todo" tab. */
export async function openTill(page: Page): Promise<void> {
  await page.goto("/pos/1");
  await expect(page.getByRole("heading", { level: 1, name: /^Caja / })).toBeVisible();
  await showAllProducts(page);
}

/**
 * Edge and Chrome support Web Serial, so the till waits for a USB scale. The suite weighs
 * with the simulator, turned on where the cashier would: "Ajustes de la balanza".
 */
export async function enableScaleSimulator(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Ajustes de la balanza" }).click();
  const settings = page.getByRole("dialog", { name: "Ajustes de la balanza" });
  await settings.getByRole("switch", { name: "Usar simulador" }).click();
  await settings.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Simulador de balanza" })).toBeVisible();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A product card of the grid, named as drawn: "[Oferta, ]{price} €/kg, {product}[, {stock}]" with
 * a photo, "{product}, [oferta, ]{price} €/kg[, {stock}]" without one.
 */
export function productButton(page: Page, product: string): Locator {
  const name = escapeRegExp(product);
  const price = "[\\d.]+,\\d{2}\\s€/kg";
  return page.getByRole("button", { name: new RegExp(`^(${name}, (oferta, )?${price}|(Oferta, )?${price}, ${name}(,|$))`) });
}

/** The price the till charges for a product right now, in cents per kg, read from its card. */
export async function centsPerKg(page: Page, product: string): Promise<number> {
  const label = await productButton(page, product).getAttribute("aria-label");
  if (label === null) throw new Error(`the ${product} card has no accessible name`);
  return centsIn(label);
}

/**
 * Lifts off what was on the simulated scale, puts `grams` on it and taps the product: one
 * ticket line (or one merma).
 */
export async function weighAndTap(page: Page, product: string, grams: number): Promise<void> {
  const pan = page.getByRole("slider", { name: "Peso simulado" });
  await pan.fill("0");
  await pan.fill(String(grams));
  await productButton(page, product).click();
}

export function ticket(page: Page): Locator {
  return page.getByRole("complementary", { name: "Ticket" });
}

/** The "Total" row of the ticket: the label and the amount. */
export function ticketTotal(page: Page): Locator {
  return ticket(page).getByText("Total", { exact: true }).locator("..");
}

/** The answer to the next POST the page sends to `path`. Call it before the click that sends it. */
export function nextPost(page: Page, path: string): Promise<Response> {
  return page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "POST");
}

/** What GET /api/pos/inventory answers for the page's session: the server's view of the stock. */
export async function inventory(page: Page): Promise<PosInventoryResponse> {
  const response = await page.request.get("/api/pos/inventory");
  expect(response.status(), "GET /api/pos/inventory").toBe(200);
  return PosInventoryResponseSchema.parse(await response.json());
}

/** The active product with this name, or null when it is not on sale. */
export function findProduct(data: PosInventoryResponse, product: string): Product | null {
  return data.products.find((p) => p.name === product) ?? null;
}

/** Grams of an active product in one shop, from the server (0 when the shop never had any). */
export async function serverStock(page: Page, shopId: ShopId, product: string): Promise<number> {
  const data = await inventory(page);
  const found = findProduct(data, product);
  if (found === null) throw new Error(`${product} is not on sale`);
  return data.inventory.find((row) => row.shop_id === shopId && row.product_id === found.id)?.remaining_grams ?? 0;
}

/** Pending sales in the till's offline queue (IndexedDB "fruterias-pos", src/lib/offline/sale-store.ts). */
export async function queuedSaleCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("fruterias-pos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const count = db.transaction("pendingSales").objectStore("pendingSales").count();
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
          count.onerror = () => reject(count.error);
        };
      }),
  );
}

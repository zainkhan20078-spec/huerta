import path from "node:path";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import type { ShopId } from "@/lib/contracts";
import { e2eEnv } from "../env";
import { enterPin } from "./login";

/** "Cerrar tienda" as the specs drive it: this one, and those of its steps. */

/** The sizes every step is looked at in: a tablet, a small one, a phone. */
export const SIZES = [
  { width: 1280, height: 800 },
  { width: 1024, height: 600 },
  { width: 390, height: 844 },
] as const;

/** Keys that have just appeared hear nothing for 400 ms. */
export const DEAF_MS = 450;

export const greenKey = (page: Page): Locator => page.locator("[data-green-key]");

/** A tablet of its own, unlocked for `shop` with STAFF_PIN. Close its context when done. */
export async function tabletOf(browser: Browser, shop: ShopId): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`/pos/${shop}`);
  await enterPin(page, e2eEnv().staffPin);
  await expect(page).toHaveURL(new RegExp(`/pos/${shop}$`));
  await expect(page.locator("[data-till]")).toBeVisible();
  return page;
}

/** Another tablet of the shop: it sold twenty minutes ago, said ten minutes ago that it had sent everything, and was switched off. */
export async function silentTablet(browser: Browser, shop: ShopId): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  // Its page would say a word by itself.
  await page.route("**/api/pos/inventory**", (route) => route.abort());
  await page.goto(`/pos/${shop}`);
  await enterPin(page, e2eEnv().staffPin);
  await expect(page).toHaveURL(new RegExp(`/pos/${shop}$`));
  await page.goto("about:blank");
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const { products } = (await (await context.request.get(`/api/pos/inventory?v=2&shop=${shop}`)).json()) as { products: { id: string }[] };
  const sold = await context.request.post("/api/pos/sales", { data: { sale_id: crypto.randomUUID(), shop_id: shop, payment_method: "cash", items: [{ product_id: products[0].id, grams_sold: 1000, price_per_kg: 2 }], sold_at: ago(20), sent_at: ago(0) } });
  const seen = await context.request.get(`/api/pos/inventory?v=2&shop=${shop}&as_of=${encodeURIComponent(ago(10))}&waiting=`);
  expect([sold.status(), seen.status()]).toEqual([200, 200]);
  await context.close();
}

/** From the till to the closing: one tap, a key on a tablet and the last part of the chooser on a phone. */
export async function openClosing(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Cerrar tienda" }).or(page.getByRole("radio", { name: "Cerrar tienda" })).click();
  await expect(page.getByRole("radiogroup", { name: "Pantalla" })).toBeHidden();
  await page.waitForTimeout(DEAF_MS);
}

export async function pressGreen(page: Page, label: string | RegExp): Promise<void> {
  await expect(greenKey(page)).toHaveText(label);
  // It may have appeared only now: a result comes when the server has answered.
  await page.waitForTimeout(DEAF_MS);
  await greenKey(page).click();
  await page.waitForTimeout(DEAF_MS);
}

export async function typeAmount(page: Page, text: string): Promise<void> {
  for (const key of text) await page.getByRole("button", { name: key === "," ? /^(,|coma)$/i : key === "+" ? /^(\+|más|sumar)$/i : key, exact: key !== "," && key !== "+" }).click();
}

/** Keeps a picture where CLOSING_PICTURES says; nothing without it. */
export async function picture(page: Page, name: string): Promise<void> {
  const folder = process.env.CLOSING_PICTURES;
  if (!folder) return;
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.screenshot({ path: path.join(folder, `${name}-${width}x${height}.png`), caret: "initial" });
}

/** The same screen in every size; back to the tablet afterwards. */
export async function pictures(page: Page, name: string): Promise<void> {
  if (!process.env.CLOSING_PICTURES) return;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    await picture(page, name);
  }
  await page.setViewportSize(SIZES[0]);
}

/** Where "Cobrar" ends, right and bottom, in the till of a shop that sells on the tablet. */
export async function cobrarCorner(till: Page): Promise<{ right: number; bottom: number }> {
  const box = await till.getByRole("complementary", { name: "Ticket" }).getByRole("button", { name: "Cobrar" }).boundingBox();
  if (box === null) throw new Error("no «Cobrar» on this till");
  return { right: box.x + box.width, bottom: box.y + box.height };
}

/** BUILD.md section 6: what every screen of the closing must keep to. */
export async function expectOneLook(page: Page, corner: { right: number; bottom: number } | null, name: string): Promise<void> {
  const found = await page.evaluate(() => {
    const seen = (e: Element) => {
      const box = e.getBoundingClientRect();
      const style = getComputedStyle(e);
      return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && style.display !== "none";
    };
    const root = document.querySelector("[data-till]") as HTMLElement;
    const keys = [...root.querySelectorAll("button, a[href], [role=radio]")].filter(seen);
    return {
      inputs: [...root.querySelectorAll("input, textarea, select")].filter(seen).length,
      small: keys.filter((k) => Math.round(k.getBoundingClientRect().width) < 64 || Math.round(k.getBoundingClientRect().height) < 64).map((k) => k.textContent || k.getAttribute("aria-label")),
      green: keys.filter((k) => k.className.includes("bg-primary ")).length,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(found, name).toEqual({ inputs: 0, small: [], green: found.green, sideways: 0 });
  expect(found.green, `${name}: one green key, or none`).toBeLessThanOrEqual(1);
  if (corner === null || found.green === 0) return;
  const box = await greenKey(page).boundingBox();
  if (box === null) throw new Error(`${name}: the green key is not the frame's`);
  expect(Math.abs(box.x + box.width - corner.right), `${name}: right edge of «Cobrar»`).toBeLessThanOrEqual(4);
  expect(Math.abs(box.y + box.height - corner.bottom), `${name}: lower edge of «Cobrar»`).toBeLessThanOrEqual(4);
}

import path from "node:path";
import type { Page } from "@playwright/test";
import { DEAF_MS, typeAmount } from "../support/closing";
import { expect, test } from "../support/fixtures";
import { showAllProducts, ticket } from "../support/till";

/** A tablet whose disk takes long to store: it says so, and nothing can be charged or noted a second time meanwhile. */

test.setTimeout(120_000);

const shots = process.env.OFFLINE_SHOTS;
const shoot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
};

async function openTill(page: Page): Promise<void> {
  await page.goto("/login?next=/pos/1");
  await page.getByRole("button", { name: "Entrar con el PIN 5678" }).click();
  await expect(page.locator("[data-till]")).toBeVisible();
  await page.waitForTimeout(1_500);
}

/** Another transaction holds the store until it is let go. */
async function holdStore(page: Page, db: string, store: string): Promise<() => Promise<void>> {
  await page.evaluate(
    ([db, store]) =>
      new Promise<void>((held) => {
        const open = indexedDB.open(db);
        open.onsuccess = () => {
          const rows = open.result.transaction(store, "readwrite").objectStore(store);
          let first = true;
          const again = () => {
            if ((window as { letGo?: boolean }).letGo) return open.result.close();
            rows.count().onsuccess = again;
            if (first) held();
            first = false;
          };
          (window as { letGo?: boolean }).letGo = false;
          again();
        };
      }),
    [db, store] as const,
  );
  return () => page.evaluate(() => void ((window as { letGo?: boolean }).letGo = true));
}

for (const size of [{ width: 1280, height: 800 }, { width: 1024, height: 600 }, { width: 390, height: 844 }]) {
  test(`a sale that takes long to store says so, and is charged once (${size.width})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openTill(page);
    await page.getByRole("radiogroup", { name: "Categoría" }).getByRole("radio", { name: "Envasados" }).click();
    await page.locator("[data-till] button[data-initial]").filter({ hasText: "Refresco de cola" }).first().click();
    const letGo = await holdStore(page, "fruterias-pos", "pendingSales");
    const charge = ticket(page).getByRole("button", { name: "Cobrar" });
    await charge.click();
    const words = page.getByText("Guardando la venta en esta tablet. No la cobres otra vez.");
    await page.waitForTimeout(1_000);
    await expect(words).toBeHidden();
    await expect(words).toBeVisible();
    await shoot(page, `slow-sale-${size.width}`);
    await page.waitForTimeout(11_000); // longer than anything else waits
    await expect(charge).toBeDisabled();
    await expect(words).toBeVisible();
    const sent = page.waitForRequest((r) => r.url().endsWith("/api/pos/sales"));
    let sales = 0;
    page.on("request", (r) => void (r.url().endsWith("/api/pos/sales") && sales++));
    await letGo();
    await expect(ticket(page).getByText(/^Cobrado /)).toBeVisible();
    await expect(words).toBeHidden();
    await sent;
    await page.waitForTimeout(1_500);
    expect(sales).toBe(1);
  });
}

test("money and waste that take long to store say so, and their windows do not close meanwhile", async ({ page }) => {
  await openTill(page);
  const events: string[] = [];
  page.on("request", (r) => void (r.url().endsWith("/api/pos/events") && events.push((r.postDataJSON() as { kind: string }).kind)));
  const words = page.getByText("Guardando en esta tablet. No lo apuntes otra vez.");

  await page.getByRole("button", { name: "Dinero", exact: true }).click();
  const money = page.getByRole("dialog", { name: "Dinero" });
  await page.waitForTimeout(DEAF_MS);
  await typeAmount(page, "60");
  let letGo = await holdStore(page, "huerta-outbox", "entries");
  await money.getByRole("button", { name: /^Apuntar 60,00/ }).click();
  await expect(words).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(money).toBeVisible();
  await shoot(page, "slow-money");
  await letGo();
  await expect(money).toBeHidden();

  await showAllProducts(page);
  await page.getByRole("radio", { name: "Merma" }).click();
  await page.locator("[data-till] button[data-initial]").filter({ hasText: "Naranja" }).first().click();
  const waste = page.getByRole("dialog", { name: /^Se tira: Naranja/ });
  await page.waitForTimeout(DEAF_MS);
  await typeAmount(page, "1");
  letGo = await holdStore(page, "huerta-outbox", "entries");
  await waste.getByRole("button", { name: /^Apuntar 1/ }).click();
  await expect(words).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(waste).toBeVisible();
  await shoot(page, "slow-waste");
  await letGo();
  await expect(waste).toBeHidden();
  await expect.poll(() => [...events].sort(), { timeout: 45_000 }).toEqual(["cash_movement", "waste"]);
});

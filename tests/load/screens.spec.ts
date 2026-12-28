/**
 * Real screens, run while run.mjs puts HTTP load on the same server. Every sale id the
 * browsers send is written to LOAD_OUT so run.mjs can include it in its ledger checks.
 */
import { appendFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { enterPin } from "../../e2e/support/login";
import { centsIn } from "../../e2e/support/money";
import { enableScaleSimulator, productButton, queuedSaleCount, ticket, weighAndTap } from "../../e2e/support/till";

/** e2e/support/till.ts openTill() always opens Shop 1; this opens any till. */
async function openTill(page: Page, shop: number): Promise<void> {
  await page.goto(`/pos/${shop}`);
  await expect(page.getByRole("heading", { level: 1, name: /^Caja · / })).toBeVisible();
}

const REST = `${process.env.LOAD_BASE_URL ?? "http://localhost:3200"}/api/demo-supabase/rest/v1`;
const SERVICE_KEY = process.env.LOAD_SERVICE_KEY ?? "demo-service-role-key";

interface SentSale {
  sale_id: string;
  items: { grams_sold: number; price_per_kg: number }[];
}

const cents = (sale: SentSale) => sale.items.reduce((s, i) => s + Math.floor((i.grams_sold * Math.round(i.price_per_kg * 100) + 500) / 1000), 0);

/** Records every sale body the context posts (resends included). */
function captureSales(context: BrowserContext): SentSale[] {
  const sent: SentSale[] = [];
  context.on("request", (r) => {
    if (r.method() !== "POST" || !r.url().endsWith("/api/pos/sales")) return;
    const body = r.postDataJSON() as SentSale;
    sent.push(body);
    appendFileSync(path.join(process.env.LOAD_OUT!, "..", "browser-sales.txt"), `${body.sale_id}\n`);
  });
  return sent;
}

async function stored(page: Page, ids: string[]): Promise<{ id: string; total_amount: number }[]> {
  const res = await page.request.get(`${REST}/sales?select=id,total_amount&id=in.(${ids.join(",")})`, { headers: { apikey: SERVICE_KEY } });
  return res.json();
}

async function signInTill(page: Page, shop: number, ip: string): Promise<void> {
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": ip });
  await page.goto(`/pos/${shop}`);
  await enterPin(page, process.env.STAFF_PIN!);
  await expect(page).toHaveURL(new RegExp(`/pos/${shop}$`));
  await openTill(page, shop);
  await enableScaleSimulator(page);
}

async function charge(page: Page, product: string, grams: number, taps = 1): Promise<number> {
  await weighAndTap(page, product, grams);
  const button = ticket(page).getByRole("button", { name: "Cobrar" });
  if (taps === 2) await button.dblclick();
  else await button.click();
  const confirmation = ticket(page).getByText(/^Cobrado /);
  await expect(confirmation).toBeVisible();
  const amount = centsIn(await confirmation.innerText());
  // The confirmation stays for a few seconds; wait it out so the next one is read fresh.
  await expect(confirmation).toBeHidden({ timeout: 15_000 });
  return amount;
}

async function expectStoredOnce(page: Page, sent: SentSale[], shownCents: number[]): Promise<void> {
  const ids = [...new Set(sent.map((s) => s.sale_id))];
  expect(ids).toHaveLength(shownCents.length);
  const rows = await stored(page, ids);
  expect(rows).toHaveLength(shownCents.length);
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  expect(sum(rows.map((r) => Math.round(r.total_amount * 100)))).toBe(sum(shownCents));
  expect(sum(ids.map((id) => cents(sent.find((s) => s.sale_id === id)!)))).toBe(sum(shownCents));
}

test("till: offline sales sync once the network is back", async ({ page, context }) => {
  const sent = captureSales(context);
  await signInTill(page, 2, "192.0.2.12");
  const shown = [await charge(page, "Naranja", 700)];
  await context.setOffline(true);
  for (const grams of [300, 450, 600, 750]) shown.push(await charge(page, "Manzana Golden", grams));
  expect(await queuedSaleCount(page)).toBe(4);
  await context.setOffline(false);
  await expect(page.getByText("Online • Sincronizado", { exact: true })).toBeVisible();
  expect(await queuedSaleCount(page)).toBe(0);
  await expectStoredOnce(page, sent, shown);
});

test("till: the server records a sale but the answer is lost, the till resends it", async ({ page, context }) => {
  const sent = captureSales(context);
  await signInTill(page, 3, "192.0.2.13");
  let dropped = 0;
  await page.route("**/api/pos/sales", async (route) => {
    if (dropped >= 3) return route.continue();
    dropped += 1;
    await route.fetch();
    await route.abort("connectionreset");
  });
  const shown = [await charge(page, "Naranja", 500), await charge(page, "Kiwi", 400), await charge(page, "Cebolla", 900)];
  await expect.poll(() => queuedSaleCount(page), { timeout: 90_000 }).toBe(0);
  expect(sent.length).toBeGreaterThan(3);
  await expectStoredOnce(page, sent, shown);
});

test("till: two tabs of one tablet come back online together", async ({ page, context }) => {
  const sent = captureSales(context);
  await signInTill(page, 1, "192.0.2.11");
  const second = await context.newPage();
  await openTill(second, 1);
  await enableScaleSimulator(second);
  await context.setOffline(true);
  const shown = [await charge(page, "Patata", 1200), await charge(second, "Patata", 800), await charge(page, "Limón", 300)];
  await context.setOffline(false);
  await expect.poll(() => queuedSaleCount(page)).toBe(0);
  await expectStoredOnce(page, sent, shown);
});

test("till: double-tapping Cobrar charges once", async ({ page, context }) => {
  const sent = captureSales(context);
  await signInTill(page, 2, "192.0.2.14");
  const shown = [await charge(page, "Zanahoria", 650, 2), await charge(page, "Naranja", 350, 2)];
  await expect.poll(() => queuedSaleCount(page)).toBe(0);
  await expectStoredOnce(page, sent, shown);
});

test("owner and a wrong PIN: the dashboard opens after one mistake", async ({ page, context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": "192.0.2.15" });
  await page.goto("/admin");
  await enterPin(page, "1111");
  await expect(page.getByText("PIN incorrecto.")).toBeVisible();
  await enterPin(page, process.env.OWNER_PIN!);
  await expect(page.getByRole("heading", { level: 1, name: "Encargado", exact: true })).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await page.goto("/admin/unloading");
    await page.goto("/admin");
    await expect(page.getByRole("region", { name: /^Hoy · / })).toBeVisible();
  }
});

async function rows<T>(page: Page, query: string): Promise<T[]> {
  const res = await page.request.get(`${REST}/${query}`, { headers: { apikey: SERVICE_KEY } });
  return res.json();
}

test("staff and owner screens: double-tapped merma and transfer apply once", async ({ page, context, browser }) => {
  await signInTill(page, 3, "192.0.2.16");
  const posted: string[] = [];
  context.on("request", (r) => {
    if (r.method() === "POST" && /\/api\/pos\/(spoilage|transfers)$/.test(r.url())) posted.push(r.url());
  });

  await page.getByRole("button", { name: "Merma", exact: true }).click();
  await page.getByRole("button", { name: "0,250 kg", exact: true }).click();
  await productButton(page, "Lechuga").click();
  const merma = page.getByRole("dialog", { name: "Registrar merma" });
  const confirm = merma.getByRole("button", { name: "Registrar merma" });
  await confirm.dblclick();
  // Under load the till gives up after 10 s and asks to tap again; do as the cashier would.
  await expect(async () => {
    if (await merma.isVisible()) await confirm.click({ timeout: 2_000 }).catch(() => undefined);
    await expect(merma).toBeHidden({ timeout: 12_000 });
  }).toPass({ timeout: 90_000 });
  // The HTTP traffic always sends a note with its write-offs; the screen sends none.
  expect(await rows(page, "inventory_ledger?select=id&shop_id=eq.3&movement_type=eq.spoilage&note=is.null&grams_delta=eq.-250")).toHaveLength(1);

  await page.getByRole("radio", { name: "Stock Otras Tiendas" }).click();
  await page.getByRole("button", { name: /^Pedir traspaso de .+ desde Shop 2: / }).first().click();
  const dialog = page.getByRole("dialog", { name: "Pedir Traspaso" });
  const answer = page.waitForResponse((r) => r.url().endsWith("/api/pos/transfers"));
  await dialog.getByRole("button", { name: "Pedir Traspaso" }).dblclick();
  const { transfer } = (await (await answer).json()) as { transfer: { id: string } };
  await expect(dialog.getByText("Solicitud enviada al encargado")).toBeVisible();
  expect(posted.filter((u) => u.endsWith("transfers"))).toHaveLength(1);

  const office = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.17" } });
  const owner = await office.newPage();
  await owner.goto("/admin");
  await enterPin(owner, process.env.OWNER_PIN!);
  await expect(owner.getByRole("heading", { level: 1, name: "Encargado", exact: true })).toBeVisible();
  const card = owner.locator(`article[aria-labelledby="transfer-${transfer.id}"]`);
  await card.getByRole("button", { name: "Aprobar" }).dblclick();
  await expect(card).toBeHidden();
  expect(await rows(page, `inventory_ledger?select=id&reference_id=eq.${transfer.id}`)).toHaveLength(2);
  await office.close();
});

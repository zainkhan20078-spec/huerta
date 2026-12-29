import { expect, test } from "./support/fixtures";
import { DEAF_MS, openClosing, pictures, pressGreen, tabletOf, typeAmount } from "./support/closing";
import type { Page } from "@playwright/test";

/** Once the owner has answered about the other tablet, the shop cannot take his verdict away, nor bring back one he withheld (decision 93). */

const key = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name, exact: typeof name === "string" }).first().click();
  await page.waitForTimeout(DEAF_MS);
};
const euros = (text: string) => Number(/([\d.]+,\d\d)\s€/.exec(text)![1].replace(/\./g, "").replace(",", "."));

test("his «No» and his «Sí» stay whatever a tablet with the old question says, and the tablet stops asking", async ({ browser, owner }) => {
  test.setTimeout(240_000);
  const page = await tabletOf(browser, 2);
  await page.evaluate(async () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const poll = (await (await fetch("/api/pos/inventory?v=2&shop=2")).json()) as { products: { id: string }[] };
    const sale = { sale_id: crypto.randomUUID(), shop_id: 2, payment_method: "cash", items: [{ product_id: poll.products[0].id, grams_sold: 1000, price_per_kg: 2 }], sold_at: ago(20), sent_at: ago(0), device_id: "pos-gone" };
    await fetch("/api/pos/sales", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sale) });
    await fetch(`/api/pos/inventory?v=2&shop=2&device=pos-gone&as_of=${encodeURIComponent(ago(10))}&waiting=`);
  });
  await page.reload();
  await openClosing(page);
  await key(page, /^Contar el dinero/);
  await expect(page.getByText("Cobrado", { exact: true })).toBeVisible();
  if (await page.getByText("¿Con cuánto dinero se abrió?", { exact: false }).isVisible()) {
    await typeAmount(page, "100");
    await key(page, "Siguiente");
  }
  const takings = euros(await page.getByText("Cobrado", { exact: true }).locator("xpath=ancestor::div[2]").innerText());
  const bizum = euros(await page.getByRole("button", { name: /^Bizum/ }).innerText());
  await key(page, /^Tarjeta/);
  await key(page, "Nada");
  if (await page.getByRole("button", { name: /^50 €/ }).isVisible()) await key(page, "Escribir el total");
  // 50 € are gone.
  await typeAmount(page, (100 + takings - bizum - 50).toFixed(2).replace(".", ","));
  await pressGreen(page, "Ver resultado");
  await pressGreen(page, /^Guardar/);
  await key(page, /^Contar el dinero/);
  const question = page.getByRole("group", { name: "La otra tablet" });
  await expect(question).toContainText("¿Se ha usado después?");
  // This tablet has not polled since: it still asks.
  await page.route("**/api/pos/inventory**", (route) => route.abort());

  const evening = owner.getByRole("dialog", { name: /^Tienda 2, / });
  const open = async () => {
    await owner.goto("/admin/cierre");
    await owner.getByRole("table", { name: "El día de cada tienda" }).getByRole("button", { name: "Tienda 2" }).click();
    await expect(evening).toBeVisible();
  };
  await open();
  await evening.getByRole("button", { name: "No, después no" }).click();
  await expect(evening.getByText(/Faltan 50,00/).first()).toBeVisible();
  await expect(evening.getByText(/^Tu respuesta: no se ha usado después, /)).toBeVisible();

  const stored = page.waitForResponse((r) => r.url().includes("/api/pos/events") && r.ok());
  await key(page, "Sí, se ha usado");
  await stored;
  await open();
  await expect(evening.getByText(/Faltan 50,00/).first()).toBeVisible();
  await expect(evening.getByText(/^La tienda dijo después que sí, \d\d:\d\d\.$/)).toBeVisible();
  await pictures(owner, "S-07-owner-and-shop");

  await evening.getByRole("button", { name: "Cambiar la respuesta" }).click();
  await evening.getByRole("button", { name: "Sí, se ha usado" }).click();
  await expect(evening.getByText("Enciéndela para saber si cuadra.")).toBeVisible();
  await page.context().close();
  const again = await tabletOf(browser, 2);
  await openClosing(again);
  await key(again, /^Contar el dinero/);
  await expect(again.getByText("Enciende la otra tablet para saber si cuadra.")).toBeVisible();
  await expect(again.getByRole("button", { name: /No se ha usado|después no|Sí, se ha usado/ })).toHaveCount(0);
  await pictures(again, "S-08-tablet-asks-no-more");
  // And sent without a screen, with a claim to be him.
  const status = await again.evaluate(async () => {
    const poll = await (await fetch("/api/pos/inventory?v=2&shop=2")).json();
    const day = poll.closing.days.find((d: { cash: { status: string } }) => d.cash.status !== "none");
    const now = new Date().toISOString();
    const payload = { opening_float: 100, card_total: 0, bizum_total: null, bizum_by_tickets: true, float_left: 100, counted: day.cash.counted, counted_at: day.cash.counted_at, corrects: day.cash.count_id, others_used: false, others_at: now };
    const event = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: 2, day: day.day, occurred_at: now, sent_at: now, unsent_sales: 0, device_id: "pos-by-hand", actor: "owner", payload };
    return (await fetch("/api/pos/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event) })).status;
  });
  expect(status).toBe(200);
  await open();
  await expect(evening.getByText("Enciéndela para saber si cuadra.")).toBeVisible();
  await expect(evening.getByText(/^La tienda dijo después que no, /)).toBeVisible();
  await expect(evening.getByText(/Faltan|Cuadra/)).toHaveCount(0);
  await again.context().close();
});

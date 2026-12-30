import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { centsIn, lineTotalCents } from "./support/money";
import { openUnloading } from "./support/owner";
import { centsPerKg, enableScaleSimulator, openTill, queuedSaleCount, serverStock, ticket, ticketTotal, TILL_SYNC_TIMEOUT, weighAndTap } from "./support/till";

/**
 * The case that matters most: a till is without a network while the manager changes a price and an offer, and then ends the
 * offer. What the customer paid stands, the sales arrive one after another with nothing held back, and Cierre says by how
 * much they differ.
 */
const PACKAGED = "Zumo E2E sin red 1 L";
const WEIGHED = "Manzana Golden";

test.describe.configure({ mode: "serial" });

async function units(page: Page): Promise<number> {
  const data = (await (await page.request.get("/api/pos/inventory?v=2&shop=1")).json()) as { products: Array<{ id: string; name: string }>; inventory: Array<{ shop_id: number; product_id: string; remaining_units?: number }> };
  const id = data.products.find((p) => p.name === PACKAGED)?.id;
  return data.inventory.find((row) => row.shop_id === 1 && row.product_id === id)?.remaining_units ?? 0;
}

/** "Cambiar un precio" on a product, up to its own dialog. */
async function choose(owner: Page, name: string) {
  await openUnloading(owner);
  const chooser = owner.getByRole("dialog", { name: "Cambiar un precio" });
  // A key pressed before the page is ready opens nothing: pressed again.
  await expect(async () => {
    await owner.getByRole("button", { name: "Cambiar un precio" }).click();
    await expect(chooser).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await chooser.getByLabel("Producto", { exact: true }).fill(name);
  await chooser.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  return owner.getByRole("dialog", { name, exact: true });
}

test("goods by the unit with an offer arrive", async ({ owner }) => {
  await openUnloading(owner);
  await owner.getByRole("button", { name: "Añadir a mano" }).click();
  const form = owner.getByRole("dialog", { name: "Añadir producto a mano" });
  await form.getByRole("radio", { name: "Por unidades" }).click();
  await form.getByLabel("Producto", { exact: true }).fill(PACKAGED);
  await form.getByLabel("Unidades por caja").fill("12");
  await form.getByLabel("Coste de una caja").fill("12,00");
  await form.getByRole("radiogroup", { name: "IVA" }).getByRole("radio", { name: /10/ }).click();
  await form.getByRole("group", { name: "Cajas para Tienda 1" }).getByRole("button", { name: "Sumar 1" }).click();
  await form.getByLabel("Precio por unidad").fill("1,50");
  await form.getByLabel("Precio de la oferta").fill("2,80");
  await form.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(form).toBeHidden();
  await owner.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
  const publish = owner.getByRole("dialog", { name: /^Publicar (en las 3 tiendas|precios)$/ });
  await publish.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(publish).toBeHidden();
});

test("a price and an offer change, and the offer ends, while the till is offline: every sale arrives at what was paid", async ({ till, owner }) => {
  // Two browsers, three changes of the manager and two sales: a long story.
  test.setTimeout(180_000);
  await openTill(till);
  await enableScaleSimulator(till);
  const tile = till.getByRole("button", { name: new RegExp(PACKAGED) }).first();
  await expect(tile).toBeVisible({ timeout: TILL_SYNC_TIMEOUT });
  const before = { units: await units(till), grams: await serverStock(till, 1, WEIGHED), cents: await centsPerKg(till, WEIGHED) };
  const statuses: number[] = [];
  till.on("response", (r) => {
    if (r.url().endsWith("/api/pos/sales") && r.request().method() === "POST") statuses.push(r.status());
  });

  await till.context().setOffline(true);

  // Both change: the unit to 1,60 € with 2 for 3,00 €, the fruit by 30 cents.
  const unit = await choose(owner, PACKAGED);
  await unit.getByLabel("Precio por unidad").fill("1,60");
  await unit.getByLabel("Precio de la oferta").fill("3,00");
  await unit.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(unit).toBeHidden();
  const fruit = await choose(owner, WEIGHED);
  const dearer = ((before.cents + 30) / 100).toFixed(2).replace(".", ",");
  await fruit.getByLabel("Precio de venta (€/kg)", { exact: true }).fill(dearer);
  await fruit.getByRole("button", { name: `Cambiar a ${dearer} €/kg` }).click();
  await expect(fruit).toBeHidden();

  // The till knows nothing of it: three units at the old offer and a kilo at the old price.
  const weighed = lineTotalCents(1000, before.cents);
  await weighAndTap(till, WEIGHED, 1000);
  for (let i = 0; i < 3; i++) await tile.click();
  expect(centsIn(await ticketTotal(till).innerText())).toBe(weighed + 430);
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(till).getByText(/^Cobrado /)).toBeVisible();

  // Then the offer is ended. Two more units, still at the old offer.
  const ended = await choose(owner, PACKAGED);
  await ended.getByRole("button", { name: "Quitar oferta" }).click();
  await ended.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(ended).toBeHidden();
  for (let i = 0; i < 2; i++) await tile.click();
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  await expect.poll(() => queuedSaleCount(till)).toBe(2);
  expect(statuses).toEqual([]);

  await till.context().setOffline(false);
  await expect(till.getByText("En línea y al día", { exact: true })).toBeVisible({ timeout: TILL_SYNC_TIMEOUT });
  expect(await queuedSaleCount(till)).toBe(0);
  expect(statuses).toEqual([200, 200]);
  await expect.poll(() => units(till)).toBe(before.units - 5);
  await expect.poll(() => serverStock(till, 1, WEIGHED)).toBe(before.grams - 1000);

  // Cierre says by how much: 3 units are 4,60 € at the price of their moment, 2 are 3,20 €, and the fruit 30 cents more.
  await owner.goto("/admin/cierre");
  const review = owner.getByRole("region", { name: /^Por revisar/ });
  await expect(review).toContainText(PACKAGED);
  await expect(review).toContainText("5 uds por 7,10 €. Con el precio de entonces, 7,80 €.");
  await expect(review).toContainText(new RegExp(`${WEIGHED}.*1 venta a`, "s"));
  // Nothing was corrected behind the customer's back: the ticket sum is what was charged.
  await expect(owner.getByRole("main")).not.toContainText("no cuadra");
});

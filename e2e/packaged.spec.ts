import type { Page } from "@playwright/test";
import { RecordSaleRequestSchema } from "@/lib/contracts";
import { expect, test } from "./support/fixtures";
import { openUnloading } from "./support/owner";
import { findProduct, inventory, nextPost, openTill, ticket, ticketTotal, TILL_SYNC_TIMEOUT, weighAndTap, enableScaleSimulator } from "./support/till";
import { centsIn, lineTotalCents } from "./support/money";

/**
 * IJ.md: goods sold by the unit. The owner adds them by hand with an offer and a minimum and publishes; the till sells them one
 * tap at a time beside weighed goods, takes them back one by one, bins and counts them.
 */
const PRODUCT = "Refresco E2E 2 L";

async function serverUnits(page: Page): Promise<number> {
  const response = await page.request.get("/api/pos/inventory?v=2&shop=1");
  const data = (await response.json()) as { products: Array<{ id: string; name: string }>; inventory: Array<{ shop_id: number; product_id: string; remaining_units?: number }> };
  const id = data.products.find((p) => p.name === PRODUCT)?.id;
  return data.inventory.find((row) => row.shop_id === 1 && row.product_id === id)?.remaining_units ?? 0;
}

test.describe.configure({ mode: "serial" });

test("goods by the unit arrive by hand with an offer and a minimum", async ({ owner }) => {
  await openUnloading(owner);
  await owner.getByRole("button", { name: "Añadir a mano" }).click();
  const form = owner.getByRole("dialog", { name: "Añadir producto a mano" });
  await form.getByRole("radio", { name: "Por unidades" }).click();
  await form.getByLabel("Producto", { exact: true }).fill(PRODUCT);
  await form.getByLabel("Unidades por caja").fill("12");
  await form.getByLabel("Coste de una caja").fill("12,00");
  await form.getByRole("radiogroup", { name: "IVA" }).getByRole("radio", { name: /21/ }).click();
  for (const shop of ["Tienda 1", "Tienda 2"]) await form.getByRole("group", { name: `Cajas para ${shop}` }).getByRole("button", { name: "Sumar 1" }).click();
  await form.getByLabel("Precio por unidad").fill("1,50");
  await form.getByLabel("Precio de la oferta").fill("2,80");
  await expect(form.getByText("En la tablet: 2 uds 2,80 €, 3 uds 4,30 €.")).toBeVisible();
  await form.getByLabel("Mínimo por tienda").fill("6");
  await form.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(owner.getByRole("article", { name: PRODUCT, exact: true }).first()).toBeVisible();

  await owner.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
  const publish = owner.getByRole("dialog", { name: /^Publicar (en las 3 tiendas|precios)$/ });
  await publish.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(publish).toBeHidden();
});

test("one tap is one unit, the offer is worked out on the line, and the stock falls by what was charged", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  await expect.poll(async () => (await inventory(till)).products.length).toBeGreaterThan(0);
  await till.getByRole("radiogroup", { name: "Categoría" }).getByRole("radio", { name: "Todo" }).click();
  const tile = till.getByRole("button", { name: new RegExp(`${PRODUCT}`) }).first();
  await expect(tile).toBeVisible({ timeout: TILL_SYNC_TIMEOUT });
  const before = await serverUnits(till);
  const tomato = findProduct(await inventory(till), "Tomate Daniela");
  const weighed = lineTotalCents(1050, Math.round((tomato?.current_retail_price_per_kg ?? 0) * 100));

  await weighAndTap(till, "Tomate Daniela", 1050);
  for (let i = 0; i < 4; i++) await tile.click();
  await till.getByRole("button", { name: `Quitar una unidad de ${PRODUCT}` }).click();
  const line = ticket(till).getByRole("listitem").filter({ hasText: PRODUCT });
  await expect(line).toContainText("3 uds");
  await expect(line).toContainText("2 por 2,80 € + 1 a 1,50 €");
  expect(centsIn(await ticketTotal(till).innerText())).toBe(weighed + 430);

  const charged = nextPost(till, "/api/pos/sales");
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  const response = await charged;
  expect(response.status()).toBe(200);
  const sent = RecordSaleRequestSchema.parse(response.request().postDataJSON());
  expect(sent.items.map((i) => ("units_sold" in i ? [i.units_sold, i.offer_units] : [i.grams_sold]))).toEqual([[1050], [3, 2]]);
  await expect.poll(() => serverUnits(till), { timeout: TILL_SYNC_TIMEOUT }).toBe(before - 3);
});

test("they are binned by the unit and counted in cases and loose units", async ({ till }) => {
  await openTill(till);
  const before = await serverUnits(till);
  await till.getByRole("radio", { name: "Merma" }).click();
  await till.getByRole("button", { name: new RegExp(PRODUCT) }).first().click();
  const sheet = till.getByRole("dialog", { name: `Se tira: ${PRODUCT}` });
  // The sheet hears nothing for a moment after it opens: a second tap on the tile must not write anything.
  await till.waitForTimeout(500);
  await sheet.getByRole("button", { name: `Apuntar 1 unidad de ${PRODUCT}` }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => serverUnits(till), { timeout: TILL_SYNC_TIMEOUT + 12_000 }).toBe(before - 1);

  await till.getByRole("radio", { name: "Otras tiendas" }).click();
  await till.getByRole("button", { name: "Contar envasados" }).click();
  await till.getByRole("button", { name: `Cajas de ${PRODUCT}: sin contar` }).click();
  const pad = till.getByRole("group", { name: "Teclado de números" });
  await pad.getByRole("button", { name: "1", exact: true }).click();
  await pad.getByRole("button", { name: "Siguiente" }).click();
  await pad.getByRole("button", { name: "5", exact: true }).click();
  await expect(till.getByRole("listitem", { name: PRODUCT })).toContainText("17 uds");
  // The green key hears nothing for a moment after it appears.
  await till.waitForTimeout(500);
  await till.getByRole("button", { name: "Listo" }).click();
  // Far from the record it is asked about first; otherwise it is stored at once and the count closes.
  const sure = till.getByRole("button", { name: "Sí, es así" });
  const back = till.getByRole("button", { name: "Contar envasados" });
  await expect(sure.or(back)).toBeVisible();
  if (await sure.isVisible()) {
    await sure.click();
    await till.waitForTimeout(500);
    await till.getByRole("button", { name: "Listo" }).click();
  }
  await expect(back).toBeVisible();
  await expect.poll(() => serverUnits(till), { timeout: TILL_SYNC_TIMEOUT }).toBe(17);
});

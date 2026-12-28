import { expect, test } from "./support/fixtures";
import { openUnloading } from "./support/owner";
import { findProduct, inventory, openTill, productButton, serverStock, TILL_SYNC_TIMEOUT } from "./support/till";

/**
 * Spec §S3: the owner adds goods by hand, prices them with the synced "Margen sobre coste" /
 * "Precio de venta (€/kg)" pair and publishes; the tills show the price without a reload.
 *
 * The product keeps one name across runs, so a laptop's demo data gains one product, not one
 * per run. Its price alternates, so every run publishes a change the till has to pick up.
 */
const PRODUCT = "Producto E2E";
const PRICES = [
  { typed: "2,60", markup: "24,4", onTill: new RegExp(`^${PRODUCT}, 2,60\\s€/kg, `) },
  { typed: "2,82", markup: "34,93", onTill: new RegExp(`^${PRODUCT}, 2,82\\s€/kg, `) },
] as const;

test("a manual item priced with the markup presets reaches the open till without a reload", async ({ till, owner }) => {
  await openTill(till);
  const current = findProduct(await inventory(till), PRODUCT);
  const price = current?.current_retail_price_per_kg === 2.6 ? PRICES[1] : PRICES[0];
  const stockBefore = current === null ? 0 : await serverStock(till, 1, PRODUCT);

  await openUnloading(owner);
  const drafts = owner.getByRole("article", { name: PRODUCT, exact: true });
  const draftsBefore = await drafts.count();
  await owner.getByRole("button", { name: "Añadir a mano" }).click();
  const form = owner.getByRole("dialog", { name: "Añadir producto a mano" });
  await form.getByLabel("Producto", { exact: true }).fill(PRODUCT);
  await form.getByLabel("Coste proveedor", { exact: true }).fill("2,00");
  await form.getByLabel("Peso total", { exact: true }).fill("10");
  await form.getByRole("group", { name: "Cajas para Tienda 1" }).getByRole("button", { name: "Sumar 1" }).click();
  await form.getByRole("group", { name: "Cajas para Tienda 3" }).getByRole("button", { name: "Sumar 1" }).click();

  // Both directions of the pair: a preset rewrites the price, a typed price rewrites the markup.
  const markup = form.getByLabel("Margen sobre coste (%)", { exact: true });
  const retailPrice = form.getByLabel("Precio de venta (€/kg)", { exact: true });
  await form.getByRole("button", { name: "50 % premium" }).click();
  // 2,00 as printed -> 2,09 with IVA + recargo -> × 1,5.
  await expect(retailPrice).toHaveValue("3,14");
  await retailPrice.fill(price.typed);
  await expect(markup).toHaveValue(price.markup);
  await expect(form.getByRole("button", { name: "50 % premium" })).toHaveAttribute("aria-pressed", "false");

  await form.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(owner.getByRole("button", { name: `${PRODUCT} añadido` })).toBeVisible();
  await expect(drafts).toHaveCount(draftsBefore + 1);

  await owner.getByRole("button", { name: /^Publicar en las 3 tiendas/ }).click();
  const publish = owner.getByRole("dialog", { name: "Publicar en las 3 tiendas" });
  await expect(publish).not.toHaveCSS("max-width", "none");
  await publish.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(publish).toBeHidden();
  await expect(drafts).toHaveCount(0);

  await expect(productButton(till, PRODUCT)).toHaveAccessibleName(price.onTill, { timeout: TILL_SYNC_TIMEOUT });
  // 10 kg in 2 crates: one crate (5 kg) went into Tienda 1.
  expect(await serverStock(till, 1, PRODUCT)).toBe(stockBefore + 5000);
});

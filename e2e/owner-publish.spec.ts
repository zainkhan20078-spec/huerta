import type { Page } from "@playwright/test";
import { ParseInvoicesResponseSchema } from "@/lib/contracts";
import { expect, test } from "./support/fixtures";
import { openUnloading } from "./support/owner";
import { findProduct, inventory, nextPost, openTill, productButton, serverStock, TILL_SYNC_TIMEOUT } from "./support/till";

/**
 * Spec §S3: the owner adds goods by hand, prices them with the synced "Margen sobre coste" /
 * "Precio de venta (€/kg)" pair and publishes; the tills show the price without a reload.
 *
 * The product keeps one name across runs, so a laptop's demo data gains one product, not one
 * per run. Its price alternates, so every run publishes a change the till has to pick up.
 */
const PRODUCT = "Producto E2E";

/** A 1x1 PNG: the demo's canned answer does not depend on what the photo shows. */
const INVOICE_PHOTO = {
  name: "factura.png",
  mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
};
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

  await owner.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
  const publish = owner.getByRole("dialog", { name: /^Publicar (en las 3 tiendas|precios)$/ });
  await expect(publish).not.toHaveCSS("max-width", "none");
  await publish.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(publish).toBeHidden();
  await expect(drafts).toHaveCount(0);

  await expect(productButton(till, PRODUCT)).toHaveAccessibleName(price.onTill, { timeout: TILL_SYNC_TIMEOUT });
  // 10 kg in 2 crates: one crate (5 kg) went into Tienda 1.
  expect(await serverStock(till, 1, PRODUCT)).toBe(stockBefore + 5000);
});

/**
 * Two owner tabs over the real `publish_invoice_lines`: one still shows the old price of a waiting line while the other
 * changes it. Publishing from the first must leave that line a draft, say both prices, and keep the direct price.
 * The line is a scanned one (the demo's canned factura): it follows the shops' price. A line added by hand keeps the
 * price stored with it (the test after this one).
 */
const spanish = (price: number) => price.toFixed(2).replace(".", ",");

async function publishAll(owner: Page): Promise<void> {
  await owner.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
  const dialog = owner.getByRole("dialog", { name: /^Publicar (en las 3 tiendas|precios)$/ });
  await dialog.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("a price changed in a second tab is not overwritten by publishing in the first", async ({ till, owner }) => {
  await openTill(till);
  await openUnloading(owner);
  const picker = owner.waitForEvent("filechooser");
  await owner.getByRole("button", { name: "Escanear facturas" }).click();
  const parsed = nextPost(owner, "/api/ai/parse-invoices");
  await (await picker).setFiles(INVOICE_PHOTO);
  const { invoices } = ParseInvoicesResponseSchema.parse(await (await parsed).json());

  const onSale = await inventory(till);
  const line = invoices[0]!.lines.find((l) => (findProduct(onSale, l.normalized_product_name)?.current_retail_price_per_kg ?? 0) > 0);
  if (!line) throw new Error("the canned factura has no product that is on sale");
  const name = line.normalized_product_name;
  const old = findProduct(onSale, name)!.current_retail_price_per_kg;
  const [stale, direct] = [spanish(old), spanish(old + 0.1)];

  const drafts = owner.getByRole("article", { name, exact: true });
  await expect(drafts.first()).toBeVisible();
  const waiting = await drafts.count();
  await expect(drafts.first().getByLabel(/^Precio/)).toHaveValue(stale);

  const second = await owner.context().newPage();
  await openUnloading(second);
  await second.getByRole("button", { name: "Cambiar un precio" }).click();
  const chooser = second.getByRole("dialog", { name: "Cambiar un precio" });
  await chooser.getByLabel("Producto", { exact: true }).fill(name);
  await chooser.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  const change = second.getByRole("dialog", { name, exact: true });
  await change.getByLabel("Precio de venta (€/kg)", { exact: true }).fill(direct);
  await change.getByRole("button", { name: `Cambiar a ${direct} €/kg` }).click();
  await expect(change).toBeHidden();
  await second.close();
  // The first tab has not been reloaded and still shows the old price.
  await expect(drafts.first().getByLabel(/^Precio/)).toHaveValue(stale);

  await publishAll(owner);
  await expect(owner.getByText(`${name}: el precio cambió de ${stale} a ${direct} €/kg.`, { exact: true }).first()).toBeVisible();
  // The line is still there, now with the price the shops have, and that price stands.
  await expect(drafts).toHaveCount(waiting);
  await expect(drafts.first().getByLabel(/^Precio/)).toHaveValue(direct);
  expect(findProduct(await inventory(till), name)?.current_retail_price_per_kg).toBe(Number(direct.replace(",", ".")));

  // Publishing again, having seen the new price, takes the line.
  await publishAll(owner);
  await expect(drafts).toHaveCount(0);
  expect(findProduct(await inventory(till), name)?.current_retail_price_per_kg).toBe(Number(direct.replace(",", ".")));
});

/** A line added by hand keeps the price stored with it: skipped, it must not write that price later. */
const BY_HAND = "Producto E2E a mano";

async function addByHand(owner: Page): Promise<void> {
  await owner.getByRole("button", { name: "Añadir a mano" }).click();
  const form = owner.getByRole("dialog", { name: "Añadir producto a mano" });
  await form.getByLabel("Producto", { exact: true }).fill(BY_HAND);
  await form.getByLabel("Coste proveedor", { exact: true }).fill("2,00");
  await form.getByLabel("Peso total", { exact: true }).fill("10");
  await form.getByRole("group", { name: "Cajas para Tienda 1" }).getByRole("button", { name: "Sumar 1" }).click();
  await form.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(form).toBeHidden();
}

async function changePrice(owner: Page, name: string, typed: string): Promise<void> {
  await owner.getByRole("button", { name: "Cambiar un precio" }).click();
  const chooser = owner.getByRole("dialog", { name: "Cambiar un precio" });
  await chooser.getByLabel("Producto", { exact: true }).fill(name);
  await chooser.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  const dialog = owner.getByRole("dialog", { name, exact: true });
  await dialog.getByLabel("Precio de venta (€/kg)", { exact: true }).fill(typed);
  await dialog.getByRole("button", { name: `Cambiar a ${typed} €/kg` }).click();
  await expect(dialog).toBeHidden();
}

test("a skipped line added by hand takes the shop's price, and publishing again does not overwrite it", async ({ till, owner }) => {
  await openTill(till);
  const before = findProduct(await inventory(till), BY_HAND);
  const [stale, direct] = before?.current_retail_price_per_kg === 3 ? ["3,10", "2,80"] : ["3,00", "2,70"];
  const price = () => inventory(till).then((all) => findProduct(all, BY_HAND)?.current_retail_price_per_kg);

  await openUnloading(owner);
  const drafts = owner.getByRole("article", { name: BY_HAND, exact: true });
  if (before === null) {
    await addByHand(owner);
    await publishAll(owner);
  }
  await changePrice(owner, BY_HAND, stale);
  // The dialog closes before the page has the new price: a form filled at once would keep the old one.
  await openUnloading(owner);
  await addByHand(owner);
  await expect(drafts.getByLabel(/^Precio/)).toHaveValue(stale);

  const second = await owner.context().newPage();
  await openUnloading(second);
  await changePrice(second, BY_HAND, direct);
  await second.close();

  await publishAll(owner);
  await expect(owner.getByText(`${BY_HAND}: el precio cambió de ${stale} a ${direct} €/kg.`, { exact: true })).toBeVisible();
  await expect(drafts.getByLabel(/^Precio/)).toHaveValue(direct);
  await publishAll(owner);
  await expect(drafts).toHaveCount(0);
  expect(await price()).toBe(Number(direct.replace(",", ".")));
});

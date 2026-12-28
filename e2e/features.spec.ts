import { randomUUID } from "node:crypto";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { enableScaleSimulator, findProduct, inventory, nextPost, openTill, productButton, serverStock, ticket, TILL_SYNC_TIMEOUT, weighAndTap } from "./support/till";

/**
 * "Funciones" (/admin/ajustes) end to end: the owner stops selling on the tablets (he sells on
 * his own scales) and keeps managing with the app, then puts everything back.
 */

const SHOPS = ["Shop 1", "Shop 2", "Shop 3"];
/** The demo sells on the tablet in these; Shop 3 sells on its own scales. */
const SELLING = ["Shop 1", "Shop 2"];

/** Moves one shop's switch and confirms it. `expected` is checked in the confirmation. */
async function switchIn(owner: Page, feature: string, shop: string, on: boolean, expected: string[] = []): Promise<void> {
  const toggle = owner.getByRole("article", { name: feature }).getByRole("switch", { name: shop });
  await expect(toggle).toHaveAttribute("aria-checked", String(!on));
  await toggle.click();
  const dialog = owner.getByRole("dialog", { name: `¿${on ? "Encender" : "Apagar"} «${feature}» en ${shop}?` });
  for (const text of expected) await expect(dialog).toContainText(text);
  await dialog.getByRole("button", { name: on ? "Encender" : "Apagar" }).click();
  await expect(dialog).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-checked", String(on));
}

async function restoreDefaults(owner: Page): Promise<void> {
  await owner.goto("/admin/ajustes");
  const restore = owner.getByRole("button", { name: "Restaurar valores por defecto" });
  if (await restore.isDisabled()) return;
  await restore.click();
  await owner.getByRole("dialog", { name: "¿Restaurar los valores por defecto?" }).getByRole("button", { name: "Restaurar" }).click();
  await expect(restore).toBeDisabled();
}

/** The poll that tells the open till its till is switched off. */
async function toldTillIsOff(response: Response): Promise<boolean> {
  if (!response.url().endsWith("/api/pos/inventory")) return false;
  const { features = [] } = (await response.json()) as { features?: Array<{ key: string; shop_id: number | null; enabled: boolean }> };
  return features.some((f) => f.key === "till" && f.shop_id === 1 && !f.enabled);
}

test("every till off: the open ticket is finished, waste and stock keep working, and restoring brings selling back", async ({ till, owner, page }) => {
  test.setTimeout(150_000);
  await restoreDefaults(owner);
  try {
    await openTill(till);
    await enableScaleSimulator(till);
    await expect(till.getByRole("alert").filter({ hasText: "SIMULADOR: LOS PESOS SON INVENTADOS" })).toBeVisible();
    const naranja = await serverStock(till, 1, "Naranja");
    await weighAndTap(till, "Naranja", 500);
    await expect(ticket(till).getByRole("listitem")).toHaveCount(1);

    await owner.goto("/admin/ajustes");
    // Turning a till on asks about metrology and the gestor first.
    const shop3 = owner.getByRole("article", { name: "Caja de la tienda" }).getByRole("switch", { name: "Shop 3" });
    await expect(shop3).toHaveAttribute("aria-checked", "false");
    await shop3.click();
    const ask = owner.getByRole("dialog", { name: "¿Encender «Caja de la tienda» en Shop 3?" });
    await expect(ask).toContainText("confirma con metrología (género al peso) y con tu gestor (tickets)");
    await ask.getByRole("button", { name: "Cancelar" }).click();
    await expect(shop3).toHaveAttribute("aria-checked", "false");

    const told = till.waitForResponse(toldTillIsOff, { timeout: TILL_SYNC_TIMEOUT + 30_000 });
    for (const shop of SELLING) {
      const last = shop === SELLING.at(-1) ? ["Ninguna tienda podrá vender en las tablets."] : [];
      await switchIn(owner, "Caja de la tienda", shop, false, ["Deja de funcionar", "Sigue funcionando", `Merma (${shop})`, ...last]);
    }
    await expect(owner.getByRole("region", { name: "Cambios recientes" }).getByRole("listitem").first()).toContainText("Apagó «Caja de la tienda» en Shop 2");

    // The till has heard, but never changes in the middle of a ticket.
    await told;
    await expect(till.getByRole("heading", { level: 1, name: "Caja · Shop 1" })).toBeVisible();
    await expect(ticket(till).getByRole("radio", { name: "Tarjeta" })).toBeVisible();

    const charged = nextPost(till, "/api/pos/sales");
    await ticket(till).getByRole("button", { name: "Cobrar" }).click();
    expect((await charged).status()).toBe(200);
    await expect(till.getByRole("heading", { level: 1, name: "Tienda · Shop 1" })).toBeVisible();
    await expect(ticket(till)).toHaveCount(0);
    await expect.poll(() => serverStock(till, 1, "Naranja")).toBe(naranja - 500);

    // A tablet opened now still does its work: a merma with a typed weight (no scale here).
    await till.reload();
    await expect(till.getByText("La caja está apagada en esta tablet: aquí no se vende.")).toBeVisible();
    await expect(till.getByRole("radio", { name: "Merma" })).toBeChecked();
    const lechuga = await serverStock(till, 1, "Lechuga");
    await productButton(till, "Lechuga").click();
    const typed = till.getByRole("dialog", { name: "Peso de Lechuga" });
    await typed.getByLabel("Peso en kilos").fill("0,350");
    await typed.getByRole("button", { name: "Continuar" }).click();
    const confirmation = till.getByRole("dialog", { name: "Registrar merma" });
    await confirmation.getByRole("button", { name: "Registrar merma" }).click();
    await expect(confirmation).toBeHidden();
    await expect.poll(() => serverStock(till, 1, "Lechuga")).toBe(lechuga - 350);

    // Stock of the other shops and transfers.
    await till.getByRole("radio", { name: "Stock Otras Tiendas" }).click();
    await till.getByRole("button", { name: /^Pedir traspaso de .+ desde Shop 3: / }).first().click();
    const request = till.getByRole("dialog", { name: "Pedir Traspaso" });
    const requested = nextPost(till, "/api/pos/transfers");
    await request.getByRole("button", { name: "Pedir Traspaso" }).click();
    expect((await requested).ok()).toBe(true);
    await request.getByRole("button", { name: "Cerrar", exact: true }).click();

    await page.goto("/");
    await expect(page.getByText("Sin caja", { exact: true })).toHaveCount(SHOPS.length);

    // Off is refused by the server, not only hidden.
    await switchIn(owner, "Merma", "Shop 1", false);
    const lechugaId = findProduct(await inventory(till), "Lechuga")?.id;
    const refused = await till.request.post("/api/pos/spoilage", { data: { event_id: randomUUID(), shop_id: 1, product_id: lechugaId, grams: 100 } });
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "FEATURE_OFF" } });

    await restoreDefaults(owner);
    await page.reload();
    await expect(page.getByText("Sin caja", { exact: true })).toHaveCount(1);
    await till.reload();
    await expect(till.getByRole("heading", { level: 1, name: "Caja · Shop 1" })).toBeVisible();
    await expect(till.getByRole("button", { name: "Merma", exact: true })).toBeVisible();
    await expect(ticket(till).getByRole("radio", { name: "Bizum" })).toBeVisible();
    await expect.poll(() => serverStock(till, 1, "Lechuga")).toBe(lechuga - 350);
  } finally {
    // The specs share one database: leave the switches as they were found.
    await restoreDefaults(owner);
  }
});

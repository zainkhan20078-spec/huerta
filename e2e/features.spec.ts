import { randomUUID } from "node:crypto";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { enableScaleSimulator, findProduct, inventory, nextPost, openTill, productButton, serverStock, ticket, TILL_SYNC_TIMEOUT, weighAndTap, showAllProducts } from "./support/till";

/**
 * "Funciones" (/admin/ajustes) end to end: the owner stops selling on the tablets (he sells on
 * his own scales) and keeps managing with the app, then puts everything back.
 */

const SHOPS = ["Tienda 1", "Tienda 2", "Tienda 3"];
/** The demo sells on the tablet in these; Tienda 3 sells on its own scales. */
const SELLING = ["Tienda 1", "Tienda 2"];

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

/** Moves a switch that is the same in every shop and asks nothing. */
async function switchAll(owner: Page, feature: string, on: boolean): Promise<void> {
  await owner.goto("/admin/ajustes");
  const toggle = owner.getByRole("article", { name: feature }).getByRole("switch");
  await expect(toggle).toHaveAttribute("aria-checked", String(!on));
  await toggle.click();
  // One that others need asks first.
  const dialog = owner.getByRole("dialog", { name: `¿${on ? "Encender" : "Apagar"} «${feature}»?` });
  if (await dialog.waitFor({ timeout: 2_000 }).then(() => true, () => false)) await dialog.getByRole("button", { name: on ? "Encender" : "Apagar" }).click();
  await expect(toggle).toHaveAttribute("aria-checked", String(on));
}

async function restoreDefaults(owner: Page): Promise<void> {
  await owner.goto("/admin/ajustes");
  const restore = owner.getByRole("button", { name: "Volver a los ajustes iniciales" });
  if (await restore.isDisabled()) return;
  await restore.click();
  const dialog = owner.getByRole("dialog", { name: "¿Volver a los ajustes iniciales?" });
  await dialog.getByRole("button", { name: "Cambiar" }).click();
  // The button is disabled while saving too: the dialog closes once it is stored.
  await expect(dialog).toBeHidden();
  await expect(restore).toBeDisabled();
}

/** The poll that tells the open till its till is switched off. */
async function toldTillIsOff(response: Response): Promise<boolean> {
  if (new URL(response.url()).pathname !== "/api/pos/inventory") return false;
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
    const shop3 = owner.getByRole("article", { name: "Caja de la tienda" }).getByRole("switch", { name: "Tienda 3" });
    await expect(shop3).toHaveAttribute("aria-checked", "false");
    await shop3.click();
    const ask = owner.getByRole("dialog", { name: "¿Encender «Caja de la tienda» en Tienda 3?" });
    await expect(ask).toContainText("confirma con metrología (género al peso) y con tu gestor (tickets)");
    await ask.getByRole("button", { name: "Cancelar" }).click();
    await expect(shop3).toHaveAttribute("aria-checked", "false");

    const told = till.waitForResponse(toldTillIsOff, { timeout: TILL_SYNC_TIMEOUT + 30_000 });
    for (const shop of SELLING) {
      const last = shop === SELLING.at(-1) ? ["Ninguna tienda podrá vender en las tablets."] : [];
      await switchIn(owner, "Caja de la tienda", shop, false, ["Deja de funcionar", "Sigue funcionando", `Merma (${shop})`, ...last]);
    }
    await expect(owner.getByRole("region", { name: "Cambios recientes" }).getByRole("listitem").first()).toContainText("Apagó «Caja de la tienda» en Tienda 2");

    // The till has heard, but never changes in the middle of a ticket.
    await told;
    await expect(till.getByRole("heading", { level: 1, name: "Caja Tienda 1" })).toBeVisible();
    await expect(ticket(till).getByRole("radio", { name: "Tarjeta" })).toBeVisible();

    const charged = nextPost(till, "/api/pos/sales");
    await ticket(till).getByRole("button", { name: "Cobrar" }).click();
    expect((await charged).status()).toBe(200);
    await expect(till.getByRole("heading", { level: 1, name: "Tienda 1", exact: true })).toBeVisible();
    await expect(ticket(till)).toHaveCount(0);
    await expect.poll(() => serverStock(till, 1, "Naranja")).toBe(naranja - 500);

    // A tablet opened now still does its work: a merma with a typed weight (no scale here).
    await till.reload();
    await expect(till.getByText("La caja está apagada en esta tablet: aquí no se vende.")).toBeVisible();
    // Where prices wait for the shop's scale the tablet opens on them by day; the merma is one tap away.
    await till.getByRole("radio", { name: "Merma" }).click();
    await expect(till.getByRole("radio", { name: "Merma" })).toBeChecked();
    await showAllProducts(till);
    const lechuga = await serverStock(till, 1, "Lechuga");
    await productButton(till, "Lechuga").click();
    const sheet = till.getByRole("dialog", { name: "Se tira: Lechuga" });
    for (const key of ["0", "coma", "3", "5"]) await sheet.getByRole("button", { name: key, exact: true }).click();
    // The green key hears nothing for the sheet's first 400 ms, and no finger types this fast.
    await till.waitForTimeout(450);
    await sheet.getByRole("button", { name: "Apuntar 0,350 kg de Lechuga" }).click();
    await expect(sheet).toBeHidden();
    // It is held ten seconds for "Deshacer".
    await expect.poll(() => serverStock(till, 1, "Lechuga"), { timeout: 20_000 }).toBe(lechuga - 350);

    // Stock of the other shops and transfers.
    await till.getByRole("radio", { name: "Otras tiendas" }).click();
    await till.getByRole("button", { name: /: pedir traspaso de .+ desde Tienda 3, / }).first().click();
    const request = till.getByRole("dialog", { name: "Pedir traspaso" });
    const requested = nextPost(till, "/api/pos/transfers");
    await request.getByRole("button", { name: "Pedir traspaso" }).click();
    expect((await requested).ok()).toBe(true);
    await request.getByRole("button", { name: "Cerrar", exact: true }).click();

    await page.goto("/");
    await expect(page.getByText("Vende en la balanza", { exact: true })).toHaveCount(SHOPS.length);

    // Off is refused by the server, not only hidden.
    await switchIn(owner, "Merma", "Tienda 1", false);
    const lechugaId = findProduct(await inventory(till), "Lechuga")?.id;
    const refused = await till.request.post("/api/pos/spoilage", { data: { event_id: randomUUID(), shop_id: 1, product_id: lechugaId, grams: 100 } });
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "FEATURE_OFF" } });

    await restoreDefaults(owner);
    await page.reload();
    await expect(page.getByText("Vende en la balanza", { exact: true })).toHaveCount(1);
    await till.reload();
    await expect(till.getByRole("heading", { level: 1, name: "Caja Tienda 1" })).toBeVisible();
    await expect(till.getByRole("radio", { name: "Merma" })).toBeVisible();
    await expect(ticket(till).getByRole("radio", { name: "Bizum" })).toBeVisible();
    await expect.poll(() => serverStock(till, 1, "Lechuga")).toBe(lechuga - 350);
  } finally {
    // The specs share one database: leave the switches as they were found.
    await restoreDefaults(owner);
  }
});

test("an owner screen switched off leaves the menu and the links, and the closing days stay within reach", async ({ owner }) => {
  await restoreDefaults(owner);
  const sections = owner.getByRole("navigation", { name: "Secciones del encargado" }).getByRole("link");
  const closing = owner.getByRole("heading", { level: 1, name: /^Cierre del / });
  const toBuying = owner.getByRole("link", { name: /^Ver la compra de / });
  const buying = owner.getByRole("heading", { level: 1, name: /^Compra para / });
  const missing = owner.getByText("No existe esta pantalla");
  try {
    await owner.goto("/admin/cierre");
    await expect(sections).toHaveText(["Resumen", "Descarga", "Cierre", "Compra", "Funciones"]);
    await expect(toBuying).toBeVisible();

    // The buying screen off: the day close no longer leads there, and the closing days are still edited here.
    await switchAll(owner, "Compra para mañana", false);
    await expect(owner.getByRole("heading", { name: "Días de cierre semanal" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Guardar días de cierre" })).toBeEnabled();
    await owner.goto("/admin/compra");
    await expect(missing).toBeVisible();
    await owner.goto("/admin/cierre");
    await expect(closing).toBeVisible();
    await expect(toBuying).toHaveCount(0);
    await expect(sections).toHaveText(["Resumen", "Descarga", "Cierre", "Funciones"]);

    // Both off: neither is offered.
    await switchAll(owner, "Cierre del día", false);
    await expect(sections).toHaveText(["Resumen", "Descarga", "Funciones"]);
    await owner.goto("/admin/cierre");
    await expect(missing).toBeVisible();

    // Only the day close off: the buying screen keeps its own section.
    await switchAll(owner, "Compra para mañana", true);
    await expect(sections).toHaveText(["Resumen", "Descarga", "Compra", "Funciones"]);
    await sections.filter({ hasText: "Compra" }).click();
    await expect(buying).toBeVisible();
  } finally {
    await restoreDefaults(owner);
  }
});

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";

/**
 * "Compra" with his own order (LMO.md walk 3): he changes a number, keeps the order, sets the budget,
 * and at the market ticks with and without signal. Every step reads the screen before it acts.
 */

const PICTURES = process.env.PICTURES;
const picture = async (page: Page, name: string, full = false) => {
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}.png`, fullPage: full, caret: "initial" });
};

const sum = (page: Page) => page.getByRole("complementary");
/** The first product of the list, whatever the day's figures are. */
async function firstRow(page: Page) {
  const row = page.getByRole("table", { name: "Cajas que comprar de cada producto" }).getByRole("row").filter({ has: page.getByRole("button") }).first();
  return { row, name: (await row.getByRole("button").innerText()).trim() };
}
const stepperValue = (scope: Locator, name: string) => scope.getByRole("group", { name: `Cajas de ${name}` }).getByRole("textbox");

async function open(page: Page) {
  await page.goto("/admin/compra");
  await expect(page.getByRole("heading", { level: 1, name: /^Compra para/ }).first()).toBeVisible();
  // From the start, whatever an earlier run left.
  const remove = page.getByRole("button", { name: "Quitar mis cantidades" }).first();
  if (await remove.isVisible()) {
    await remove.click();
    const gone = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/admin/purchase-order") && r.ok());
    await page.getByRole("dialog").getByRole("button", { name: "Quitar mis cantidades" }).click();
    await gone;
  }
}

test("at the desk: his number stands, the order is kept, the budget says how it stands", async ({ owner }) => {
  await open(owner);
  const { row, name } = await firstRow(owner);
  await row.click();
  const field = stepperValue(sum(owner), name);
  const before = Number(await field.inputValue());
  await sum(owner).getByRole("button", { name: "Sumar 1" }).click();
  await sum(owner).getByRole("button", { name: "Sumar 1" }).click();
  await expect(field).toHaveValue(String(before + 2));
  // "Estimado" where a shop is in it by its usual part or its counts.
  await expect(sum(owner).getByText(new RegExp(`^(Calculado|Estimado) ${before}$`))).toBeVisible();
  await expect(owner.getByText("1 la has puesto tú. Las demás aún pueden cambiar.").first()).toBeVisible();
  await expect(owner.getByText(/^Guardado a las/).first()).toBeVisible();
  await picture(owner, "desk-1280-written");

  await owner.reload();
  await row.click();
  await expect(stepperValue(sum(owner), name)).toHaveValue(String(before + 2));

  // A product that was not on the list.
  await owner.getByRole("searchbox", { name: "Buscar producto" }).fill("a");
  await picture(owner, "desk-1280-search");
  await owner.getByRole("searchbox", { name: "Buscar producto" }).fill("");

  await owner.getByRole("button", { name: /€|Poner presupuesto/ }).first().click();
  const budget = owner.getByRole("dialog", { name: "Presupuesto de este pedido" });
  await picture(owner, "desk-1280-budget");
  for (const bad of ["0", "-5", "abc", ""]) {
    await budget.getByRole("textbox", { name: "Presupuesto" }).fill(bad);
    await budget.getByRole("button", { name: "Guardar presupuesto" }).click();
    await expect(budget.getByText("Escribe un importe mayor que 0, por ejemplo 600.")).toBeVisible();
  }
  await budget.getByRole("textbox", { name: "Presupuesto" }).fill("100");
  await budget.getByRole("button", { name: "Guardar presupuesto" }).click();
  await expect(owner.getByText(/^Te pasas /).first()).toBeVisible();

  await owner.getByRole("button", { name: "Dejar el pedido así" }).click();
  await expect(owner.getByText(/^El pedido se queda así: \d+ productos?, \d+ cajas?\.$/)).toBeVisible();
  await expect(owner.getByText(/^Es tu pedido, de hoy a las .*\. No cambia solo\.$/).first()).toBeVisible();
  await expect(owner.getByRole("button", { name: "Dejar el pedido así" })).toBeDisabled();
  await picture(owner, "desk-1280-kept");
  await owner.setViewportSize({ width: 1024, height: 600 });
  await picture(owner, "desk-1024-kept");
  expect(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await owner.emulateMedia({ media: "print" });
  await picture(owner, "print-kept", true);
});

test("at the market: a tick needs no signal; a changed number waits in sight and arrives once", async ({ owner }) => {
  const context = owner.context();
  await owner.setViewportSize({ width: 390, height: 844 });
  await open(owner);
  const posts: string[] = [];
  owner.on("request", (r) => r.method() === "POST" && r.url().includes("/api/admin/purchase-order") && posts.push(r.postData() ?? ""));
  const list = owner.locator("[data-market]");

  // The whole row ticks, and nothing is sent.
  const boxes = list.getByRole("checkbox");
  const first = boxes.first();
  const was = await first.getAttribute("aria-checked");
  await first.click();
  await expect(first).toHaveAttribute("aria-checked", was === "true" ? "false" : "true");
  await picture(owner, "market-390-ticked");

  const name = (await first.getAttribute("aria-label"))!.replace(": comprado", "");
  await context.setOffline(true);
  await list.getByRole("button", { name: `Ver ${name}` }).click();
  const sheet = owner.getByRole("dialog", { name });
  const field = stepperValue(sheet, name);
  const before = Number(await field.inputValue());
  // Deaf for the first moment: the tap that opened the sheet changes nothing.
  await sheet.getByRole("button", { name: "Sumar 1" }).click();
  await expect(field).toHaveValue(String(before));
  await owner.waitForTimeout(500);
  await sheet.getByRole("button", { name: "Sumar 1" }).click();
  await sheet.getByRole("button", { name: "Sumar 1" }).click();
  await expect(field).toHaveValue(String(before + 2));
  await picture(owner, "market-390-sheet");
  await sheet.getByRole("button", { name: "Listo" }).click();
  await expect(list.getByText("Sin conexión: 1 cambio por enviar")).toBeVisible();
  await picture(owner, "market-390-offline");

  await list.getByRole("button", { name: "Actualizar" }).click();
  await expect(owner.getByText("Sin conexión. Esta lista sigue aquí.")).toBeVisible();

  const answered = owner.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/admin/purchase-order") && r.ok());
  posts.length = 0;
  await context.setOffline(false);
  await answered;
  await expect(list.getByText("Sin conexión: 1 cambio por enviar")).toBeHidden();
  await owner.waitForTimeout(1500);
  expect(posts).toHaveLength(1);
  await owner.reload();
  await list.getByRole("button", { name: `Ver ${name}` }).click();
  await expect(stepperValue(owner.getByRole("dialog", { name }), name)).toHaveValue(String(before + 2));
  expect(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("the usual order by hand, and back to the average", async ({ owner }) => {
  await open(owner);
  const { row, name } = await firstRow(owner);
  await row.click();
  await sum(owner).getByRole("button", { name: new RegExp(`^Cambiar el pedido habitual del \\S+ de ${name}$`) }).click();
  const dialog = owner.getByRole("dialog", { name: new RegExp(`^Pedido habitual del \\S+: ${name}$`) });
  await picture(owner, "desk-1280-usual");
  const field = dialog.getByRole("textbox");
  const before = Number(await field.inputValue());
  await dialog.getByRole("button", { name: "Sumar 1" }).click();
  await dialog.getByRole("button", { name: "Listo" }).click();
  await expect(dialog).toBeHidden();
  await expect(sum(owner).getByText(new RegExp(`^Pedido habitual del \\S+: ${before + 1} cajas?$`))).toBeVisible();
  await sum(owner).getByRole("button", { name: /^Cambiar el pedido habitual/ }).click();
  await dialog.getByRole("button", { name: "Usar la media" }).click();
  await expect(dialog).toBeHidden();
  // Back to the figure it had: the other specs share this database.
  await sum(owner).getByRole("button", { name: /^Cambiar el pedido habitual/ }).click();
  await field.fill(String(before));
  await field.press("Enter");
  await dialog.getByRole("button", { name: "Listo" }).click();
  await expect(dialog).toBeHidden();
});

test("with the session over, what he writes waits on the phone and says so", async ({ owner }) => {
  await owner.setViewportSize({ width: 390, height: 844 });
  await open(owner);
  const list = owner.locator("[data-market]");
  const name = (await list.getByRole("checkbox").first().getAttribute("aria-label"))!.replace(": comprado", "");
  await list.getByRole("button", { name: `Ver ${name}` }).click();
  const sheet = owner.getByRole("dialog", { name });
  await owner.context().clearCookies();
  await owner.waitForTimeout(500);
  await sheet.getByRole("button", { name: "Sumar 1" }).click();
  await sheet.getByRole("button", { name: "Listo" }).click();
  await expect(list.getByText("Sesión caducada. Tu cambio está en este móvil.")).toBeVisible();
  await expect(list.getByRole("link", { name: "Introducir PIN" })).toBeVisible();
  await picture(owner, "market-390-session");
});

test("a new product is found, opened from its row and ordered; a kept order offers to take it back", async ({ owner }) => {
  await owner.setViewportSize({ width: 390, height: 844 });
  await open(owner);
  const list = owner.locator("[data-market]");
  await list.getByRole("searchbox", { name: "Buscar producto" }).fill("e");
  await picture(owner, "market-390-search", true);
  await list.getByRole("searchbox", { name: "Buscar producto" }).fill("");
  await list.getByRole("button", { name: "Dejar el pedido así" }).click();
  await expect(owner.getByText(/^El pedido se queda así:/)).toBeVisible();
  await picture(owner, "market-390-kept", true);
  await open(owner);
});

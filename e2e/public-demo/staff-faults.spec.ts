import type { Page } from "@playwright/test";
import { DEAF_MS, openClosing } from "../support/closing";
import { expect, test } from "../support/fixtures";
import { enterPin } from "../support/login";
import { showAllProducts, ticket, weighAndTap } from "../support/till";

/** What a test of the screens by staff found in release 4, on the public demo's own data. */

async function till(page: Page, shop: number): Promise<void> {
  await page.goto(`/login?next=/pos/${shop}`);
  await page.getByRole("button", { name: "Entrar con el PIN 5678" }).click();
  await expect(page.locator("[data-till]")).toBeVisible({ timeout: 45_000 });
}

const category = (page: Page, name: string) => page.getByRole("radiogroup", { name: "Categoría" }).getByRole("radio", { name }).click();
const unit = (page: Page, name: RegExp) => page.getByRole("button", { name }).first().click();

/** The line with this name lies whole inside the ticket's list, and its keys are full size. */
async function wholeLine(page: Page, name: string): Promise<void> {
  const line = ticket(page).getByRole("listitem").filter({ hasText: name });
  await expect
    .poll(() =>
      line.evaluate((li) => {
        const list = li.closest("ol")!.parentElement!.getBoundingClientRect();
        const box = li.getBoundingClientRect();
        const small = [...li.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().height < 64 || b.getBoundingClientRect().width < 64).length;
        return { above: Math.max(0, Math.round(list.top - box.top)), below: Math.max(0, Math.round(box.bottom - list.bottom)), small };
      }),
    )
    .toEqual({ above: 0, below: 0, small: 0 });
}

test("at 1024x600 the newest line of the ticket is whole, weighed or packaged, with the simulator's bar and without", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await till(page, 1);
  await category(page, "Envasados");
  await unit(page, /Refresco de cola/);
  await wholeLine(page, "Refresco de cola");
  await unit(page, /Huevos Demo/);
  await wholeLine(page, "Huevos Demo");
  await showAllProducts(page);
  await weighAndTap(page, "Naranja", 1000);
  await wholeLine(page, "Naranja");
  await weighAndTap(page, "Pera Conferencia", 500);
  await category(page, "Envasados");
  await unit(page, /Miel Demo/);
  await unit(page, /Zacusc/);
  await expect(ticket(page).getByRole("listitem")).toHaveCount(6);
  await wholeLine(page, "Zacusc");
  // A unit more of a line further up brings that line back whole.
  await unit(page, /Refresco de cola Demo 2 L, /);
  await wholeLine(page, "Refresco de cola");

  await page.getByRole("button", { name: "Ajustes de la balanza" }).click();
  const settings = page.getByRole("dialog", { name: "Ajustes de la balanza" });
  await settings.getByRole("switch", { name: "Usar simulador" }).click();
  await settings.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Simulador de balanza" })).toBeHidden();
  await unit(page, /Agua Demo/);
  await wholeLine(page, "Agua Demo");

  // Charged by card, and said so; the next ticket is cash again.
  await ticket(page).getByRole("radio", { name: "Tarjeta" }).click();
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(page).getByText(/^Cobrado /)).toContainText("con tarjeta");
  await expect(ticket(page).getByRole("radio", { name: "Efectivo" })).toBeChecked();

  // Merma with nothing on the ticket: nothing to charge.
  await page.getByRole("radio", { name: "Merma" }).click();
  await expect(ticket(page).getByRole("button", { name: "Cobrar" })).toBeHidden({ timeout: 15_000 });
  await expect(ticket(page)).toContainText("aquí no se cobra nada");
});

test("«Contar envasados» says what was counted, and shows it when it is opened again", async ({ page }) => {
  await till(page, 2);
  await openClosing(page);
  const row = page.getByRole("button", { name: /^Contar envasados/ });
  await expect(row).toContainText("Opcional");
  // The number over the keys is that of the rows that are steps and not done.
  await expect(page.getByRole("heading", { name: /^Faltan? / })).toHaveText(`Faltan ${await page.getByRole("button", { name: /(Sin hacer|A medias)/ }).count()} pasos`);
  await row.click();
  await page.waitForTimeout(DEAF_MS);
  const pad = page.getByRole("group", { name: "Teclado de números" });
  await pad.getByRole("button", { name: "2", exact: true }).click();
  await pad.getByRole("button", { name: "Siguiente" }).click();
  await pad.getByRole("button", { name: "1", exact: true }).click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: "Listo" }).click();
  await expect(row).toContainText("1 de 8");
  await expect(row).toContainText("Opcional");
  await expect(row).not.toContainText("A medias");
  await row.click();
  const first = page.getByRole("listitem").first();
  await expect(first).toContainText("Contado a las");
  await expect(first.getByRole("button", { name: /^Cajas de .*: 2$/ })).toBeVisible();
  await expect(first.getByRole("button", { name: /^Sueltas de .*: 1$/ })).toBeVisible();
});

test("«Poner un ejemplo» fills an ordinary day and never stands over a saved total", async ({ page }) => {
  await till(page, 3);
  await openClosing(page);
  await page.getByRole("button", { name: /^Ventas de la balanza/ }).click();
  await page.waitForTimeout(DEAF_MS);
  const before = await page.getByText(/^El .+: [\d.]+,\d\d\s€$/).first().innerText();
  const euros = (text: string) => Number(text.replace(/^.*: /, "").replace(/[^\d,]/g, "").replace(",", "."));
  await page.getByRole("button", { name: "Poner un ejemplo" }).click();
  const green = page.locator("[data-green-key]");
  await expect(green).toHaveText(/^Apuntar /);
  const typed = euros(await green.innerText());
  expect(typed / euros(before)).toBeGreaterThan(0.7);
  expect(typed / euros(before)).toBeLessThan(1.3);
  await page.waitForTimeout(DEAF_MS);
  await green.click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: "Sí, está borrado" }).click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: /^Ventas de la balanza.*Hecho/ }).click();
  await expect(page.getByRole("button", { name: "Cambiar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Poner un ejemplo" })).toHaveCount(0);
});

test("«Compra» says the day of an odd count and what the record says now", async ({ page }) => {
  await page.goto("/login?next=/admin/compra");
  await enterPin(page, "1234");
  const doubtful = page.getByRole("region", { name: "Recuentos que no pueden ser" });
  await expect(doubtful).toContainText(/Tienda 2, Tomate Daniela: (Hoy|El \S+ \d+) han contado/, { timeout: 45_000 });
  await expect(doubtful).toContainText(/Ahora el registro dice [\d.]+,\d{3} kg/);
});

/** The weight's figures and state, whole, on the screen and under no key. */
async function weightInTheClear(page: Page): Promise<void> {
  const group = page.getByRole("group", { name: /^Peso:/ });
  for (const part of [group.locator("output"), group.locator(":scope > span")]) {
    await expect(part).toBeInViewport({ ratio: 1 });
    const box = (await part.boundingBox())!;
    for (const key of await page.locator("header").getByRole("button").or(page.locator("header").getByRole("link")).all()) {
      const k = await key.boundingBox();
      if (k === null) continue;
      const apart = box.x + box.width <= k.x || k.x + k.width <= box.x || box.y + box.height <= k.y || k.y + k.height <= box.y;
      expect(apart, `${await key.getAttribute("aria-label")} over the weight`).toBe(true);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
}

test("on a phone the weight is whole, with a scale and without one", async ({ page }) => {
  await till(page, 1);
  const phones = async () => {
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await weightInTheClear(page);
    }
  };
  // The heaviest the scale can show: the widest figures.
  await page.getByRole("slider", { name: "Peso simulado" }).fill("14995");
  await phones();
  // And the till still has its two full rows of products under it (session.spec.ts).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Ajustes de la balanza" }).click();
  const settings = page.getByRole("dialog", { name: "Ajustes de la balanza" });
  await settings.getByRole("switch", { name: "Usar simulador" }).click();
  await settings.getByRole("button", { name: "Cerrar", exact: true }).click();
  // Without a scale there is nothing to read, and a phone shows no figure to be cut: the key says why.
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator("header").getByRole("button", { name: "Conectar balanza" }).filter({ visible: true })).toBeInViewport({ ratio: 1 });
    expect((await page.getByRole("group", { name: /^Peso:/ }).boundingBox())!.width).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  }
});

test("an ordinary count of packaged goods asks nothing, and binned units leave the tile with the next poll", async ({ page }) => {
  await till(page, 1);
  const response = await page.request.get("/api/pos/inventory?v=2&shop=1");
  const data = (await response.json()) as { products: Array<{ id: string; name: string; units_per_case?: number }>; inventory: Array<{ shop_id: number; product_id: string; remaining_units?: number }> };
  const water = data.products.find((p) => p.name.startsWith("Agua Demo"))!;
  const there = data.inventory.find((r) => r.shop_id === 1 && r.product_id === water.id)!.remaining_units!;
  const size = water.units_per_case!;
  // More than the case or so that the till would take where it knew of no stock at all.
  expect(there).toBeGreaterThan(2 * size);

  await page.getByRole("radio", { name: "Otras tiendas" }).click();
  await page.getByRole("button", { name: "Contar envasados" }).click();
  await page.waitForTimeout(DEAF_MS);
  await page.getByRole("button", { name: new RegExp(`^Cajas de ${water.name}`) }).click();
  const pad = page.getByRole("group", { name: "Teclado de números" });
  const type = async (figure: number) => {
    for (const digit of String(figure)) await pad.getByRole("button", { name: digit, exact: true }).click();
    await pad.getByRole("button", { name: "Siguiente" }).click();
  };
  await type(Math.floor(there / size));
  await type(there % size);
  // Leaving the row is when an odd figure is asked about.
  await expect(page.getByRole("button", { name: "Sí, es así" })).toBeHidden();
  await page.getByRole("button", { name: "Listo" }).click();
  await expect(page.getByRole("button", { name: "Contar envasados" })).toBeVisible();

  await page.getByRole("radio", { name: "Venta" }).click();
  await category(page, "Envasados");
  // Not the beans: Tienda 1 keeps none of them over (unit-day.ts), so late in a week there may be one jar or none. The juice is never below nine. A tile that well stocked prints no figure, but its name says it.
  const juice = page.getByRole("button", { name: /Zumo de naranja Demo/ }).first();
  const left = async () => Number(/(\d+) uds?$/.exec((await juice.getAttribute("aria-label")) ?? "")?.[1]);
  await expect.poll(left).toBeGreaterThan(1);
  const before = await left();
  await page.getByRole("radio", { name: "Merma" }).click();
  await juice.click();
  const sheet = page.getByRole("dialog", { name: /^Se tira: Zumo de naranja/ });
  await page.waitForTimeout(DEAF_MS);
  await sheet.getByRole("button", { name: /^Apuntar 1 unidad/ }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(left, { timeout: 45_000 }).toBe(before - 1);
});

/**
 * Release 4 on GitHub, Chromium on Linux: the simulator's bar had 1 px to spare at 1024, so text drawn a little wider put its
 * keys on a second line and the ticket lost 76 px. Here the text is made a little wider, as another system or tablet draws it.
 */
test("at 1024x600 the newest line stays whole with text a little wider, as another system draws it", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await till(page, 1);
  await page.addStyleTag({ content: "body { letter-spacing: 0.4px }" });
  await category(page, "Envasados");
  await unit(page, /Refresco de cola/);
  await wholeLine(page, "Refresco de cola");
});

test("the newest line stays whole when the ticket loses room after it was added, unless staff scrolled away", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await till(page, 1);
  await category(page, "Envasados");
  for (const name of [/Huevos Demo/, /Miel Demo/, /Zacusc/, /Agua Demo/]) await unit(page, name);
  await wholeLine(page, "Agua Demo");
  // Something above or under the list grows after the scroll: a bar, a notice, a second line in the total.
  const taller = (px: number) => page.addStyleTag({ content: `aside[aria-label="Ticket"] footer { padding-bottom: ${px}px !important }` });
  await taller(52);
  await wholeLine(page, "Agua Demo");

  // Looking at an older line by hand: nothing pulls the list back until something is added.
  const list = ticket(page).getByRole("list").locator("..");
  const at = () => list.evaluate((el) => Math.round(el.scrollTop));
  await list.hover();
  await page.mouse.wheel(0, -2_000);
  await expect.poll(at).toBe(0);
  await taller(12);
  await taller(52);
  await page.waitForTimeout(600);
  expect(await at()).toBe(0);
  await unit(page, /Judías Demo/);
  await wholeLine(page, "Judías Demo");
});

import type { Page } from "@playwright/test";
import { enterPin } from "../support/login";
import { expect, test } from "./moments";

/**
 * The days that come up rarely, on the built app: only there is a page really divided between the
 * server and the browser, so only there does a page that cannot be drawn show.
 */

async function openAsOwner(page: Page, screen: string): Promise<void> {
  await page.goto(`/login?next=${screen}`);
  await enterPin(page, "1234");
  await expect(page).toHaveURL(new RegExp(`${screen}$`));
}

test.describe("on 31 December, with the shops closed the next day", () => {
  test.use({ moment: "2026-12-31T18:00:00+01:00" });

  test("Compra says why there is nothing to buy, and leads to the next list", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: /^Compra para mañana/ }).click();
    await enterPin(page, "1234");
    await expect(page.getByText("Mañana no hay compra: las tiendas cierran por Año Nuevo.")).toBeVisible();
    await page.getByRole("link", { name: "Ver la compra del sábado 2" }).click();
    await expect(page.getByRole("table", { name: "Cajas que comprar de cada producto" })).toBeVisible();
  });
});

test.describe("on a Monday, three days before a holiday", () => {
  test.use({ moment: "2026-12-28T18:00:00+01:00" });

  test("Compra opens for a closed day chosen in its calendar", async ({ page }) => {
    await openAsOwner(page, "/admin/compra");
    await page.getByRole("button", { name: "Elegir otro día" }).click();
    await page.getByRole("dialog", { name: "Comprar para" }).getByRole("link", { name: /^Viernes 1 de enero/ }).click();
    await expect(page.getByText("No hay compra ese día: las tiendas cierran por Año Nuevo.")).toBeVisible();
  });

  test("Compra opens on the eve of a day of the week on which no shop opens", async ({ page }) => {
    await openAsOwner(page, "/admin/ajustes");
    for (const shop of [1, 2, 3]) await page.getByRole("button", { name: `Tienda ${shop}, martes` }).click();
    await page.getByRole("button", { name: "Guardar días de cierre" }).click();
    await expect(page.getByText("Guardado.")).toBeVisible();
    await page.getByRole("link", { name: "Compra", exact: true }).click();
    await expect(page.getByText("Mañana no hay compra: las tiendas cierran por descanso semanal.")).toBeVisible();
  });
});

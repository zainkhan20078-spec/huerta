import { expect, test } from "./support/fixtures";
import { DEAF_MS, openClosing, picture, pictures, tabletOf } from "./support/closing";
import { enableScaleSimulator, openTill, ticket, weighAndTap } from "./support/till";

/** "Cerrar tienda" itself: in and out without losing the ticket, "Terminar", and the switch. Its steps have specs of their own. */

const PENDING = /Contar el dinero|Ventas de la balanza|Qué queda|Precios nuevos|Contar envasados/;

test("one tap in, one out: the ticket is as it was; Merma is a row that leads to the waste screen", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  await weighAndTap(till, "Naranja", 500);
  const total = await ticket(till).getByText(/^\d+,\d{2}\s€$/).last().innerText();
  await openClosing(till);
  await expect(till.getByRole("heading", { level: 1, name: "Cerrar tienda" })).toBeVisible();
  await expect(till.getByText(`Hay un ticket sin cobrar de ${total}.`)).toBeVisible();
  await till.getByRole("button", { name: "Volver a la venta" }).click();
  await expect(ticket(till).getByRole("listitem")).toHaveCount(1);
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(till).getByText(/^Cobrado /)).toBeVisible();

  await openClosing(till);
  await till.getByRole("button", { name: /^Merma/ }).click();
  await expect(till.getByText("Merma: toca lo que vas a tirar.")).toBeVisible();
  await till.getByRole("button", { name: "Cerrar tienda" }).click();
  await expect(till.getByRole("heading", { level: 1, name: "Cerrar tienda" })).toBeVisible();
});

test("a shop closes without a network, and it is there after a reload", async ({ browser }) => {
  const page = await tabletOf(browser, 2);
  await openClosing(page);
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Terminar", exact: true }).click();
  // With steps switched on it asks first.
  const anyway = page.getByRole("button", { name: "Terminar así" });
  await expect(anyway.or(page.getByRole("heading", { name: "Tienda cerrada" })).first()).toBeVisible();
  if (await anyway.isVisible()) {
    await page.waitForTimeout(DEAF_MS);
    await anyway.click();
  }
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await expect(page.getByText(/^Queda 1 cosa por enviar\. Se envía sola cuando vuelva la conexión\./)).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText("Todo enviado.")).toBeVisible({ timeout: 30_000 });
  await pictures(page, "17-closed-shop2");
  await page.reload();
  await openClosing(page);
  await expect(page.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cambiar algo" })).toBeVisible();
  await page.context().close();
});

test("the header is no taller for it, and nothing unfinished is named", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  // The widest status beside the keys: a sale that waits.
  await till.context().setOffline(true);
  await weighAndTap(till, "Naranja", 500);
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  await expect(till.getByText("Sin conexión: 1 venta por enviar", { exact: true })).toBeVisible();
  const key = till.getByRole("button", { name: "Cerrar tienda", includeHidden: true });
  const height = async () => (await till.locator("[data-till] > header").boundingBox())?.height;
  for (const size of [{ width: 1280, height: 800 }, { width: 1024, height: 600 }]) {
    await till.setViewportSize(size);
    await expect(key).toBeVisible();
    const withKey = await height();
    await key.evaluate((e) => (e.style.display = "none"));
    expect(withKey, `${size.width}`).toBe(await height());
    await key.evaluate((e) => (e.style.display = ""));
    await picture(till, "00-till");
  }
  await till.context().setOffline(false);
  await till.setViewportSize({ width: 390, height: 844 });
  await expect(till.getByRole("radio", { name: "Cerrar tienda" })).toBeVisible();
  expect(await till.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (process.env.EXAMPLE_STEPS === "1") return;
  await expect(till.locator("body")).not.toContainText(PENDING);
  await openClosing(till);
  await expect(till.locator("body")).not.toContainText(PENDING);
});

test("switched off in a shop there is no key there, and an open list goes back to the till", async ({ till, owner }) => {
  test.setTimeout(120_000);
  const flip = async (on: boolean) => {
    await owner.goto("/admin/ajustes");
    const toggle = owner.getByRole("article", { name: "Cerrar tienda" }).getByRole("switch", { name: "Tienda 1" });
    await expect(toggle).toHaveAttribute("aria-checked", String(!on));
    await toggle.click();
    await owner.getByRole("dialog").getByRole("button", { name: on ? "Encender" : "Apagar" }).click();
    await expect(toggle).toHaveAttribute("aria-checked", String(on));
  };
  await openTill(till);
  await openClosing(till);
  await flip(false);
  try {
    await expect(till.getByRole("radio", { name: "Venta" })).toBeVisible({ timeout: 30_000 });
    await expect(till.getByRole("button", { name: "Cerrar tienda" })).toHaveCount(0);
  } finally {
    await flip(true);
  }
  // It was left on "Cerrar tienda", and comes back there by itself.
  await expect(till.getByRole("heading", { level: 1, name: "Cerrar tienda" })).toBeVisible({ timeout: 30_000 });
});

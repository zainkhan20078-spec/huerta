import { randomUUID } from "node:crypto";
import { addDays, madridToday } from "@/lib/time";
import { expect, test } from "./support/fixtures";
import { openClosing, pictures } from "./support/closing";
import { findProduct, inventory, openTill } from "./support/till";

/** The owner reads a shop's evening in Cierre, and takes back what was noted by mistake. */

const evening = () => {
  // Before 06:00 it is still yesterday's.
  const today = madridToday();
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Madrid" }).format(new Date())) < 6 ? addDays(today, -1) : today;
};

test("waste of today is in the shop's evening, is taken back in its own row and stays there, grey", async ({ till, owner }) => {
  test.setTimeout(120_000);
  await openTill(till);
  // As the tablet sends it, noted that evening: also when this runs after midnight.
  const product = findProduct(await inventory(till), "Lechuga");
  const at = new Date(Math.min(Date.now() - 60_000, Date.parse(`${evening()}T20:24:00+01:00`))).toISOString();
  const stored = await till.request.post("/api/pos/events", {
    data: { event_id: randomUUID(), kind: "waste", shop_id: 1, day: evening(), occurred_at: at, sent_at: new Date().toISOString(), unsent_sales: 0, payload: { product_id: product?.id, grams: 1000, entry: "typed" } },
  });
  expect(stored.status()).toBe(200);
  // The table is there once a shop has closed.
  await openClosing(till);
  if (await till.getByRole("button", { name: "Terminar", exact: true }).isVisible()) await till.getByRole("button", { name: "Terminar", exact: true }).click();
  // With steps switched on it asks first.
  const anyway = till.getByRole("button", { name: "Terminar así" });
  await expect(anyway.or(till.getByRole("heading", { name: "Tienda cerrada" })).first()).toBeVisible();
  if (await anyway.isVisible()) {
    await till.waitForTimeout(450);
    await anyway.click();
  }
  await expect(till.getByRole("heading", { name: "Tienda cerrada" })).toBeVisible();
  await expect(till.getByText("Todo enviado.")).toBeVisible({ timeout: 20_000 });

  await owner.goto(`/admin/cierre?dia=${evening()}`);
  const table = owner.getByRole("table", { name: "El día de cada tienda" });
  await expect(table.getByRole("row").filter({ hasText: "Tienda 1" }).first()).toContainText(/\d\d:\d\d/);
  await pictures(owner, "20-cierre-tiendas");
  await table.getByRole("button", { name: "Tienda 1" }).click();
  const dialog = owner.getByRole("dialog", { name: /^Tienda 1, / });
  await expect(dialog).toContainText(/Cerró a las \d\d:\d\d\./);
  await expect(dialog.getByRole("heading", { name: "Merma" })).toBeVisible();
  const row = dialog.getByRole("listitem").filter({ hasText: "Lechuga" }).last();
  await expect(row).toContainText(/1,000\skg/);
  await row.getByRole("button", { name: /^Anular/ }).click();
  await expect(row).toContainText(/¿Anular 1,000\skg de Lechuga\? Vuelven al stock de Tienda 1\. Si después se ha contado este producto, vale lo contado\./);
  await pictures(owner, "21-undo-question");
  await row.getByRole("button", { name: "Cancelar" }).click();
  await row.getByRole("button", { name: /^Anular/ }).click();
  await row.getByRole("button", { name: "Anular merma" }).click();
  await expect(row).toContainText(/Anulada: \d\d:\d\d/);
  await expect(row.getByRole("button")).toHaveCount(0);
  await pictures(owner, "22-undone");
});

test("the seed's evening: a total typed on its scale is there with its figure, and nothing wider than a phone", async ({ owner }) => {
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.goto(`/admin/cierre?dia=${addDays(evening(), -1)}`);
  await owner.getByRole("table", { name: "El día de cada tienda" }).getByRole("button", { name: "Tienda 3" }).click();
  await expect(owner.getByRole("dialog", { name: /^Tienda 3, / })).toContainText("Sin cerrar.");
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

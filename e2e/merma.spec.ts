import { expect, test } from "./support/fixtures";
import { enableScaleSimulator, openTill, productButton, serverStock } from "./support/till";

/** Spec §S4 "Merma": spoiled produce leaves the shop's stock without a sale. */

test("a merma of 250 g of Lechuga takes exactly 250 g off the shop's stock", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const before = await serverStock(till, 1, "Lechuga");

  const mermaMode = till.getByRole("radio", { name: "Merma" });
  await mermaMode.click();
  await expect(mermaMode).toBeChecked();
  await expect(till.getByRole("status").filter({ hasText: "Modo merma: pesa y toca el producto" })).toBeVisible();

  await till.getByRole("button", { name: "0,250 kg", exact: true }).click();
  await productButton(till, "Lechuga").click();
  const dialog = till.getByRole("dialog", { name: "Registrar merma" });
  await dialog.getByRole("button", { name: "Registrar merma" }).click();

  await expect(dialog).toBeHidden();
  await expect(till.getByRole("button", { name: "Merma registrada: 0,250 kg de Lechuga." })).toBeVisible();
  await expect(till.getByRole("radio", { name: "Venta" })).toBeChecked();
  await expect.poll(() => serverStock(till, 1, "Lechuga")).toBe(before - 250);
});

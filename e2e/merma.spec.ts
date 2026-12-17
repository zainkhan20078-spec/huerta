import { expect, test } from "./support/fixtures";
import { enableScaleSimulator, openTill, productButton, serverStock } from "./support/till";

/** Spec §S4 "Merma": spoiled produce leaves the shop's stock without a sale. */

test("a merma of 250 g of Lechuga takes exactly 250 g off the shop's stock", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const before = await serverStock(till, 1, "Lechuga");

  // exact: the merma confirmation toast is a button that also says "Merma".
  const mermaMode = till.getByRole("button", { name: "Merma", exact: true });
  await mermaMode.click();
  await expect(mermaMode).toHaveAttribute("aria-pressed", "true");
  await expect(till.getByRole("status").filter({ hasText: "Modo merma: pesa y toca el producto" })).toBeVisible();

  await till.getByRole("button", { name: "0,250 kg", exact: true }).click();
  await productButton(till, "Lechuga").click();
  const dialog = till.getByRole("dialog", { name: "Registrar merma" });
  await dialog.getByRole("button", { name: "Registrar merma" }).click();

  await expect(dialog).toBeHidden();
  await expect(till.getByRole("button", { name: "Merma registrada: 0,250 kg de Lechuga." })).toBeVisible();
  await expect(mermaMode).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => serverStock(till, 1, "Lechuga")).toBe(before - 250);
});

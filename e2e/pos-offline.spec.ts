import { expect, test } from "./support/fixtures";
import { centsIn, lineTotalCents } from "./support/money";
import { centsPerKg, enableScaleSimulator, openTill, queuedSaleCount, serverStock, ticket, weighAndTap } from "./support/till";

/** Spec §S6: without network the till keeps selling, stores the sale on the device and sends it later. */

test("a sale charged offline waits on the device and reaches the server once the network is back", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const product = "Tomate Daniela";
  const before = await serverStock(till, 1, product);
  const expectedCents = lineTotalCents(500, await centsPerKg(till, product));

  await till.context().setOffline(true);
  await weighAndTap(till, product, 500);
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();

  const confirmation = ticket(till).getByText(/^Cobrado /);
  await expect(confirmation).toBeVisible();
  expect(centsIn(await confirmation.innerText())).toBe(expectedCents);
  await expect(till.getByText("Sin conexión: 1 venta por enviar", { exact: true })).toBeVisible();
  expect(await queuedSaleCount(till)).toBe(1);

  // The "online" event sends the queue at once (src/hooks/useSaleQueue.ts).
  await till.context().setOffline(false);
  await expect(till.getByText("En línea y al día", { exact: true })).toBeVisible();
  expect(await queuedSaleCount(till)).toBe(0);
  await expect.poll(() => serverStock(till, 1, product)).toBe(before - 500);
});

test("under «Cobrado» the till says what became of that sale: sent, waiting or rejected", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const charge = async (product: string) => {
    await weighAndTap(till, product, 500);
    await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  };
  const said = (text: string) => ticket(till).getByText(text, { exact: true });

  // It reached the server, and only then the network drops: nothing is left to send.
  await charge("Naranja");
  await expect.poll(() => queuedSaleCount(till)).toBe(0);
  await till.context().setOffline(true);
  await expect(till.getByText("Sin conexión, nada pendiente", { exact: true })).toBeVisible();
  await expect(said("Venta guardada.")).toBeVisible();

  // Charged without a network it waits, and says so only until it is sent.
  await charge("Tomate Daniela");
  await expect(said("Se enviará cuando vuelva la conexión.")).toBeVisible();
  await till.context().setOffline(false);
  await expect(said("Venta guardada.")).toBeVisible();
  expect(await queuedSaleCount(till)).toBe(0);

  // The server refuses this one for good: it is not "guardada", and somebody has to look.
  await till.route("**/api/pos/sales", (route) => route.fulfill({ status: 422, json: { error: { code: "INVALID_PAYLOAD", message: "Venta no válida" } } }));
  await charge("Naranja");
  await expect(till.getByText("1 venta sin enviar: revisar", { exact: true }).first()).toBeVisible();
  await expect(said("El servidor la ha rechazado. Toca «revisar» arriba.")).toBeVisible();
});

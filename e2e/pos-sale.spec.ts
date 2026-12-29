import type { Locator, Page } from "@playwright/test";
import { RecordSaleRequestSchema, RecordSaleResponseSchema } from "@/lib/contracts";
import { toCents } from "@/lib/money";
import { expect, test } from "./support/fixtures";
import { centsIn, lineTotalCents } from "./support/money";
import { centsPerKg, enableScaleSimulator, nextPost, openTill, productButton, serverStock, ticket, ticketTotal, weighAndTap } from "./support/till";

/** Spec §S4: weigh, tap, charge. At the seed's prices the second line ends in half a cent (500 g × 2,39 €/kg). */
const LINES = [
  { product: "Naranja", grams: 1230 },
  { product: "Tomate Daniela", grams: 500 },
] as const;

/** Weighs both lines into the ticket and returns what they must cost, in cents. */
async function weighTwoLines(till: Page): Promise<number> {
  let cents = 0;
  for (const line of LINES) {
    cents += lineTotalCents(line.grams, await centsPerKg(till, line.product));
    await weighAndTap(till, line.product, line.grams);
  }
  await expect(ticket(till).getByRole("listitem")).toHaveCount(LINES.length);
  return cents;
}

test("a double tap on a weighed product charges it once, and adding it on purpose still works", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  await till.getByRole("slider", { name: "Peso simulado" }).fill("500");
  await productButton(till, "Naranja").dblclick();
  await expect(ticket(till).getByRole("listitem")).toHaveCount(1);
  await expect(till.getByRole("status").filter({ hasText: "No se ha añadido otra vez" })).toBeVisible();

  await till.getByRole("button", { name: "Añadir otra vez" }).click();
  await expect(ticket(till).getByRole("listitem")).toHaveCount(2);
  // The pan emptied and loaded again is a new weighing.
  await weighAndTap(till, "Naranja", 500);
  await expect(ticket(till).getByRole("listitem")).toHaveCount(3);
});

test("after Cobrar or Vaciar, the same bag on the pan is a new sale and not a double tap", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  await till.getByRole("slider", { name: "Peso simulado" }).fill("500");
  const lines = ticket(till).getByRole("listitem");
  await productButton(till, "Naranja").click();
  // A second tap is still taken for one.
  await productButton(till, "Naranja").click();
  const ignored = till.getByText("No se ha añadido otra vez");
  await expect(ignored).toBeVisible();
  await expect(lines).toHaveCount(1);
  const charged = nextPost(till, "/api/pos/sales");
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  expect((await charged).status()).toBe(200);
  await expect(lines).toHaveCount(0);
  // Its line has gone, and so has the offer to repeat it.
  await expect(ignored).toHaveCount(0);

  // The next customer: the same product, and the scale reads the same.
  await productButton(till, "Naranja").click();
  await expect(lines).toHaveCount(1);
  await ticket(till).getByRole("button", { name: "Vaciar" }).click();
  await till.getByRole("button", { name: "Vaciar ticket" }).click();
  await expect(lines).toHaveCount(0);
  await productButton(till, "Naranja").click();
  await expect(lines).toHaveCount(1);
  await expect(ignored).toHaveCount(0);
});

test("a weight that would come to 0,00 € makes no line, and there is nothing to charge", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  expect(lineTotalCents(5, await centsPerKg(till, "Patata")), "5 g of Patata come to nothing").toBe(0);
  await till.getByRole("slider", { name: "Peso simulado" }).fill("5");
  await productButton(till, "Patata").click();
  await expect(till.getByRole("status").filter({ hasText: "Muy poco peso: saldría a 0,00 €" })).toBeVisible();
  await expect(ticket(till).getByRole("listitem")).toHaveCount(0);
  await expect(ticket(till).getByRole("button", { name: "Cobrar" })).toBeDisabled();
});

test("a window 390 px high shows a full row of products with Cobrar", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  await till.setViewportSize({ width: 844, height: 390 });

  await expect(till.getByRole("button", { name: "500 g", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(till.getByRole("button", { name: "Cobrar" })).toBeInViewport({ ratio: 1 });
  const tile = await till.locator("main .grid > button").first().boundingBox();
  const bar = await ticket(till).boundingBox();
  expect(tile!.y + tile!.height, "the first row ends above the ticket bar").toBeLessThanOrEqual(bar!.y);
});

test("a two-line ticket paid by card is recorded with the till's total and takes the exact grams off the stock", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const stockBefore = await Promise.all(LINES.map((l) => serverStock(till, 1, l.product)));

  const expectedCents = await weighTwoLines(till);
  expect(centsIn(await ticketTotal(till).innerText())).toBe(expectedCents);

  await ticket(till).getByRole("radio", { name: "Tarjeta" }).click();
  const saleResponse = nextPost(till, "/api/pos/sales");
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  const response = await saleResponse;

  const sent = RecordSaleRequestSchema.parse(response.request().postDataJSON());
  expect(sent.payment_method).toBe("card");
  expect(sent.items.map((i) => ("grams_sold" in i ? i.grams_sold : null))).toEqual(LINES.map((l) => l.grams));
  expect(response.status()).toBe(200);
  expect(toCents(RecordSaleResponseSchema.parse(await response.json()).total_amount)).toBe(expectedCents);

  const confirmation = ticket(till).getByText(/^Cobrado /);
  await expect(confirmation).toBeVisible();
  expect(centsIn(await confirmation.innerText())).toBe(expectedCents);
  await expect(till.getByText("En línea y al día", { exact: true })).toBeVisible();
  await expect(ticket(till).getByRole("radio", { name: "Efectivo" })).toBeChecked();

  for (const [i, line] of LINES.entries()) {
    await expect.poll(() => serverStock(till, 1, line.product), { message: `${line.product} stock` }).toBe(stockBefore[i] - line.grams);
  }
});

/** Every corner of the element lies inside the window. */
async function expectInsideViewport(page: Page, element: Locator, what: string): Promise<void> {
  const box = await element.boundingBox();
  const viewport = page.viewportSize();
  if (box === null || viewport === null) throw new Error(`${what} is not rendered`);
  expect(box.x, `${what}: left edge`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${what}: top edge`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${what}: right edge`).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height, `${what}: bottom edge`).toBeLessThanOrEqual(viewport.height);
}

test("on a 1024x768 tablet the ticket keeps the total, the payment options and Cobrar on screen", async ({ till }) => {
  await till.setViewportSize({ width: 1024, height: 768 });
  await openTill(till);
  await enableScaleSimulator(till);
  await weighTwoLines(till);

  await expectInsideViewport(till, ticket(till), "Ticket");
  await expectInsideViewport(till, ticketTotal(till), "Total");
  for (const method of ["Efectivo", "Tarjeta", "Bizum"]) {
    await expectInsideViewport(till, ticket(till).getByRole("radio", { name: method }), method);
  }
  await expectInsideViewport(till, ticket(till).getByRole("button", { name: "Cobrar" }), "Cobrar");
  await expectInsideViewport(till, ticket(till).getByRole("button", { name: "Vaciar" }), "Vaciar");
});

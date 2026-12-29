import { expect, test } from "./support/fixtures";
import { DEAF_MS, expectOneLook, openClosing, pictures, pressGreen, SIZES, tabletOf, typeAmount } from "./support/closing";
import type { Page } from "@playwright/test";

/** Another tablet of the shop sold today and does not answer: one question, on the tablet and in the shop's evening (decision 81). */

const key = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name, exact: typeof name === "string" }).first().click();
  await page.waitForTimeout(DEAF_MS);
};
const euros = (text: string) => Number(/([\d.]+,\d\d)\s€/.exec(text)![1].replace(/\./g, "").replace(",", "."));
const look = async (page: Page, name: string) => {
  await pictures(page, name);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expectOneLook(page, null, `${name} ${size.width}`);
  }
  await page.setViewportSize(SIZES[0]);
};

test("the drawer asks about the tablet that does not answer, and one answer brings the result", async ({ browser, owner }) => {
  test.setTimeout(150_000);
  const page = await tabletOf(browser, 2);
  // A tablet that sold twenty minutes ago, said that it had sent everything, and was switched off.
  const stored = await page.evaluate(async () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const poll = (await (await fetch("/api/pos/inventory?v=2&shop=2")).json()) as { products: { id: string }[] };
    const sale = { sale_id: crypto.randomUUID(), shop_id: 2, payment_method: "cash", items: [{ product_id: poll.products[0].id, grams_sold: 1000, price_per_kg: 2 }], sold_at: ago(20), sent_at: ago(0), device_id: "pos-gone" };
    const sold = await fetch("/api/pos/sales", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sale) });
    const seen = await fetch(`/api/pos/inventory?v=2&shop=2&device=pos-gone&as_of=${encodeURIComponent(ago(10))}&waiting=`);
    return [sold.status, seen.status];
  });
  expect(stored).toEqual([200, 200]);
  await page.reload();
  await openClosing(page);
  await key(page, /^Contar el dinero/);
  await expect(page.getByText("Cobrado", { exact: true })).toBeVisible();
  if (await page.getByText("¿Con cuánto dinero se abrió?", { exact: false }).isVisible()) {
    await typeAmount(page, "100");
    await key(page, "Siguiente");
  }
  const takings = euros(await page.getByText("Cobrado", { exact: true }).locator("xpath=ancestor::div[2]").innerText());
  const bizum = euros(await page.getByRole("button", { name: /^Bizum/ }).innerText());
  await key(page, /^Tarjeta/);
  await key(page, "Nada");
  if (await page.getByRole("button", { name: /^50 €/ }).isVisible()) await key(page, "Escribir el total");
  await typeAmount(page, (100 + takings - bizum).toFixed(2).replace(".", ","));
  await pressGreen(page, "Ver resultado");
  const question = page.getByRole("group", { name: "La otra tablet" });
  await expect(question).toContainText(/^La otra tablet no contesta desde las \d\d:\d\d\. ¿Se ha usado después\?/);
  await look(page, "S-01-question");
  await key(page, "Sí, se ha usado");
  await expect(question).toContainText("Enciéndela para saber si cuadra.");
  await look(page, "S-02-switch-it-on");
  await key(page, "No se ha usado");
  await expect(page.getByRole("status").filter({ hasText: "Cuadra" }).first()).toBeVisible();
  await look(page, "S-03-answered");
  await key(page, "Contar otra vez");
  // Counted anew, it is asked anew; and saved without an answer.
  await page.getByRole("button", { name: /^borrar$/i }).click();
  await typeAmount(page, "0");
  await pressGreen(page, "Ver resultado");
  await expect(question).toContainText("¿Se ha usado después?");
  await pressGreen(page, /^Guardar/);

  await owner.goto("/admin/cierre");
  await owner.getByRole("table", { name: "El día de cada tienda" }).getByRole("button", { name: "Tienda 2" }).click();
  const evening = owner.getByRole("dialog", { name: /^Tienda 2, / });
  await expect(evening.getByRole("button", { name: "Esa tablet ya no se usa" })).toBeVisible();
  await evening.getByRole("group", { name: "La otra tablet" }).scrollIntoViewIfNeeded();
  await pictures(owner, "S-04-evening-question");
  await evening.getByRole("button", { name: "Sí, se ha usado" }).click();
  await expect(evening.getByText("Enciéndela para saber si cuadra.")).toBeVisible();
  await pictures(owner, "S-05-evening-switch-it-on");
  await evening.getByRole("button", { name: "Esa tablet ya no se usa" }).click();
  await expect(evening.getByRole("group", { name: "La otra tablet" })).toBeHidden();
  await expect(evening.getByText("Debería haber").first()).toBeVisible();
  await pictures(owner, "S-06-evening-result");
  await page.context().close();
});

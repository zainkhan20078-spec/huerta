import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { enableScaleSimulator, openTill, productButton, serverStock, ticket, weighAndTap } from "./support/till";

/** What is thrown away: weighed, typed or a part of a crate; with ten seconds to take it back; also without a network. */

const EVENTS = "**/api/pos/events";
/** The green key hears nothing for its first 400 ms. */
const DEAF_MS = 450;

const sheetOf = (page: Page, product: string) => page.getByRole("dialog", { name: `Se tira: ${product}` });

async function openSheet(page: Page, product: string) {
  if (!(await page.getByRole("radio", { name: "Merma" }).isChecked())) await page.getByRole("radio", { name: "Merma" }).click();
  await productButton(page, product).click();
  const sheet = sheetOf(page, product);
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(DEAF_MS);
  return sheet;
}

function countEntries(page: Page): string[] {
  const ids: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/pos/events")) ids.push((r.postDataJSON() as { event_id: string }).event_id);
  });
  return ids;
}

test("the weight on the scale is taken, stored, and sent once when the ten seconds are over", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const sent = countEntries(till);
  const before = await serverStock(till, 1, "Lechuga");
  await till.getByRole("button", { name: "0,250 kg", exact: true }).click();
  const sheet = await openSheet(till, "Lechuga");
  await expect(till.getByText("Merma: toca lo que vas a tirar.")).toBeVisible();
  await expect(sheet.getByText("De la balanza")).toBeVisible();
  // It was taken once: lifting the goods changes nothing.
  await till.evaluate(() => document.querySelector<HTMLInputElement>('input[type="range"]')?.dispatchEvent(new Event("input", { bubbles: true })));
  await sheet.getByRole("button", { name: "Apuntar 0,250 kg de Lechuga" }).click();
  await expect(sheet).toBeHidden();
  await expect(till.getByText("Apuntado: 0,250 kg de Lechuga")).toBeVisible();
  await expect(till.getByRole("radio", { name: "Venta" })).toBeChecked();
  expect(sent).toEqual([]);
  await expect.poll(() => sent.length, { timeout: 14_000 }).toBe(1);
  await expect.poll(() => serverStock(till, 1, "Lechuga")).toBe(before - 250);
  await expect(till.getByText("En línea y al día", { exact: true })).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("«Deshacer» within ten seconds: nothing is ever sent", async ({ till }) => {
  await openTill(till);
  const sent = countEntries(till);
  const sheet = await openSheet(till, "Lechuga");
  await sheet.getByRole("button", { name: "media caja" }).click();
  await sheet.getByRole("button", { name: /^Apuntar ½ caja \(\d+,\d{3} kg\) de Lechuga$/ }).click();
  await till.getByRole("button", { name: "Deshacer" }).click();
  await expect(till.getByText("Deshecho: no se ha apuntado.")).toBeVisible();
  await till.waitForTimeout(12_000);
  expect(sent).toEqual([]);
});

test("350 is asked about as 0,350, and more than there can be is asked about once, without saying the record", async ({ till }) => {
  await openTill(till);
  const sheet = await openSheet(till, "Lechuga");
  for (const key of ["3", "5", "0"]) await sheet.getByRole("button", { name: key, exact: true }).click();
  await expect(sheet.getByText("Como mucho 100 kg de una vez. ¿Son 0,350 kg?")).toBeVisible();
  await sheet.getByRole("button", { name: "Usar 0,350 kg" }).click();
  await expect(sheet.getByRole("button", { name: "Apuntar 0,350 kg de Lechuga" })).toBeEnabled();

  const stock = await serverStock(till, 1, "Lechuga");
  for (let i = 0; i < 5; i++) await sheet.getByRole("button", { name: "Borrar" }).click();
  for (const key of ["9", "9"]) await sheet.getByRole("button", { name: key, exact: true }).click();
  await sheet.getByRole("button", { name: "Apuntar 99,000 kg de Lechuga" }).click();
  await expect(sheet.getByText("¿Seguro? Son 99,000 kg de Lechuga.")).toBeVisible();
  await expect(sheet).not.toContainText((stock / 1000).toFixed(3).replace(".", ","));
  await till.waitForTimeout(DEAF_MS);
  await sheet.getByRole("button", { name: "Cambiar" }).click();
  await expect(sheet.getByRole("button", { name: "Apuntar 99,000 kg de Lechuga" })).toBeVisible();
});

test("without a network waste and sales wait together, and arrive once, the sales first", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const [lechuga, naranja] = [await serverStock(till, 1, "Lechuga"), await serverStock(till, 1, "Naranja")];
  await till.context().setOffline(true);
  await weighAndTap(till, "Naranja", 500);
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  await expect(till.getByText("Sin conexión: 1 venta por enviar", { exact: true })).toBeVisible();
  const sheet = await openSheet(till, "Lechuga");
  await sheet.getByRole("button", { name: "Apuntar 0,500 kg de Lechuga" }).click();

  await till.getByRole("button", { name: /^Sin conexión: 2 cosas por enviar/ }).click();
  const list = till.getByRole("dialog", { name: "Por enviar" });
  await expect(list).toContainText("No cierres esta pantalla: lo apuntado está guardado en la tablet.");
  await expect(list.getByText("1 venta cobrada")).toBeVisible();
  await expect(list.getByText("Merma: Lechuga, 0,500 kg")).toBeVisible();
  await list.getByRole("button", { name: "Cerrar", exact: true }).click();

  // The browser asks before the page goes; whoever stays keeps everything.
  const asked = till.waitForEvent("dialog").then(async (d) => (await d.dismiss(), d.type()));
  await till.evaluate(() => void setTimeout(() => window.location.reload(), 0));
  expect(await asked).toBe("beforeunload");

  const order: string[] = [];
  till.on("request", (r) => {
    if (r.method() === "POST") order.push(new URL(r.url()).pathname);
  });
  await till.context().setOffline(false);
  await expect.poll(() => serverStock(till, 1, "Lechuga"), { timeout: 15_000 }).toBe(lechuga - 500);
  expect(await serverStock(till, 1, "Naranja")).toBe(naranja - 500);
  expect(order).toEqual(["/api/pos/sales", "/api/pos/events"]);
});

test("what the server refuses stays, says why, and is put right or taken away", async ({ till }) => {
  await openTill(till);
  await till.route(EVENTS, (route) => route.fulfill({ status: 422, json: { error: { code: "ENTRY_DAY_NOT_ALLOWED", message: "Ese día ya no se puede cambiar desde aquí." } } }));
  const sheet = await openSheet(till, "Lechuga");
  await sheet.getByRole("button", { name: "1", exact: true }).click();
  await sheet.getByRole("button", { name: "Apuntar 1,000 kg de Lechuga" }).click();
  const alarm = till.getByRole("button", { name: /1 cosa sin guardar: revisar/ });
  await alarm.click({ timeout: 15_000 });
  const list = till.getByRole("dialog", { name: "Por enviar" });
  await expect(list.getByText("Ese día ya no se puede cambiar desde aquí.")).toBeVisible();
  await list.getByRole("button", { name: "Corregir" }).click();
  const again = sheetOf(till, "Lechuga");
  await expect(again.getByRole("button", { name: "Apuntar 1,000 kg de Lechuga" })).toBeVisible();
  await again.getByRole("button", { name: "Cerrar diálogo" }).click({ delay: DEAF_MS });
  await alarm.click();
  await list.getByRole("button", { name: "Quitar" }).click();
  await expect(list).toContainText("1,000 kg de Lechuga no se descuentan del stock.");
  await list.getByRole("button", { name: "Sí, quitar" }).click();
  await expect(list).toContainText("Nada por enviar: todo está guardado.");
});

test("a tablet that cannot store it keeps the sheet and says so; selling goes on", async ({ till }) => {
  await openTill(till);
  await enableScaleSimulator(till);
  const sent = countEntries(till);
  await till.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "entries") throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  await till.getByRole("button", { name: "0,250 kg", exact: true }).click();
  const sheet = await openSheet(till, "Lechuga");
  await sheet.getByRole("button", { name: "Apuntar 0,250 kg de Lechuga" }).click();
  await expect(sheet.getByRole("alert")).toHaveText("No se pudo guardar en la tablet. Apúntalo en papel.");
  await sheet.getByRole("button", { name: "Probar otra vez" }).click();
  await expect(sheet.getByRole("alert")).toBeVisible();
  await sheet.getByRole("button", { name: "Cerrar diálogo" }).click({ delay: DEAF_MS });
  await till.getByRole("radio", { name: "Venta" }).click();
  await weighAndTap(till, "Naranja", 500);
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  await expect(ticket(till).getByText(/^Cobrado /)).toBeVisible();
  expect(sent).toEqual([]);
});

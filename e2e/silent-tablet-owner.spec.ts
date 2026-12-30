import { expect, test } from "./support/fixtures";
import { DEAF_MS, openClosing, pictures, pressGreen, silentTablet, tabletOf, typeAmount } from "./support/closing";
import type { Page } from "@playwright/test";

/** Once the owner has answered about the other tablet, the shop cannot take his verdict away, nor bring back one he withheld (decision 93). */

const key = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name, exact: typeof name === "string" }).first().click();
  await page.waitForTimeout(DEAF_MS);
};
const euros = (text: string) => Number(/([\d.]+,\d\d)\s€/.exec(text)![1].replace(/\./g, "").replace(",", "."));

test("his «No» and his «Sí» stay whatever a tablet with the old question says, and the tablet stops asking", async ({ browser, owner }) => {
  test.setTimeout(240_000);
  const page = await tabletOf(browser, 2);
  await silentTablet(browser, 2);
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
  // 50 € are gone.
  await typeAmount(page, (100 + takings - bizum - 50).toFixed(2).replace(".", ","));
  await pressGreen(page, "Ver resultado");
  await pressGreen(page, /^Guardar/);
  await key(page, /^Contar el dinero/);
  const question = page.getByRole("group", { name: "La otra tablet" });
  await expect(question).toContainText("¿Se ha usado después?");
  // This tablet has not polled since: it still asks.
  await page.route("**/api/pos/inventory**", (route) => route.abort());

  const evening = owner.getByRole("dialog", { name: /^Tienda 2, / });
  const open = async () => {
    await owner.goto("/admin/cierre");
    await owner.getByRole("table", { name: "El día de cada tienda" }).getByRole("button", { name: "Tienda 2" }).click();
    await expect(evening).toBeVisible();
  };
  await open();
  await evening.getByRole("button", { name: "No, después no" }).click();
  await expect(evening.getByText(/Faltan 50,00/).first()).toBeVisible();
  await expect(evening.getByText(/^Tu respuesta: no se ha usado después, /)).toBeVisible();

  const stored = page.waitForResponse((r) => r.url().includes("/api/pos/events") && r.ok());
  await key(page, "Sí, se ha usado");
  await stored;
  await open();
  await expect(evening.getByText(/Faltan 50,00/).first()).toBeVisible();
  await expect(evening.getByText(/^La tienda dijo después que sí, \d\d:\d\d\.$/)).toBeVisible();
  await pictures(owner, "S-07-owner-and-shop");

  await evening.getByRole("button", { name: "Cambiar la respuesta" }).click();
  await evening.getByRole("button", { name: "Sí, se ha usado" }).click();
  await expect(evening.getByText("Enciéndela para saber si cuadra.")).toBeVisible();
  await page.context().close();
  const again = await tabletOf(browser, 2);
  await openClosing(again);
  await key(again, /^Contar el dinero/);
  await expect(again.getByText("Enciende la otra tablet para saber si cuadra.")).toBeVisible();
  await expect(again.getByRole("button", { name: /No se ha usado|después no|Sí, se ha usado/ })).toHaveCount(0);
  await pictures(again, "S-08-tablet-asks-no-more");
  // And sent without a screen, with a claim to be him.
  const status = await again.evaluate(async () => {
    const poll = await (await fetch("/api/pos/inventory?v=2&shop=2")).json();
    const day = poll.closing.days.find((d: { cash: { status: string } }) => d.cash.status !== "none");
    const now = new Date().toISOString();
    const payload = { opening_float: 100, card_total: 0, bizum_total: null, bizum_by_tickets: true, float_left: 100, counted: day.cash.counted, counted_at: day.cash.counted_at, corrects: day.cash.count_id, others_used: false, others_at: now };
    const event = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: 2, day: day.day, occurred_at: now, sent_at: now, unsent_sales: 0, device_id: "pos-by-hand", actor: "owner", payload };
    return (await fetch("/api/pos/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event) })).status;
  });
  expect(status).toBe(200);
  await open();
  await expect(evening.getByText("Enciéndela para saber si cuadra.")).toBeVisible();
  await expect(evening.getByText(/^La tienda dijo después que no, /)).toBeVisible();
  await expect(evening.getByText(/Faltan|Cuadra/)).toHaveCount(0);
  // What it was once is still there (decision 98), and the tablet has no word of it.
  await expect(evening.getByText(/^A las \d\d:\d\d faltaban 50,00\s€\.$/)).toBeVisible();
  await expect(evening.getByText(/dijiste que la otra tablet sí se había usado/)).toBeVisible();
  await expect(again.getByText(/faltaban/i)).toHaveCount(0);
  await again.context().close();
});

test("a shortage that somebody makes go away stays in the owner's evening and is in «Por revisar»; the tablet is not told", async ({ browser, owner }) => {
  test.setTimeout(120_000);
  const page = await tabletOf(browser, 1);
  const day = await page.evaluate(async () => {
    const now = () => new Date().toISOString();
    const send = async (path: string, body: object) => {
      const res = await fetch(`/api/pos/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${path} ${res.status} ${await res.text()}`);
      return res.json();
    };
    const poll = async () => (await fetch(`/api/pos/inventory?v=2&shop=1&as_of=${encodeURIComponent(now())}&waiting=`)).json();
    const { products } = await poll();
    await send("sales", { sale_id: crypto.randomUUID(), shop_id: 1, payment_method: "cash", items: [{ product_id: products[0].id, grams_sold: 1000, price_per_kg: 2 }], sold_at: now(), sent_at: now() });
    const day = (await poll()).closing.today;
    const count = async (more: object) => {
      const payload = { opening_float: 100, card_total: 0, bizum_total: null, bizum_by_tickets: true, float_left: 0, counted: 0, counted_at: now(), ...more };
      const event_id = crypto.randomUUID();
      const { result } = await send("events", { event_id, kind: "cash_count", shop_id: 1, day, occurred_at: now(), sent_at: now(), unsent_sales: 0, payload });
      return { event_id, status: result.status, payload };
    };
    const first = await count({});
    if (first.status !== "short") throw new Error(first.status);
    const second = await count({ ...first.payload, corrects: first.event_id, card_total: null });
    if (second.status !== "unknown") throw new Error(second.status);
    if (/history|verdict/.test(JSON.stringify(await poll()))) throw new Error("the tablet is told");
    return day as string;
  });
  await owner.goto(`/admin/cierre?dia=${day}`);
  await expect(owner.locator("#por-revisar").getByText("Tienda 1: antes faltaba dinero")).toBeVisible();
  await pictures(owner, "S-09-por-revisar");
  await owner.getByRole("table", { name: "El día de cada tienda" }).getByRole("button", { name: "Tienda 1" }).click();
  const evening = owner.getByRole("dialog", { name: /^Tienda 1, / });
  await expect(evening.getByText(/^A las \d\d:\d\d se cambió la tarjeta: no se podía comprobar \(falta la tarjeta\)\.$/)).toBeVisible();
  await evening.getByText("Lo que ha ido saliendo").scrollIntoViewIfNeeded();
  await pictures(owner, "S-10-history");
  await page.context().close();
});

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { PosInventoryResponseSchema, type PosInventoryResponse } from "@/lib/pos/schemas";
import { madridToday } from "@/lib/time";
import { expect, test } from "../support/fixtures";
import { enterPin } from "../support/login";
import { openUnloading } from "../support/owner";
import { DEMO_SERVERS, problemsLogged } from "./servers";

/**
 * What the public demo promises to everybody who opens it: what you change is yours alone.
 *
 * Ana and Luis each change everything the app lets a visitor change, both at the same time. From then
 * on, whatever they do and whichever server answers, the shop each of them gets must be the shop
 * nobody has touched plus exactly their own changes, to the gram, and no page may name anything of
 * the other's.
 */

const ROUNDS = 12;

interface Choices {
  name: string;
  /** €/kg of the product they invent. */
  price: string;
  switchedOff: { feature: string; shop: string };
  closed: { shop: string; day: string };
  request: "Aprobar" | "Rechazar";
  scans: boolean;
  /** Of one sale in Tienda 2 and one waste entry in Tienda 1. */
  grams: { sale: number; waste: number };
}

const ANA: Choices = {
  name: "Ana",
  price: "3,33",
  switchedOff: { feature: "Merma", shop: "Tienda 2" },
  closed: { shop: "Tienda 1", day: "lunes" },
  request: "Aprobar",
  scans: true,
  grams: { sale: 1_110, waste: 130 },
};
const LUIS: Choices = {
  name: "Luis",
  price: "4,44",
  switchedOff: { feature: "Traspasos entre tiendas", shop: "Tienda 3" },
  closed: { shop: "Tienda 2", day: "martes" },
  request: "Rechazar",
  scans: false,
  grams: { sale: 2_220, waste: 170 },
};
const other = (choices: Choices) => (choices === ANA ? LUIS : ANA);

const product = (c: Choices) => `Higo de ${c.name}`;
const switchLine = (c: Choices) => `Apagó «${c.switchedOff.feature}» en ${c.switchedOff.shop}`;
/** Every screen that shows something a visitor changed, and the words only that visitor may read there. */
const SCREENS: ReadonlyArray<{ path: string; own?: (c: Choices) => string }> = [
  { path: "/pos/1", own: product },
  { path: "/admin" },
  { path: `/admin/cierre?dia=${madridToday()}`, own: product },
  { path: "/admin/compra" }, // no advice yet for a product without sales
  { path: "/admin/unloading" },
  { path: "/admin/ajustes", own: switchLine },
];

async function comeIn(page: Page): Promise<void> {
  await page.goto("/login?next=/admin/ajustes");
  await enterPin(page, "1234");
  await expect(page.getByRole("heading", { name: "Funciones", exact: true })).toBeVisible();
}

const switchOf = (page: Page, c: Choices) => page.getByRole("article", { name: c.switchedOff.feature, exact: true }).getByRole("switch", { name: c.switchedOff.shop });
const closedDay = (page: Page, c: Choices) => page.getByRole("button", { name: `${c.closed.shop}, ${c.closed.day}` });

/** Every kind of change the app offers, through its own screens. */
async function changeEverything(page: Page, c: Choices): Promise<void> {
  await switchOf(page, c).click();
  const ask = page.getByRole("dialog", { name: `¿Apagar «${c.switchedOff.feature}» en ${c.switchedOff.shop}?` });
  await ask.getByRole("button", { name: "Apagar" }).click();
  await expect(ask).toBeHidden();
  await closedDay(page, c).click();
  await page.getByRole("button", { name: "Guardar días de cierre" }).click();
  await expect(page.getByText("Guardado.")).toBeVisible();

  await page.goto("/admin");
  const waiting = page.getByRole("button", { name: c.request });
  await expect(waiting).toHaveCount(2);
  await waiting.first().click();
  await expect(waiting).toHaveCount(1);

  await openUnloading(page);
  await page.getByRole("button", { name: "Añadir a mano" }).click();
  const form = page.getByRole("dialog", { name: "Añadir producto a mano" });
  await form.getByLabel("Producto", { exact: true }).fill(product(c));
  await form.getByLabel("Coste proveedor", { exact: true }).fill("2,00");
  await form.getByLabel("Peso total", { exact: true }).fill("10");
  await form.getByRole("group", { name: "Cajas para Tienda 1" }).getByRole("button", { name: "Sumar 1" }).click();
  await form.getByLabel("Precio de venta (€/kg)", { exact: true }).fill(c.price);
  await form.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(form).toBeHidden();
  // The delivery that waits for everybody is published with it.
  await page.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
  const publish = page.getByRole("dialog", { name: /^Publicar (en las 3 tiendas|precios)$/ });
  await publish.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(publish).toBeHidden();

  if (!c.scans) return;
  const photo = { name: "factura.webp", mimeType: "image/webp", buffer: readFileSync("public/demo/products/naranja.webp") };
  expect((await page.request.post("/api/ai/parse-invoices", { multipart: { files: photo } })).status()).toBe(200);
}

/** The whole shop as a till gets it. */
async function shopOf(page: Page, server: string): Promise<PosInventoryResponse> {
  const response = await page.request.get(`${server}/api/pos/inventory`);
  expect(response.status()).toBe(200);
  return PosInventoryResponseSchema.parse(await response.json());
}

const texts = (rows: readonly unknown[] = []) => rows.map((row) => JSON.stringify(row));
const notIn = (rows: readonly unknown[] | undefined, others: readonly unknown[] | undefined) => {
  const known = new Set(texts(others));
  return texts(rows).filter((row) => !known.has(row));
};

/** Everything in which `mine` is not the shop nobody has touched. */
function differences(mine: PosInventoryResponse, untouched: PosInventoryResponse) {
  const stock: Record<string, number> = {};
  const add = (rows: PosInventoryResponse["inventory"], sign: 1 | -1) => {
    for (const row of rows) stock[`${row.shop_id}:${row.product_id}`] = (stock[`${row.shop_id}:${row.product_id}`] ?? 0) + sign * row.remaining_grams;
  };
  add(mine.inventory, 1);
  add(untouched.inventory, -1);
  return {
    stock: Object.fromEntries(Object.entries(stock).filter(([, grams]) => grams !== 0)),
    products: notIn(mine.products, untouched.products),
    transfers: notIn(mine.transfers, untouched.transfers),
    features: notIn(mine.features, untouched.features),
  };
}

/** A visitor's changes as a server shows them, against what it shows a stranger at the same moment. */
async function changesSeenBy(page: Page, stranger: Page, server: string) {
  for (;;) {
    const before = await shopOf(stranger, server);
    const mine = await shopOf(page, server);
    const after = await shopOf(stranger, server);
    // The invented customers buy all day: when some came in between, ask again.
    if (JSON.stringify([before.inventory, before.products]) === JSON.stringify([after.inventory, after.products])) return differences(mine, after);
  }
}

for (const [where, servers] of [
  ["one server", DEMO_SERVERS.slice(0, 1)],
  ["several servers", DEMO_SERVERS],
] as const) {
  test(`two visitors who change everything at the same time never see each other's changes, on ${where}`, async ({ browser }) => {
    test.setTimeout(300_000);
    const urls = servers.map((server) => server.url);
    const pageAt = async (n: number) => (await browser.newContext({ baseURL: urls[n % urls.length] })).newPage();
    const [stranger, ...pages] = await Promise.all([pageAt(0), pageAt(0), pageAt(1)]);
    const visitors = [ANA, LUIS].map((choices, i) => ({ choices, page: pages[i] }));

    await comeIn(stranger);
    await Promise.all(visitors.map(async ({ page, choices }) => {
      await comeIn(page);
      await changeEverything(page, choices);
    }));

    // Each of them has made exactly their own changes.
    const expected = await Promise.all(visitors.map(({ page }) => changesSeenBy(page, stranger, urls[0])));
    for (const [i, { choices }] of visitors.entries()) {
      expect(expected[i].products.join()).toContain(product(choices));
      expect(expected[i].products.join()).not.toContain(product(other(choices)));
      expect(expected[i].transfers).toEqual([expect.stringContaining(choices.request === "Aprobar" ? `"status":"approved"` : `"status":"rejected"`)]);
      expect(expected[i].features).toHaveLength(1);
    }
    expect(expected[0].features).not.toEqual(expected[1].features);

    // Both go on selling and throwing away the same product, which neither has touched until now.
    const touched = new Set(expected.flatMap((changes) => Object.keys(changes.stock)).map((key) => key.split(":")[1]));
    const item = (await shopOf(stranger, urls[0])).products.find((p) => !touched.has(p.id) && p.current_retail_price_per_kg > 0)!;
    const post = async (page: Page, url: string, data: Record<string, unknown>) => expect((await page.request.post(url, { data })).ok()).toBe(true);
    const less = (i: number, shop: number, grams: number) => {
      expected[i].stock[`${shop}:${item.id}`] = (expected[i].stock[`${shop}:${item.id}`] ?? 0) - grams;
    };
    for (let round = 0; round < ROUNDS; round++) {
      await Promise.all(visitors.map(async ({ page, choices }, i) => {
        const at = (n: number) => urls[(round + i + n) % urls.length];
        await post(page, `${at(0)}/api/pos/sales`, {
          sale_id: randomUUID(),
          shop_id: 2,
          payment_method: "cash",
          items: [{ product_id: item.id, grams_sold: choices.grams.sale, price_per_kg: item.current_retail_price_per_kg }],
          sold_at: new Date().toISOString(),
        });
        less(i, 2, choices.grams.sale);
        if (round % 3 === 0) {
          await post(page, `${at(1)}/api/pos/spoilage`, { event_id: randomUUID(), shop_id: 1, product_id: item.id, grams: choices.grams.waste });
          less(i, 1, choices.grams.waste);
        }
        const screen = SCREENS[(round + i) % SCREENS.length];
        const [seen, answer] = await Promise.all([changesSeenBy(page, stranger, at(1)), page.request.get(`${at(2)}${screen.path}`)]);
        expect(seen, `${choices.name}, round ${round}`).toEqual(expected[i]);
        expect(answer.status()).toBe(200);
        const html = await answer.text();
        if (screen.own) expect(html, `${choices.name} on ${screen.path}`).toContain(screen.own(choices));
        for (const mark of [product, switchLine]) expect(html, `${choices.name} on ${screen.path}`).not.toContain(mark(other(choices)));
      }));
    }

    // And on screen, answered by the server that made none of the changes.
    const elsewhere = urls[urls.length - 1];
    for (const { page, choices } of visitors) {
      await page.goto(`${elsewhere}/admin/ajustes`);
      await expect(switchOf(page, choices)).toHaveAttribute("aria-checked", "false");
      await expect(switchOf(page, other(choices))).toHaveAttribute("aria-checked", "true");
      await expect(closedDay(page, choices)).toHaveAttribute("aria-pressed", "true");
      await expect(closedDay(page, other(choices))).toHaveAttribute("aria-pressed", "false");
      await openUnloading(page);
      // Lines waiting for a price, not the crates left over from what each has published.
      const drafts = await page.locator('article[aria-labelledby$="-name"]').count();
      expect(drafts > 0, `${choices.name}'s scanned lines`).toBe(choices.scans);
    }

    // Whoever changed nothing has nothing in the browser, and the two requests still wait.
    expect((await stranger.context().cookies()).filter((cookie) => cookie.name.startsWith("demo_changes"))).toEqual([]);
    await stranger.goto("/admin");
    await expect(stranger.getByRole("button", { name: "Aprobar" })).toHaveCount(2);
    await Promise.all([stranger, ...pages].map((page) => page.context().close()));
    for (const { log } of servers) expect(problemsLogged(log)).toEqual([]);
  });
}

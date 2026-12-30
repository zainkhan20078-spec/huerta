import type { PGlite } from "@electric-sql/pglite";
import { createElement, type FunctionComponent, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { StockTable } from "@/components/pos/StockTable";
import { TransferRequestModal } from "@/components/pos/TransferRequestModal";
import { transferRequestSummary, transferRequestText, type TransferRequestView } from "@/lib/bot/messages";
import type { Product, ShopId } from "@/lib/contracts";
import { FeaturesProvider } from "@/lib/features/client";
import { catalogFromSnapshot, shownStockOf, type CatalogState } from "@/lib/pos/catalog";
import { InventorySnapshotSchema } from "@/lib/pos/schemas";
import { normalizeShops } from "@/lib/shops";
import { ProductStockSchema, shownProductStock } from "@/lib/stock";
import { addDays, madridToday } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, setNow, setOpeningDays, setTills, submitEntry, value } from "../sql/helpers";

/**
 * R2: Shop 3 sells on its own scale, so what a delivery put there is not its stock. A tile, "Otras tiendas",
 * the transfer dialog and the owner's message read the last count with its day, or that nothing is known.
 */

const today = madridToday();
const CRATE = 15_000;
const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const TILLS = [{ key: "till", shop_id: null, enabled: true, baseline: false }];
const SCALE_SHOP = [...TILLS, { key: "till", shop_id: 3, enabled: false, baseline: false }];

let db: PGlite;
let catalog: CatalogState;
/** Naranja: never counted. Pera: ½ crate yesterday. Limón: "Nada" yesterday. Kiwi: "Nada", then a delivery. */
const ids = { naranja: "", pera: "", limon: "", kiwi: "" };

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  const at = (day: string, time: string) => madridInstant(db, day, time);
  const arrive = async (shop: number, product: string, grams: number, when: string) =>
    db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at) values ($1, $2, $3, 'unloading', gen_random_uuid(), $4)", [shop, product, grams, when]);
  await db.exec("delete from public.calendar_events");
  await setNow(db, await at(addDays(today, -10), "08:00"));
  await setTills(db, [1, 2]);
  // Opening days only in Shop 3: a shop on the tablet with none set doubts nothing.
  await setOpeningDays(db, 3, EVERY_DAY, addDays(today, -30));
  for (const [key, name] of [["naranja", "Naranja"], ["pera", "Pera"], ["limon", "Limón"], ["kiwi", "Kiwi"]] as const) {
    ids[key] = await createProduct(db, { name, crateWeightGrams: CRATE });
    await arrive(3, ids[key], 18 * CRATE, await at(addDays(today, -10), "08:00"));
    await arrive(1, ids[key], 2 * CRATE, await at(addDays(today, -10), "08:00"));
  }
  const yesterday = addDays(today, -1);
  await setNow(db, await at(yesterday, "20:45"));
  const made = await at(yesterday, "20:45");
  const counted = [
    { product_id: ids.pera, quarters: 2, grams: CRATE / 2 },
    { product_id: ids.limon, quarters: 0, grams: 0 },
    { product_id: ids.kiwi, quarters: 0, grams: 0 },
  ].map((item) => ({ id: crypto.randomUUID(), counted_at: made, ...item }));
  await submitEntry(db, "counts", 3, yesterday, { context: "closing", items: counted }, { at: made });
  await setNow(db, await at(today, "09:00"));
  await arrive(3, ids.kiwi, CRATE, await at(today, "08:30"));
  await setNow(db, await at(today, "10:00"));

  const { rows, max_ledger_id } = InventorySnapshotSchema.parse(await value(db, "public.till_snapshot()"));
  catalog = catalogFromSnapshot({ products: [], transfers: [], max_ledger_id, inventory: rows.flatMap((r) => ("remaining_grams" in r ? [r] : [])) });
});
afterAll(() => db.close());

const product = (id: string, name: string): Product => ({
  id,
  name,
  category_bracket: "Fruta",
  default_crate_weight_grams: CRATE,
  current_retail_price_per_kg: 2,
  is_promo: false,
  image_url: null,
  is_active: true,
  updated_at: new Date().toISOString(),
});
const all = () => [product(ids.naranja, "Naranja"), product(ids.pera, "Pera"), product(ids.limon, "Limón"), product(ids.kiwi, "Kiwi")];

const html = (node: ReactNode, overrides = SCALE_SHOP) => renderToStaticMarkup(createElement(FeaturesProvider as FunctionComponent<{ overrides: typeof overrides; shopId: ShopId; children?: ReactNode }>, { overrides, shopId: 1 }, node)).replace(/\u00a0/g, " ");
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
/** What a screen must never say of stock nobody knows. */
const AS_IF_KNOWN = /270|18,0|18 cajas|Bajo|Agotado|Sin stock|Pides más/;

const grid = (shopId: ShopId, products: Product[], tillOn: boolean) =>
  html(createElement(ProductGrid, { products, inventory: catalog.inventory, units: catalog.units, notCurrent: catalog.notCurrent, today, shopId, flashProductId: null, onSelect: () => undefined }), tillOn ? TILLS : SCALE_SHOP);
const table = (products: Product[]) =>
  html(createElement(StockTable, { products, inventory: catalog.inventory, units: catalog.units, notCurrent: catalog.notCurrent, today, shopId: 1, shops: SHOPS, onRequestTransfer: () => undefined, empty: "" }));
const dialog = (id: string, name: string) =>
  text(
    html(
      createElement(TransferRequestModal, {
        target: { product: product(id, name), fromShopId: 3 },
        toShopId: 1,
        shops: SHOPS,
        available: shownStockOf(catalog, 3, id),
        today,
        onClose: () => undefined,
        onDone: () => undefined,
      }),
    ),
  );
/** Tienda 3's cell of the one row: the last one. */
const cell3 = (markup: string) => markup.slice(markup.lastIndexOf("<td"), markup.indexOf("</tr>", markup.lastIndexOf("<td")));

describe("18 crates delivered ten days ago to a shop on its scale, never counted", () => {
  it("its own tiles carry no stock at all where the till is off", () => {
    const markup = grid(3, all(), false);
    expect(text(markup)).not.toMatch(/sin datos|contado|ayer|caja|Sin stock|Queda|270/);
    expect(markup).not.toContain("grayscale");
  });

  it("Otras tiendas: s/d, still asks for crates, and says what s/d means", () => {
    const markup = table([product(ids.naranja, "Naranja")]);
    expect(text(cell3(markup))).toBe("s/d");
    expect(cell3(markup)).toContain('aria-label="s/d: pedir traspaso de Naranja desde Tienda 3, sin datos de stock"');
    expect(text(markup)).toContain("s/d: sin datos. Donde vende la balanza solo se sabe lo contado.");
    expect(text(cell3(markup))).not.toMatch(AS_IF_KNOWN);
  });

  it("the transfer dialog asks for crates without a figure or a warning about one", () => {
    const seen = dialog(ids.naranja, "Naranja");
    expect(seen).toContain("Disponible en Tienda 3: sin datos");
    expect(seen).toContain("Puede haber cambiado. El encargado decidirá.");
    expect(seen).toContain("Pedir traspaso");
    expect(seen).not.toMatch(AS_IF_KNOWN);
  });
});

describe("counted yesterday", () => {
  it("Otras tiendas and the dialog read the count with its day", () => {
    const markup = table([product(ids.pera, "Pera")]);
    expect(text(cell3(markup))).toBe("½ caja contado ayer".replace(" caja", ""));
    expect(cell3(markup)).toContain('aria-label="½ contado ayer: pedir traspaso de Pera desde Tienda 3"');
    expect(text(markup)).not.toContain("s/d");
    expect(dialog(ids.pera, "Pera")).toContain("Disponible en Tienda 3: ½ caja, contado ayer");
    expect(dialog(ids.pera, "Pera")).not.toMatch(/Pides más/);
  });

  it("'Nada' with nothing since: nothing to ask for", () => {
    const markup = table([product(ids.limon, "Limón")]);
    expect(text(cell3(markup))).toBe("–");
    expect(cell3(markup)).not.toContain("<button");
  });

  it("'Nada' and a delivery: s/d, more has arrived", () => {
    const cell = cell3(table([product(ids.kiwi, "Kiwi")]));
    expect(text(cell)).toBe("s/d ha llegado más");
    expect(cell).toContain("<button");
  });

  it("a shop on the tablet whose stock is not known says the count, or sin datos, on its tiles", () => {
    const seen = grid(3, all(), true);
    expect(seen).toContain('aria-label="Naranja, 2,00 €/kg, sin datos"');
    expect(seen).toContain('aria-label="Pera, 2,00 €/kg, ayer: ½ caja"');
    expect(seen).toContain('aria-label="Limón, 2,00 €/kg, Sin stock"');
    expect(seen).toContain('aria-label="Kiwi, 2,00 €/kg, sin datos"');
  });
});

describe("a shop on the tablet reads as before", () => {
  it("crates and kilos, and its tiles say the stock only when short", () => {
    const naranja = [product(ids.naranja, "Naranja")];
    expect(text(table(naranja))).toContain("Naranja 2,0 30,000 kg");
    expect(grid(1, naranja, true)).toContain('aria-label="Naranja, 2,00 €/kg, 2 cajas"');
  });
});

describe("the owner's message about a request", () => {
  const view = async (id: string): Promise<TransferRequestView> => ({
    transferId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    toShopName: "Tienda 1",
    fromShopName: "Tienda 3",
    productName: "Naranja",
    crates: 30,
    grams: 30 * CRATE,
    sourceStock: shownProductStock(ProductStockSchema.parse(await value(db, "public.product_stock(3::smallint, $1)", [id]))),
    crateGrams: CRATE,
    requestedBy: null,
  });

  it.each([
    ["naranja", "Stock en Tienda 3: sin datos", "Tienda 3 stock: no data"],
    ["pera", "Stock en Tienda 3: ½ caja, contado ayer", "Tienda 3 stock: ½ crate, counted yesterday"],
    ["limon", "Stock en Tienda 3: nada, contado ayer", "Tienda 3 stock: nothing, counted yesterday"],
    ["kiwi", "Stock en Tienda 3: nada, contado ayer, y ha llegado más", "Tienda 3 stock: nothing, counted yesterday, and more has arrived"],
  ] as const)("%s", async (key, es, en) => {
    const v = await view(ids[key]);
    for (const [locale, line] of [["es", es], ["en", en]] as const) {
      const whole = transferRequestText(locale, "whatsapp", v) + transferRequestSummary(locale, v);
      expect(whole).toContain(line);
      expect(whole).not.toMatch(/Atención|Warning|270|registrados|on record/);
    }
  });
});

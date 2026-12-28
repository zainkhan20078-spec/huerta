import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { classifyEventAnswer, eventFeature, TillEventAnswerSchema, TillEventRequestSchema, TillEventSchema } from "@/lib/closing/events";
import { wasteQuestion } from "@/lib/closing/questions";
import { NewSaleSchema, PublishDraftsInputSchema, RecordSaleResponseSchema } from "@/lib/contracts";
import { applyMarkup, sumEur, trueCost } from "@/lib/money";
import { catalogFromSnapshot, shownStockOf, stockRowOf } from "@/lib/pos/catalog";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { InventorySnapshotSchema } from "@/lib/pos/schemas";
import { PriceBookSchema } from "@/lib/price-book";
import { ProductDaysSchema, shopDayNote, ShopDaysSchema, totalShopDays } from "@/lib/shop-day";
import { stockLabel } from "@/lib/stock";
import { addDays, madridToday } from "@/lib/time";
import { createTestDb, EVERY_DAY, rows, setOpeningDays, setTills, unload, value } from "./helpers";

/**
 * One use of each shared contract, the way a feature uses it. Look here first when you start one;
 * the rules behind each are tested beside it (this folder, tests/lib). The database is real; only
 * what "Terminar" does is a stand-in.
 *
 * A delivery of tomatoes (2 crates of 10 kg at 1,00 €) and cola (3 cases of 12 for 36,00 €): one
 * crate and two cases to Shop 1. Shop 1 sells at the till, Shop 3 on its scale.
 */
let db: PGlite;
let tomato: string;
let cola: string;
const today = madridToday();
const CRATE = 10_000;

beforeAll(async () => {
  db = await createTestDb();
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, addDays(today, -30));
  const line = { crates_bought: 2, total_weight_grams: 20_000, cost_per_kg: 1, final_retail_price_per_kg: 1.41 };
  const { lines } = await value<{ lines: { invoice_line_id: string; product_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [
    JSON.stringify({
      supplier_name: "Frutas Demo",
      invoice_number: "1",
      lines: [
        // iva_percent null = "the paper gives none": tomatoes are at 4 %, the cola waits for an answer.
        { normalized_product_name: "Tomate", category_bracket: "Hortaliza", iva_percent: null, ...line },
        { normalized_product_name: "Cola 2 L", category_bracket: "Envasados", iva_percent: null, crates_bought: 3, units_per_case: 12, line_amount: 36 },
      ],
    }),
  ]);
  [tomato, cola] = lines.map((l) => l.product_id);
  for (const [i, crates] of [1, 2].entries()) await unload(db, lines[i].invoice_line_id, 1, crates);
  const { items } = PublishDraftsInputSchema.parse({ items: [{ invoice_line_id: lines[0].invoice_line_id, markup_percent: 35, final_retail_price_per_kg: applyMarkup(1, 35, 4), is_promo: false }] });
  const unit = { invoice_line_id: lines[1].invoice_line_id, markup_percent: 35, final_unit_price: applyMarkup(1, 35, 21), is_promo: false, iva_percent: 21 };
  await db.query("select public.publish_invoice_lines($1::jsonb)", [JSON.stringify([...items, unit])]);
});
afterAll(() => db.close());

/** What a till has after a poll (loadPosInventory): only goods by weight, until every tablet can read units. */
async function poll() {
  const { rows: stock, max_ledger_id } = InventorySnapshotSchema.parse(await value(db, "public.till_snapshot()"));
  return catalogFromSnapshot({ products: [], transfers: [], max_ledger_id, inventory: stock.flatMap((row) => ("remaining_grams" in row ? [row] : [])) });
}

it("a sale: kilos and units in one ticket, the offer with it, the same total on both sides", async () => {
  await db.query("select public.set_product_price($1, $2::jsonb)", [cola, JSON.stringify({ offer: { units: 2, price: 3 } })]);
  const sale = NewSaleSchema.parse({
    sale_id: randomUUID(),
    shop_id: 1,
    payment_method: "cash",
    sold_at: new Date().toISOString(),
    items: [
      { product_id: tomato, grams_sold: 1500, price_per_kg: 1.41 },
      { product_id: cola, units_sold: 3, unit_price: 1.7, offer_units: 2, offer_price: 3 },
    ],
  });
  const answer = RecordSaleResponseSchema.parse(
    await value(db, "public.record_sale(p_shop_id => $1::smallint, p_payment_method => 'cash', p_sale_id => $2, p_items => $3::jsonb)", [sale.shop_id, sale.sale_id, JSON.stringify(sale.items)]),
  );
  expect(answer.total_amount).toBe(sumEur(sale.items.map(saleItemTotal)));
  expect(answer.total_amount).toBe(6.82); // 2,12 + 3,00 + 1,70
});

it("stock on a screen: shownStockOf, never the recorded grams", async () => {
  const till = await poll();
  expect(stockLabel(shownStockOf(till, 1, tomato), CRATE)).toBe("8,500 kg · 0,9 cajas");
  // Shop 3 sells on a scale and nobody has counted: what a delivery put there is not its stock.
  await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, created_at) values (3, $1, 20000, 'unloading', now() - interval '2 days')", [tomato]);
  expect(stockLabel(shownStockOf(await poll(), 3, tomato), CRATE)).toBe("sin datos");
});

it("«¿Seguro?»: asked on the tablet with the poll's row, and answered in the payload", async () => {
  const row = stockRowOf(await poll(), 1, tomato);
  expect(wasteQuestion(13_500, "scale", { row, caseSize: CRATE })).toBeNull();
  expect(wasteQuestion(13_501, "scale", { row, caseSize: CRATE })).toEqual({ question: "over_stock", data: {} });
});

it("a tablet's entry: stored, sent with the moment, answered once; one SQL function for its kind", async () => {
  // private.apply_<kind>(event) returns the kind's result. It may raise, or ask with private.ask(): then nothing is stored.
  await db.exec(`
    create or replace function private.apply_day_finish(p_event public.till_events) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
    begin
      return jsonb_build_object('finished_at', p_event.occurred_at);
    end; $$;`);
  const stored = TillEventSchema.parse({ event_id: randomUUID(), kind: "day_finish", shop_id: 3, day: today, occurred_at: new Date().toISOString(), payload: { waste_done: true } });
  expect(eventFeature(stored)).toBeNull(); // else: await requireFeatureAt(feature, shop_id, occurredAt)
  const request = TillEventRequestSchema.parse({ ...stored, sent_at: new Date().toISOString(), unsent_sales: 0 });
  // The route adds who is asking, from the session.
  const send = async () => TillEventAnswerSchema.parse(await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ ...request, actor: "staff" })]));
  const first = await send();
  expect(await send()).toEqual({ ...first, duplicate: true });
  expect(classifyEventAnswer(200, null)).toBe("done");
});

it("whoever writes the ledger: the shops' lock first, then rows that say when it happened", async () => {
  await db.exec(`
    create function private.example_waste(p_shop smallint, p_product uuid, p_grams bigint, p_at timestamptz) returns void language plpgsql volatile security definer set search_path = '' as $$
    begin
      perform private.lock_shop_stock(array[p_shop]);
      insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, happened_at) values (p_shop, p_product, -p_grams, 'spoilage', p_at);
    end; $$;`);
  await db.query("select private.example_waste(1::smallint, $1, 500, now() - interval '1 hour')", [tomato]);
  expect(await rows(db, "select grams::int as grams, units::int as units from public.stock_levels where shop_id = 1 order by grams nulls last")).toEqual([{ grams: 8000, units: null }, { grams: null, units: 21 }]);
  expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
});

it("a shop's day: missing is null and says so; only totalShopDays adds up", async () => {
  const days = ShopDaysSchema.parse(await value(db, "public.shop_day_sales($1, $1)", [today]));
  const [one, , three] = days;
  expect(one).toMatchObject({ state: "detail", revenue: 6.82, tickets: 1 });
  expect(three.revenue).not.toBe(one.revenue);
  const total = totalShopDays([one, { ...three, state: "missing", revenue: null, tickets: null, gross_margin_eur: null }]);
  expect(total).toMatchObject({ revenue: 6.82, revenueWithout: [3] });
  expect(shopDayNote({ ...three, state: "missing", today: false }, true)).not.toBeNull();
  const sold = ProductDaysSchema.parse(await value(db, "public.product_day_sales($1)", [today]));
  expect(sold.filter((p) => p.product_id === cola)).toMatchObject([{ shop_id: 1, units_sold: 3, revenue: 4.7 }]);
});

it("prices and costs: one book, the tax of each product", async () => {
  const book = PriceBookSchema.parse(await value(db, "public.price_book()"));
  const [drink, vegetable] = book;
  expect([drink.name, drink.iva_percent, drink.unit_price, drink.last_purchase?.cost_per_unit]).toEqual(["Cola 2 L", 21, 1.7, 1]);
  expect([vegetable.name, vegetable.iva_percent, vegetable.price_per_kg, vegetable.before]).toEqual(["Tomate", 4, 1.41, null]);
  expect([trueCost(1, 21), trueCost(1, 4)]).toEqual([1.262, 1.045]);
});

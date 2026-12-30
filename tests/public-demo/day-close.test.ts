import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closingDaysUnset } from "@/lib/closing-days";
import { loadDayClose } from "@/lib/day-close/data";
import type { DayCloseView } from "@/lib/day-close/types";
import type { DemoShop } from "@/lib/public-demo/engine";
import { TIENDA_3_COUNTS } from "@/lib/public-demo/trade";
import { loadPurchase } from "@/lib/purchase/data";
import type { ServiceClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/time";
import { Browser, closeAll, open, read } from "./harness";

/**
 * "Cierre" and "Compra" on the demo's invented week, read by the app's own loaders. The day
 * close compares the stock with independent records (deliveries by when they were posted,
 * transfers by when they were approved, tickets by when they arrived), so trade.ts has to date
 * every one of them.
 */

/** Monday 1 February 2027, 21:00. San Valero (29 January) is a holiday in Zaragoza. */
const NOW = Date.parse("2027-02-01T20:00:00Z");
const TODAY = "2027-02-01";
const WEEK = Array.from({ length: 8 }, (_, i) => addDays(TODAY, i - 7));
const HOLIDAY = "2027-01-29";
/** The night nobody typed Tienda 3's total: the last opening day at least four days back that has no products. */
const FORGOTTEN = "2027-01-27";
/** A day on which somebody typed in the lines of its scale's paper (scale-products-day.ts). */
const WITH_PRODUCTS = "2027-01-28";
/** Tienda 3 sells on its own scale: a day of it has a total, or none yet, and sales by product only where they were typed in. */
const stateOfTienda3 = (day: string) => (day === TODAY || day === FORGOTTEN ? "missing" : day === WITH_PRODUCTS ? "detail" : "total");

let shop: DemoShop;
const days = new Map<string, DayCloseView>();
const openDays = () => WEEK.filter((d) => d !== HOLIDAY).map((d) => ({ day: d, view: days.get(d)! }));
const clientOf = (browser: Browser) => browser.client(shop) as unknown as ServiceClient;

beforeAll(async () => {
  shop = await open(NOW);
  const client = clientOf(new Browser());
  for (const day of WEEK) days.set(day, await loadDayClose(client, day));
});
afterAll(closeAll);

describe("the day close", () => {
  it("adds up to the gram on every day of trade, in the two shops with a till", () => {
    for (const { day, view } of openDays()) {
      // The day as a whole stays "unchecked", with nothing to check Tienda 3's kilos against, but where its lines were typed in.
      const third = day === WITH_PRODUCTS ? "balanced" : "unchecked";
      expect([day, view.checks]).toEqual([day, { verdict: third, rowsChecked: expect.any(Number), rowsWithDifference: 0, moneyGaps: [] }]);
      expect([day, view.shops.map((s) => s.verdict)]).toEqual([day, ["balanced", "balanced", third]]);
      expect(view.checks.rowsChecked).toBeGreaterThan(200);
      expect([day, view.products.flatMap((p) => p.gaps)]).toEqual([day, []]);
    }
  });

  it("knows the stock of every product, and says nothing arrived late or is still unpublished", () => {
    for (const { day, view } of openDays()) {
      // Its stock is not known either: it is left out of the kilos.
      expect([day, view.kilos.leftOut, view.shops.map((s) => s.state)]).toEqual([day, [2], ["detail", "detail", stateOfTienda3(day)]]);
      // The delivery that waits on the unloading screen has crates in a shop today.
      expect([day, view.lateSales.tickets, day === TODAY ? [] : view.unpublished]).toEqual([day, 0, []]);
    }
  });

  it("gives every day something to look at, sell-outs, waste and an old price, and never a stock below zero", () => {
    for (const { day, view } of openDays()) {
      const kinds = new Set(view.review.map((r) => r.kind));
      expect([day, [...kinds].filter((k) => ["money", "difference", "negative"].includes(k))]).toEqual([day, []]);
      for (const kind of ["sold_out", "high_waste", "off_list"] as const) expect([day, kind, kinds.has(kind)]).toEqual([day, kind, true]);
    }
  });

  it("shows a holiday as closed, not as a day without data", () => {
    expect(days.get(HOLIDAY)!.shops.map((s) => s.state)).toEqual(["closed", "closed", "closed"]);
  });

  it("still adds up after a visitor has sold, thrown away and moved stock", async () => {
    const ana = new Browser();
    const db = ana.client(shop);
    // What Tienda 1 has most of: it can give a crate away after closing too.
    const { rows } = await read<{ rows: { shop_id: number; product_id: string; remaining_grams: number }[] }>(db.rpc("inventory_snapshot"));
    const product = { id: rows.filter((r) => r.shop_id === 1).reduce((a, b) => (b.remaining_grams > a.remaining_grams ? b : a)).product_id };
    await read(db.rpc("record_sale", { p_sale_id: crypto.randomUUID(), p_shop_id: 1, p_payment_method: "bizum", p_items: [{ product_id: product.id, grams_sold: 1230, price_per_kg: 1.45 }], p_sold_at: new Date(NOW - 60_000).toISOString() }));
    await read(db.rpc("record_spoilage", { p_event_id: crypto.randomUUID(), p_shop_id: 1, p_product_id: product.id, p_grams: 400 }));
    const { transfer } = await read<{ transfer: { id: string } }>(db.rpc("request_stock_transfer", { p_from_shop_id: 1, p_to_shop_id: 2, p_product_id: product.id, p_crates_requested: 1, p_requested_by: "Caja" }));
    await read(db.rpc("approve_stock_transfer", { transfer_id: transfer.id }));

    const [mine, untouched] = [await loadDayClose(clientOf(ana), TODAY), days.get(TODAY)!];
    expect(mine.checks).toMatchObject({ verdict: "unchecked", rowsWithDifference: 0, moneyGaps: [] });
    expect(mine.shops.slice(0, 2).map((s) => s.verdict)).toEqual(["balanced", "balanced"]);
    expect(mine).not.toEqual(untouched);
    expect(await loadDayClose(clientOf(new Browser()), TODAY)).toEqual(untouched);
  });
});

describe("the buying screen", () => {
  it("has a full week of the two tills behind tomorrow's advice, and Tienda 3 on its counts or its part of the usual order", async () => {
    const view = await loadPurchase(clientOf(new Browser()), addDays(TODAY, 1), new Date(NOW));
    expect(view.missingSales).toEqual([]);
    expect(view.rows.length).toBeGreaterThan(80);
    // Tienda 3's stock is not known except where it was counted; the rest of it counts by the usual order.
    expect([view.counted, view.gaps.onUsual, view.stockUnknownIn]).toEqual([["Tienda 1", "Tienda 2"], ["Tienda 3"], ["Tienda 3"]]);
    // Packaged goods: a case of beans for Tienda 1, which is under its minimum, and nothing else.
    expect(view.rows.filter((r) => r.unit === "unit").map((r) => [r.name, r.crates])).toEqual([["Judías Demo 400 g", 1]]);
    const counted = view.rows.filter((r) => (r.estimate?.counts.length ?? 0) > 0);
    expect(counted.map((r) => r.name).sort()).toEqual([...TIENDA_3_COUNTS].sort());
    // Each rests on counts at least a week apart, and says so; none is called impossible.
    for (const r of counted) expect([r.name, r.stockShown, r.estimate!.counts[0].days >= 7, r.estimate!.counts[0].grams > 0, r.doubtAmber ?? false]).toEqual([r.name, "full", true, true, false]);
    expect(view.rows.filter((r) => r.unit === "g" && !counted.includes(r) && r.stockShown !== "partial")).toEqual([]);
    expect(view.oddCounts).toMatchObject([{ shop: "Tienda 2", product: "Tomate Daniela" }]);
    expect(view.oddCounts).toHaveLength(1);
    expect(view.rows.filter((r) => r.crates > 0).length).toBeGreaterThan(0);
    // The usual order is a little off on purpose, so there is a difference to explain.
    expect(view.rows.filter((r) => r.deltaCrates !== null && r.deltaCrates !== 0).length).toBeGreaterThan(10);
    expect([closingDaysUnset(view.closingDays), view.adjusted]).toEqual([false, false]);
  });

  it("follows the closing days a visitor sets, for that visitor only", async () => {
    const ana = new Browser();
    for (const shopId of [1, 2, 3]) await read(ana.client(shop).rpc("set_shop_closed_weekdays", { p_shop_id: shopId, p_weekdays: [2] }));
    const tuesday = addDays(TODAY, 1);
    expect((await loadPurchase(clientOf(ana), tuesday, new Date(NOW))).closed).toBe("Cierre semanal");
    expect((await loadPurchase(clientOf(new Browser()), tuesday, new Date(NOW))).closed).toBeNull();
  });
});

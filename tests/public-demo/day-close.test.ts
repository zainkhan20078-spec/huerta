import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closingDaysUnset } from "@/lib/closing-days";
import { loadDayClose } from "@/lib/day-close/data";
import type { DayCloseView } from "@/lib/day-close/types";
import type { DemoShop } from "@/lib/public-demo/engine";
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
  it("adds up to the gram on every day of trade, in the three shops", () => {
    for (const { day, view } of openDays()) {
      expect([day, view.checks]).toEqual([day, { verdict: "balanced", rowsChecked: expect.any(Number), rowsWithDifference: 0, moneyGaps: [] }]);
      expect(view.checks.rowsChecked).toBeGreaterThan(300);
      expect([day, view.products.flatMap((p) => p.gaps)]).toEqual([day, []]);
    }
  });

  it("knows the stock of every product, and says nothing arrived late or is still unpublished", () => {
    for (const { day, view } of openDays()) {
      expect([day, view.kilos.leftOut, view.shops.map((s) => s.state)]).toEqual([day, [], ["detail", "detail", "detail"]]);
      // The delivery that waits on the unloading screen has crates in a shop today.
      expect([day, view.lateSales.tickets, day === TODAY ? [] : view.unpublished]).toEqual([day, 0, []]);
    }
  });

  it("gives every day something to look at: a count below zero, sell-outs, waste and an old price", () => {
    for (const [i, { day, view }] of openDays().entries()) {
      const kinds = new Set(view.review.map((r) => r.kind));
      expect([day, [...kinds].filter((k) => ["money", "difference", "no_detail"].includes(k))]).toEqual([day, []]);
      // The products planned to sell out get no delivery that morning, and the history starts with
      // empty shelves: on its first day they have nothing to sell.
      const planned = i === 0 ? (["negative", "high_waste", "off_list"] as const) : (["negative", "sold_out", "high_waste", "off_list"] as const);
      for (const kind of planned) expect([day, kind, kinds.has(kind)]).toEqual([day, kind, true]);
    }
  });

  it("shows a holiday as closed, not as a day without data", () => {
    expect(days.get(HOLIDAY)!.shops.map((s) => s.state)).toEqual(["closed", "closed", "closed"]);
  });

  it("still adds up after a visitor has sold, thrown away and moved stock", async () => {
    const ana = new Browser();
    const db = ana.client(shop);
    const [product] = await read<{ id: string }[]>(db.from("products").select("id").eq("name", "Naranja"));
    await read(db.rpc("record_sale", { p_sale_id: crypto.randomUUID(), p_shop_id: 1, p_payment_method: "bizum", p_items: [{ product_id: product.id, grams_sold: 1230, price_per_kg: 1.45 }], p_sold_at: new Date(NOW - 60_000).toISOString() }));
    await read(db.rpc("record_spoilage", { p_event_id: crypto.randomUUID(), p_shop_id: 1, p_product_id: product.id, p_grams: 400 }));
    const { transfer } = await read<{ transfer: { id: string } }>(db.rpc("request_stock_transfer", { p_from_shop_id: 1, p_to_shop_id: 2, p_product_id: product.id, p_crates_requested: 1, p_requested_by: "Caja" }));
    await read(db.rpc("approve_stock_transfer", { transfer_id: transfer.id }));

    const [mine, untouched] = [await loadDayClose(clientOf(ana), TODAY), days.get(TODAY)!];
    expect(mine.checks).toMatchObject({ verdict: "balanced", rowsWithDifference: 0, moneyGaps: [] });
    expect(mine).not.toEqual(untouched);
    expect(await loadDayClose(clientOf(new Browser()), TODAY)).toEqual(untouched);
  });
});

describe("the buying screen", () => {
  it("has a full week behind tomorrow's advice, with every stock known", async () => {
    const view = await loadPurchase(clientOf(new Browser()), addDays(TODAY, 1), new Date(NOW));
    expect(view.missingSales).toEqual([]);
    expect(view.rows.length).toBeGreaterThan(80);
    expect(view.rows.filter((r) => r.stockShown !== "full")).toEqual([]);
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

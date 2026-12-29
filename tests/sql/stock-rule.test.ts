import type { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { closesWeekly } from "@/lib/closing-days";
import { loadClosingDays } from "@/lib/closing-days-data";
import { InventorySnapshotSchema } from "@/lib/pos/schemas";
import { ProductStockSchema, shownProductStock, shownStock, stockLabel } from "@/lib/stock";
import { stockKnownAtEnd, stockKnownNow } from "@/lib/stock-currency";
import { ShopDaysSchema } from "@/lib/shop-day";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, EVERY_DAY, expectRpcError, madridInstant, migrationFiles, recordSale, rows, setNow, setOpeningDays, stockGrams, value } from "./helpers";

/**
 * Migration 20261230000000: "is this stock current", second version. The three faults it cures are
 * shown on the schema as it was published, too: a test that passes on both proves nothing.
 */
const DAY = "2026-12-28"; // a Monday
let db: PGlite;
const close = async () => {
  if (db && !db.closed) await db.close();
};
afterEach(close);

const clock = async (day: string, time: string) => setNow(db, await madridInstant(db, day, time));
const open = async (published = false) => {
  await close();
  db = await createTestDb({ clock: true, ...(published ? { files: migrationFiles().filter((f) => f < "supabase/migrations/20261229") } : {}) });
  await db.exec("delete from public.calendar_events");
};
async function till(shop: number, enabled: boolean) {
  const { revision } = await value<{ revision: number }>(db, "public.feature_settings_snapshot(0)");
  await db.query("select public.set_feature_settings($1::jsonb, $2, 'owner')", [JSON.stringify([{ key: "till", shop_id: shop, enabled }]), revision]);
}
const post = (shop: number, product: string, grams: number, type = "unloading") =>
  db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) values ($1, $2, $3, ($4)::public.movement_type, gen_random_uuid())", [shop, product, grams, type]);

describe("the weekly day off", () => {
  /** Four weeks shut on Sundays, a sale on every other day, and today the owner says Mondays instead. */
  async function change() {
    await clock("2026-11-30", "08:00");
    await till(1, true);
    await db.query("select public.set_shop_closed_weekdays(1::smallint, array[0]::smallint[])");
    const tomato = await createProduct(db, { name: "Tomate" });
    await post(1, tomato, 500_000);
    for (let day = "2026-11-30"; day < DAY; day = addDays(day, 1)) {
      if (new Date(`${day}T12:00:00Z`).getUTCDay() === 0) continue;
      await clock(day, "12:00");
      await recordSale(db, { shopId: 1, items: [{ product_id: tomato, grams_sold: 1_000, price_per_kg: 2 }] });
    }
    await clock(DAY, "09:00");
    const gap = async () => (await value<{ shops: Array<{ gap_before: string | null }> }>(db, "public.stock_currency($1::date)", [DAY])).shops[0].gap_before;
    const before = await gap();
    await db.query("select public.set_shop_closed_weekdays(1::smallint, array[1]::smallint[])");
    return [before, await gap()];
  }

  it("keeps its history: a change does not turn the last Sunday into a day without sales", async () => {
    await open(true);
    expect(await change()).toEqual([null, "2026-12-27"]);
    await open();
    expect(await change()).toEqual([null, null]);
    // The screens read the same history.
    const settings = await loadClosingDays(supabaseOver(db));
    // DAY is a Monday: the change holds from the day after it was made.
    expect(["2026-11-29", "2026-12-21", "2026-12-27", DAY, "2027-01-03", "2027-01-04"].map((day) => closesWeekly(settings, 1, day))).toEqual([true, false, true, false, false, true]);
    // Said wrong and put right the same day: only the last word counts, also for the days before.
    await db.query("select public.set_shop_closed_weekdays(2::smallint, array[3]::smallint[])");
    await db.query("select public.set_shop_closed_weekdays(2::smallint, array[0]::smallint[])");
    expect(await value(db, "private.shop_closed_on(2::smallint, '2026-12-27')")).toBe(true);
    expect(await rows(db, "select from_day::text as day, weekdays from public.shop_weekly_closings order by shop_id, from_day")).toEqual([
      { day: "2026-11-30", weekdays: [0] },
      { day: addDays(DAY, 1), weekdays: [1] },
      { day: DAY, weekdays: [0] },
    ]);
  });

  it("changed on the day off itself leaves that day a day off", async () => {
    await open();
    await clock("2026-12-01", "08:00");
    await db.query("select public.set_shop_closed_weekdays(1::smallint, array[0]::smallint[])");
    await clock("2026-12-27", "10:00"); // a Sunday, shut
    await db.query("select public.set_shop_closed_weekdays(1::smallint, array[1]::smallint[])");
    await clock("2026-12-27", "22:00");
    const states = ShopDaysSchema.parse(await value(db, "public.shop_day_sales('2026-12-27', '2026-12-27')"));
    expect(states.find((s) => s.shop_id === 1)).toMatchObject({ state: "closed", opening: "closed" });
    await clock("2026-12-28", "10:00");
    expect(await value(db, "private.opening_on(1::smallint, '2026-12-28')")).toBe("closed");
  });
});

describe("«Empezar de cero»", () => {
  it("is not lowered by a sale or waste from before it that arrives after it", async () => {
    async function late() {
      await clock(DAY, "08:00");
      await till(1, true);
      const tomato = await createProduct(db, { name: "Tomate" });
      await post(1, tomato, 50_000);
      await clock(DAY, "10:00");
      await db.query("select public.restart_shop_stock(1::smallint)");
      await clock(DAY, "10:20");
      await recordSale(db, { shopId: 1, soldAt: await madridInstant(db, DAY, "09:50"), items: [{ product_id: tomato, grams_sold: 1_200, price_per_kg: 2 }] });
      return { tomato, grams: await stockGrams(db, 1, tomato) };
    }
    await open(true);
    expect((await late()).grams).toBe(-1_200);
    await open();
    const { tomato, grams } = await late();
    expect(grams).toBe(0);
    await db.query("select public.record_spoilage(p_event_id => gen_random_uuid(), p_shop_id => 1::smallint, p_product_id => $1, p_grams => 300, p_happened_at => $2)", [tomato, await madridInstant(db, DAY, "09:55")]);
    expect(await stockGrams(db, 1, tomato)).toBe(0);
    // What is sold and what comes after it counts as always; so does a delivery priced after it.
    await recordSale(db, { shopId: 1, items: [{ product_id: tomato, grams_sold: 500, price_per_kg: 2 }] });
    await post(1, tomato, 8_000);
    expect(await stockGrams(db, 1, tomato)).toBe(7_500);
    expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
  });

  /** Shop 3's till is switched on at 11:00, the stock starts from nothing at 11:05, and in the variant the till goes off again at 13:00. */
  async function restart(offAgain: boolean) {
    await clock("2026-12-20", "08:00");
    await setOpeningDays(db, 3, EVERY_DAY, "2026-12-01");
    const tomato = await createProduct(db, { name: "Tomate" });
    await post(3, tomato, 90_000);
    await clock(DAY, "11:00");
    await till(3, true);
    await clock(DAY, "11:05");
    await db.query("select public.restart_shop_stock(3::smallint)");
    await clock(DAY, "11:10");
    await post(3, tomato, 20_000);
    await clock(DAY, "12:00");
    await recordSale(db, { shopId: 3, items: [{ product_id: tomato, grams_sold: 1_000, price_per_kg: 2 }] });
    await clock(DAY, "13:00");
    if (offAgain) await till(3, false);
    /** What the day close and the buying advice conclude, each with its own function. */
    const known = async (day: string, time: string, tillOn: boolean) => {
      await clock(day, time);
      const c = await value<{ shops: Array<{ gap_before: string | null; gap_on_day: boolean; restarted: boolean; restart_day: string | null }>; since: Array<{ day: string }> }>(db, "public.stock_currency($1::date)", [day]);
      const gaps = { gapBefore: c.shops[0].gap_before, gapOnDay: c.shops[0].gap_on_day, restarted: c.shops[0].restarted, restartDay: c.shops[0].restart_day };
      const now = new Date(await madridInstant(db, day, time));
      return [stockKnownAtEnd(c.since[0].day, gaps, day, tillOn), stockKnownNow(c.since[0].day, gaps, { tillOn, opens: true, now })];
    };
    const today = await known(DAY, "15:00", !offAgain);
    if (offAgain) {
      await clock("2026-12-29", "05:30");
      await till(3, true);
    }
    return { today, tomorrow: await known("2026-12-29", "10:00", true) };
  }

  it("leaves the stock unknown where the till is off again that day, and day close and buying advice agree", async () => {
    await open(true);
    expect(await restart(true)).toEqual({ today: [true, false], tomorrow: [true, true] });
    await open();
    expect(await restart(true)).toEqual({ today: [false, false], tomorrow: [false, false] });
    expect(await value(db, "public.stock_currency('2026-12-29') #> '{unknown,0,closing}'")).toBe(true);
  });

  it("is trusted where the till stays on", async () => {
    await open();
    expect(await restart(false)).toEqual({ today: [true, true], tomorrow: [true, true] });
  });
});

describe("a shop on its scale", () => {
  let tomato: string;
  const basisAt = async (day: string, time: string) => {
    await clock(day, time);
    return value<string>(db, "(select basis from private.stock_basis(now()) where shop_id = 3 and product_id = $1)", [tomato]);
  };
  async function shop3() {
    await open();
    await clock("2026-12-20", "08:00");
    await setOpeningDays(db, 3, EVERY_DAY, "2026-12-01");
    tomato = await createProduct(db, { name: "Tomate", crateWeightGrams: 18_000 });
    await post(3, tomato, 90_000);
  }
  const count = async (day: string, time: string, closing: string, grams: number, quarters: number | null = null) => {
    const at = await madridInstant(db, day, time);
    await setNow(db, at);
    await db.query("select private.post_count(gen_random_uuid(), gen_random_uuid(), 3::smallint, $1, $2, $3, $4, null, $5::smallint, false)", [tomato, at, closing, grams, quarters]);
  };
  const finish = async (day: string, time: string) => {
    const at = await madridInstant(db, day, time);
    await setNow(db, at);
    await db.query("insert into public.shop_closings (shop_id, day, finished_at) values (3, $1, $2) on conflict (shop_id, day) do update set finished_at = excluded.finished_at", [day, at]);
  };

  it("knows its stock from the closing until 06:00, if it closed within two hours of the count or before it", async () => {
    await shop3();
    await count(DAY, "11:00", DAY, 9_000, 2);
    expect(await basisAt(DAY, "11:05")).toBe("count");
    await count(DAY, "20:45", DAY, 9_000, 2);
    expect(await basisAt(DAY, "21:00")).toBe("count"); // it still sells
    await finish(DAY, "21:40");
    expect([await basisAt(DAY, "21:41"), await basisAt("2026-12-29", "05:59"), await basisAt("2026-12-29", "06:00")]).toEqual(["current", "current", "count"]);
    // Put right ten minutes after closing.
    await count(DAY, "21:50", DAY, 13_500, 3);
    expect(await basisAt(DAY, "21:51")).toBe("current");
    await shop3();
    await count(DAY, "19:00", DAY, 9_000);
    await finish(DAY, "21:40");
    expect(await basisAt(DAY, "21:41")).toBe("count");
  });

  it("starts the next day with what was counted, also with only a total that day, and with a count made after midnight", async () => {
    await shop3();
    await count("2026-12-27", "20:45", "2026-12-27", 36_000);
    await finish("2026-12-27", "21:30");
    await clock(DAY, "22:00");
    await db.query("insert into public.scale_bookings (id, shop_id, day_from, day_to, made_at) values (gen_random_uuid(), 3, $1, $1, now())", [DAY]);
    const unknown = (day: string) => value<Array<{ opening: boolean; closing: boolean }>>(db, "public.stock_currency($1::date) -> 'unknown'", [day]);
    expect(await unknown(DAY)).toMatchObject([{ opening: false, closing: true }]);

    await finish(DAY, "23:50");
    await count("2026-12-29", "00:30", DAY, 9_000, 2);
    await clock("2026-12-29", "09:00");
    expect(await unknown(DAY)).toEqual([]);
    expect(await unknown("2026-12-29")).toMatchObject([{ opening: false, closing: true }]);
  });

  it("does not say «none» of a product nobody ever recorded there; a shop with its till on does", async () => {
    await shop3();
    await clock(DAY, "12:00");
    await till(1, true);
    await count(DAY, "12:00", DAY, 4_500, 1);
    const pear = await createProduct(db, { name: "Pera" });
    await db.query("update public.products set default_crate_weight_grams = 12000 where id = $1", [tomato]);
    const { rows: stock } = InventorySnapshotSchema.parse(await value(db, "public.inventory_snapshot()"));
    const label = (shop: number, product: string) => stockLabel(shownStock(stock.find((r) => r.shop_id === shop && r.product_id === product)!), 12_000, DAY);
    const one = async (shop: number, product: string) => stockLabel(shownProductStock(ProductStockSchema.parse(await value(db, "public.product_stock($1::smallint, $2)", [shop, product]))), 12_000, DAY);
    for (const [shop, product, words] of [[3, pear, "sin datos"], [1, pear, "0 cajas (0,000 kg)"], [3, tomato, "¼ caja, contado hoy"]] as const) {
      expect([label(shop, product), await one(shop, product)]).toEqual([words, words]);
    }
  });

  it("may be asked for more than its record says while its stock is not known", async () => {
    await shop3();
    await till(1, true);
    await clock(DAY, "12:00");
    const ask = async (from: number, to: number) =>
      (await value<{ transfer: { id: string } }>(db, "public.request_stock_transfer($1::smallint, $2::smallint, $3, 1)", [from, to, tomato])).transfer.id;
    const approve = (id: string) => db.query("select public.approve_stock_transfer($1::uuid)", [id]);
    await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type) values (3, $1, -87000, 'transfer_out')", [tomato]);
    await approve(await ask(3, 1)); // its record says 3 kg, and 18 leave
    expect(await stockGrams(db, 1, tomato)).toBe(18_000);
    await recordSale(db, { shopId: 1, items: [{ product_id: tomato, grams_sold: 15_000, price_per_kg: 2 }] });
    await expectRpcError(approve(await ask(1, 3)), "TRANSFER_EXCEEDS_STOCK"); // 3 kg, and known
    // A till on whose stock is not known: yesterday it opened and nobody recorded a sale.
    await setOpeningDays(db, 1, EVERY_DAY, "2026-12-01");
    await clock("2026-12-30", "12:00");
    await approve(await ask(1, 3));
  });
});

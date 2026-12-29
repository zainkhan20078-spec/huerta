import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { InventorySnapshotSchema } from "@/lib/pos/schemas";
import { ProductDaysSchema, ShopDaysSchema, totalShopDays, type ShopDay } from "@/lib/shop-day";
import { ProductStockSchema, shownProductStock, shownStock, stockLabel, type ShownStock } from "@/lib/stock";
import { addDays, madridToday, weekdayOf } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, recordSale, setNow, setOpeningDays, setTills, stockedProduct, value } from "./helpers";

/**
 * Migration 20261229000300: what is known about a shop's day (missing is never zero), the one
 * source of what was sold, and whether a shop's stock is current. Every answer is read with the
 * schema the app uses.
 */

let db: PGlite;
const today = madridToday();
const day = (n: number) => addDays(today, n);

beforeEach(async () => {
  db = await createTestDb();
  await db.exec("delete from public.calendar_events");
  return () => db.close();
});

interface Scale {
  no?: number;
  /** null = not used that day. */
  total: number | null;
  reset?: boolean;
  deducts?: string;
  discounts?: number;
  /** product null: the scale sold it and Huerta does not know what it is. */
  rows?: { product: string | null; grams: number; amount: number; cost: number | null }[];
}

/** A scale booking as the closing writes it. */
async function book(shop: number, from: string, to: string, scales: Scale[]): Promise<string> {
  const id = randomUUID();
  const products = scales.every((s) => s.total === null || s.rows !== undefined) && scales.some((s) => s.rows !== undefined);
  await db.query("insert into public.scale_bookings (id, shop_id, day_from, day_to, has_products, made_at) values ($1, $2, $3, $4, $5, now())", [id, shop, from, to, products]);
  for (const [i, s] of scales.entries()) {
    const report = randomUUID();
    await db.query(
      `insert into public.scale_reports (id, booking_id, scale_no, unused, printed_total, was_reset, deducts_day, printed_articles, printed_amount, discounts_amount)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [report, id, s.no ?? i + 1, s.total === null, s.total, s.total === null ? null : (s.reset ?? true), s.deducts ?? null, s.rows?.length ?? null, s.rows ? s.total : null, s.discounts ?? null],
    );
    for (const [n, r] of (s.rows ?? []).entries())
      await db.query("insert into public.scale_report_rows (report_id, line_no, product_id, grams, amount, cost_per_kg_snapshot) values ($1, $2, $3, $4, $5, $6)", [report, n + 1, r.product, r.grams, r.amount, r.cost]);
  }
  return id;
}

const shopDays = async (from: string, to = from) => ShopDaysSchema.parse(await value(db, "public.shop_day_sales($1, $2)", [from, to]));
const shopDay = async (shop: number, d: string): Promise<ShopDay> => (await shopDays(d)).find((r) => r.shop_id === shop)!;
const sell = async (shop: number, product: string, d: string, grams: number, price = 2) =>
  recordSale(db, { shopId: shop, soldAt: await madridInstant(db, d, "12:00"), items: [{ product_id: product, grams_sold: grams, price_per_kg: price }] });

it("a shop without a single ticket does not read everybody else's: this is in each poll of a tablet", async () => {
  await db.exec(`
    set session_replication_role = replica;
    insert into public.sales (id, shop_id, total_amount, payment_method, created_at) select gen_random_uuid(), 1 + n % 2, 1, 'cash', now() - n * interval '1 hour' from generate_series(1, 4000) n;
    set session_replication_role = origin;
    analyze public.sales`);
  const read = () => value<number>(db, "(select (seq_tup_read + coalesce(idx_tup_fetch, 0))::int from pg_stat_xact_user_tables where relname = 'sales')");
  // In one transaction: between two of them PostgreSQL may put its counters back to zero.
  await db.exec("begin");
  const before = await read();
  await db.query("select * from private.shop_days($1::date, $1::date)", [today]);
  const rowsRead = (await read()) - before;
  await db.exec("commit");
  expect(rowsRead).toBeLessThan(100);
});

describe("the states of a shop's day", () => {
  it("tells a closed day, a day with detail, a total and a day nobody recorded apart, and never writes 0 for what is missing", async () => {
    const p = await createProduct(db, { name: "Manzana", pricePerKg: 2 });
    const d = day(-1);
    for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, day(-30));
    await sell(1, p, d, 1500);
    await book(3, d, d, [{ total: 592.4 }]);
    expect(await shopDays(d)).toMatchObject([
      { shop_id: 1, state: "detail", opening: "open", revenue: 3, tickets: 1, today: false },
      { shop_id: 2, state: "missing", opening: "open", revenue: null, tickets: null, gross_margin_eur: null },
      { shop_id: 3, state: "total", revenue: 592.4, tickets: null, gross_margin_eur: null, cost_known_revenue: null },
    ]);
    // The day off of the week, a holiday, and a day the owner says it did not open.
    await setOpeningDays(db, 2, EVERY_DAY.filter((w) => w !== weekdayOf(d)), day(-30));
    expect(await shopDay(2, d)).toMatchObject({ state: "closed", opening: "closed", revenue: null });
    await db.query("insert into public.calendar_events (event_date, event_name, shops_closed) values ($1, 'Fiesta', true)", [day(-2)]);
    expect((await shopDays(day(-2))).map((s) => [s.state, s.opening])).toEqual([["closed", "holiday"], ["closed", "holiday"], ["closed", "holiday"]]);
    await db.query("select public.mark_shop_not_opened(2::smallint, $1, true)", [day(-3)]);
    expect(await shopDay(2, day(-3))).toMatchObject({ state: "closed", opening: "open" });
    // Records win over the calendar: a holiday on which it did sell has detail.
    await sell(1, p, day(-2), 500);
    expect(await shopDay(1, day(-2))).toMatchObject({ state: "detail", opening: "holiday", revenue: 1 });
  });

  it("does not turn the past into missing days when the owner sets the opening days", async () => {
    expect(await shopDay(1, day(-5))).toMatchObject({ state: "missing", opening: "unset" });
    await db.query("select public.set_shop_closed_weekdays(1::smallint, '{0}')");
    expect((await shopDays(day(-6), today)).filter((s) => s.shop_id === 1 && s.opening === "open").map((s) => s.day)).toEqual(weekdayOf(today) === 0 ? [] : [today]);
    // Saving the same days again does not move the date; other days do.
    await db.exec("update public.shops set closed_weekdays_since = '2026-01-01' where id = 1");
    await db.query("select public.set_shop_closed_weekdays(1::smallint, '{0,0}')");
    expect(await value(db, "(select closed_weekdays_since::text from public.shops where id = 1)")).toBe("2026-01-01");
  });

  it("adds two scales, takes off what was not cleared, and follows a correction of the earlier day", async () => {
    await book(3, day(-3), day(-3), [{ total: 612.4, reset: false }, { no: 2, total: 100 }]);
    await book(3, day(-2), day(-2), [{ total: 1204.8, deducts: day(-3) }, { no: 2, total: null }]);
    expect(await shopDay(3, day(-3))).toMatchObject({ revenue: 712.4 });
    expect(await shopDay(3, day(-2))).toMatchObject({ revenue: 592.4 });
    await db.query("update public.scale_reports set printed_total = 602.4 where printed_total = 612.4");
    expect(await shopDay(3, day(-2))).toMatchObject({ revenue: 602.4 });
  });

  it("keeps what a scale sold and nobody can name: in the day's money, in no product, and in no stock", async () => {
    const p = await createProduct(db, { name: "Manzana", pricePerKg: 2 });
    const d = day(-1);
    await book(3, d, d, [{ total: 23, rows: [{ product: p, grams: 10_000, amount: 20, cost: 1 }, { product: null, grams: 1_000, amount: 3, cost: null }] }]);
    expect(await shopDay(3, d)).toMatchObject({ state: "detail", revenue: 23, lines: 2, lines_without_cost: 1, cost_known_revenue: 20 });
    expect(ProductDaysSchema.parse(await value(db, "public.product_day_sales($1)", [d])).map((r) => [r.product_id, r.revenue])).toEqual([[p, 20]]);
    // Waste is noted all day: it is no step of the closing (decision 41).
    expect(await value(db, "(select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'shop_closings')")).toEqual(["shop_id", "day", "count_list", "finished_at", "finish_received_at"]);
  });

  it("keeps the money of two days booked together on the last one, once", async () => {
    await book(3, day(-3), day(-2), [{ total: 990 }]);
    const days = (await shopDays(day(-4), day(-1))).filter((s) => s.shop_id === 3);
    expect(days.map((s) => [s.state, s.revenue])).toEqual([["missing", null], ["total", null], ["total", 990], ["missing", null]]);
    expect(days[2]).toMatchObject({ covers_from: day(-3), covers_to: day(-2) });
    expect(totalShopDays(days.slice(1, 3))).toMatchObject({ revenue: 990, revenueWithout: [], grossMargin: null, marginWithout: [3] });
  });

  it("leaves a day off closed when a total covers the days around it", async () => {
    const [from, off, to] = [day(-4), day(-3), day(-2)];
    await setOpeningDays(db, 3, EVERY_DAY.filter((w) => w !== weekdayOf(off)), day(-30));
    await book(3, from, to, [{ total: 1204.8 }]);
    const days = (await shopDays(from, to)).filter((s) => s.shop_id === 3);
    expect(days.map((s) => [s.state, s.revenue, s.covers_to])).toEqual([["total", null, to], ["closed", null, null], ["total", 1204.8, to]]);
    // The last day carries the money, whatever the calendar says of it.
    await setOpeningDays(db, 3, EVERY_DAY.filter((w) => w !== weekdayOf(to)), day(-30));
    expect(await shopDay(3, to)).toMatchObject({ state: "total", revenue: 1204.8 });
  });

  it("takes «Hoy no se usó» on every scale as an answer: 0, with no tickets and no margin to miss", async () => {
    await setTills(db, [3], false);
    await book(3, day(-2), day(-2), [{ total: null }, { no: 2, total: null }]);
    await book(3, day(-1), day(-1), [{ total: null }, { no: 2, total: 40 }]);
    const [none, one] = [await shopDay(3, day(-2)), await shopDay(3, day(-1))];
    expect(none).toMatchObject({ state: "total", revenue: 0, tickets: 0, gross_margin_eur: 0, margin: 0, scale_unused: true });
    expect(one).toMatchObject({ state: "total", revenue: 40, tickets: null, gross_margin_eur: null, scale_unused: false });
    expect(totalShopDays([none])).toEqual({ revenue: 0, revenueWithout: [], tickets: 0, ticketsWithout: [], grossMargin: 0, marginWithout: [] });
  });

  it("does not pass what is left of a total for the total when a deduction cannot be worked out", async () => {
    await book(3, day(-1), day(-1), [{ total: 300 }, { no: 2, total: 900, deducts: day(-5) }]); // nothing is booked for that day
    expect(await shopDay(3, day(-1))).toMatchObject({ state: "total", revenue: null });
  });

  it("says since when a shop has records, and that a day whose till was off for hours is incomplete", async () => {
    const p = await createProduct(db, { name: "Manzana", pricePerKg: 2 });
    expect(await shopDay(1, day(-3))).toMatchObject({ state: "missing", first_record: null, part_day: false });
    await sell(1, p, day(-2), 500);
    await book(3, day(-6), day(-5), [{ total: 80 }]);
    expect((await shopDays(day(-7))).map((s) => s.first_record)).toEqual([day(-2), null, day(-6)]);
    // Off from 13:00 to 17:00.
    for (const [time, on] of [["13:00", false], ["17:00", true]] as const) {
      await db.query("insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_by, changed_at) values ('till', 1, $1, $2, 'owner', $3)", [!on, on, await madridInstant(db, day(-2), time)]);
    }
    expect(await shopDay(1, day(-2))).toMatchObject({ state: "detail", revenue: 1, part_day: true });
  });

  it("counts tickets and a scale total of one day together, as a total, also when a ticket arrives later", async () => {
    const p = await createProduct(db, { name: "Manzana", pricePerKg: 2 });
    const d = day(-1);
    await sell(3, p, d, 1000);
    await book(3, d, d, [{ total: 100 }]);
    expect(await shopDay(3, d)).toMatchObject({ state: "total", revenue: 102, tickets: null });
    await sell(3, p, d, 500);
    expect(await shopDay(3, d)).toMatchObject({ state: "total", revenue: 103 });
  });
});

describe("today", () => {
  it("a till with no ticket has sold nothing yet, until half past nine: then nobody knows", async () => {
    const clock = await createTestDb({ clock: true });
    try {
      await setTills(clock, [1]);
      const at = async (instant: string) => {
        await setNow(clock, instant);
        return ShopDaysSchema.parse(await value(clock, "public.shop_day_sales('2027-01-20', '2027-01-20')")).slice(0, 2);
      };
      const known = { state: "not_yet", today: true, revenue: 0, tickets: 0, gross_margin_eur: 0, margin: 0, cost_known_revenue: 0 };
      const unknown = { state: "missing", today: true, revenue: null, tickets: null, gross_margin_eur: null, margin: null };
      expect(await at("2027-01-20T21:29:00+01:00")).toMatchObject([known, unknown]); // Shop 2's till is off: its scale is selling
      expect(totalShopDays(await at("2027-01-20T21:29:00+01:00"))).toMatchObject({ revenue: 0, revenueWithout: [2] });
      expect(await at("2027-01-20T21:30:00+01:00")).toMatchObject([unknown, unknown]);
    } finally {
      await clock.close();
    }
  });
});

describe("what was sold, product by product", () => {
  it("reads till lines and scale rows alike; the margin of a scale day comes from the amounts, less discounts", async () => {
    const p = (await stockedProduct(db, { name: "Tomate", shopId: 1, crates: 5, grams: 50_000, cost: 1, price: 2 })).productId;
    const free = await createProduct(db, { name: "Sin coste", pricePerKg: 3 });
    const d = day(-1);
    await sell(1, p, d, 2000);
    await book(3, d, d, [{ total: 30, discounts: 2, rows: [{ product: p, grams: 10_000, amount: 20, cost: 1.045 }, { product: free, grams: 4000, amount: 12, cost: null }] }]);
    const sold = ProductDaysSchema.parse(await value(db, "public.product_day_sales($1)", [d]));
    expect(sold.map((r) => [r.product_name, r.shop_id, r.grams_sold, r.units_sold, r.revenue, r.gross_margin_eur, r.lines_without_cost])).toEqual([
      ["Sin coste", 3, 4000, null, 12, null, 1],
      ["Tomate", 1, 2000, null, 4, 1.91, 0],
      ["Tomate", 3, 10_000, null, 20, 9.55, 0],
    ]);
    // 20 − 10 × 1.045 − 2 of discounts; the line without a cost stays out of the margin and is counted.
    expect(await shopDay(3, d)).toMatchObject({ state: "detail", revenue: 30, gross_margin_eur: 7.55, cost_known_revenue: 18, lines_without_cost: 1, tickets: null });
    expect(await value(db, "public.product_day_sales($1)", [day(-2)])).toEqual([]);
  });

  it("leaves a replaced booking out", async () => {
    const d = day(-1);
    const old = await book(3, d, d, [{ total: 500 }]);
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.query("update public.scale_bookings set replaced_at = now(), replaced_by = $2 where id = $1", [old, id]);
      await tx.query("insert into public.scale_bookings (id, shop_id, day_from, day_to, made_at) values ($1, 3, $2, $2, now())", [id, d]);
      await tx.query("insert into public.scale_reports (booking_id, scale_no, printed_total, was_reset) values ($1, 1, 480, true)", [id]);
    });
    expect(await shopDay(3, d)).toMatchObject({ revenue: 480, booking_id: id });
  });

  it("refuses a blank scale: it is used, with a total and an answer, or it was not used", async () => {
    await expect(book(3, day(-1), day(-1), [{ total: 100 }]).then(() => db.query("update public.scale_reports set was_reset = null"))).rejects.toThrow(/scale_reports_answered/);
    await expect(db.query("update public.scale_reports set unused = true")).rejects.toThrow(/scale_reports_answered/);
  });
});

describe("is this stock current", () => {
  const basis = async (shop: number, product: string, d: string, time: string) =>
    (await db.query<{ basis: string; q: number; counted: number | null }>("select basis, grams::int as q, counted_grams::int as counted from private.stock_basis($3) where shop_id = $1 and product_id = $2", [shop, product, await madridInstant(db, d, time)])).rows[0];
  /** The count of a closing that ended with "Terminar" ten minutes later. */
  const count = async (shop: number, product: string, d: string, grams: number) => {
    await db.query("select private.post_count(gen_random_uuid(), gen_random_uuid(), $1::smallint, $2, $3, $4, $5, null, null, false)", [shop, product, await madridInstant(db, d, "21:30"), d, grams]);
    await db.query("insert into public.shop_closings (shop_id, day, finished_at) values ($1, $2, $3) on conflict do nothing", [shop, d, await madridInstant(db, d, "21:40")]);
  };

  /** Four crates of 10 kg left in the shop on an earlier day, already priced then. */
  async function delivered(shop: number, d: string): Promise<string> {
    const p = (await stockedProduct(db, { name: `Fruta ${shop}`, shopId: shop, crates: 4, grams: 40_000 })).productId;
    const t = await madridInstant(db, d, "08:00");
    await db.exec("set session_replication_role = replica");
    await db.query("update public.inventory_ledger set happened_at = $2, created_at = $2 where product_id = $1", [p, t]);
    await db.query("update public.stock_levels set first_at = $2, first_in_at = $2, last_in_at = $2 where product_id = $1", [p, t]);
    await db.exec("set session_replication_role = origin");
    return p;
  }

  it("with the till off: only from the closing count until 06:00 of the next opening day, then the count and its date", async () => {
    await setTills(db, [3], false);
    await setOpeningDays(db, 3, EVERY_DAY, day(-60));
    const p = await delivered(3, day(-5));
    expect(await basis(3, p, day(-4), "05:30")).toMatchObject({ basis: "none" }); // the scale already sold on the delivery day
    await count(3, p, day(-3), 25_000);
    expect(await basis(3, p, day(-3), "23:00")).toMatchObject({ basis: "current", q: 25_000 });
    expect(await basis(3, p, day(-2), "05:59")).toMatchObject({ basis: "current" });
    expect(await basis(3, p, day(-2), "06:00")).toMatchObject({ basis: "count", counted: 25_000 });
  });

  it("with the till off: a day with its products typed keeps it current, a day with only its total does not", async () => {
    await setTills(db, [3], false);
    await setOpeningDays(db, 3, EVERY_DAY, day(-60));
    const p = await delivered(3, day(-5));
    await count(3, p, day(-4), 25_000);
    await book(3, day(-3), day(-3), [{ total: 20, rows: [{ product: p, grams: 10_000, amount: 20, cost: 1 }] }]);
    expect(await basis(3, p, day(-2), "05:00")).toMatchObject({ basis: "current" });
    await book(3, day(-2), day(-2), [{ total: 300 }]);
    expect(await basis(3, p, day(-1), "05:00")).toMatchObject({ basis: "count" });
  });

  it("with the till on: today never counts against it, an empty opening day does, and an empty day proves nothing while they are not set", async () => {
    await setTills(db, [1]);
    const p = await delivered(1, day(-5));
    for (const n of [-5, -4, -2]) await sell(1, p, day(n), 1000);
    expect(await basis(1, p, day(-1), "12:00")).toMatchObject({ basis: "current", q: 37_000 });
    await setOpeningDays(db, 1, EVERY_DAY, day(-60));
    expect(await basis(1, p, day(-1), "12:00")).toMatchObject({ basis: "none" });
    await setOpeningDays(db, 1, EVERY_DAY.filter((w) => w !== weekdayOf(day(-3))), day(-60));
    expect(await basis(1, p, day(-1), "12:00")).toMatchObject({ basis: "current" });
    await setOpeningDays(db, 1, EVERY_DAY, day(-60));
    await db.query("select public.mark_shop_not_opened(1::smallint, $1, true)", [day(-3)]);
    expect(await basis(1, p, day(-1), "12:00")).toMatchObject({ basis: "current" });
  });

  it("gives the tablets, a transfer request and the messages the same answer, in the same words", async () => {
    await setTills(db, [3], false);
    await setOpeningDays(db, 3, EVERY_DAY, day(-60));
    const p = await delivered(3, day(-5));
    const seen = async (): Promise<ShownStock[]> => {
      const snapshot = InventorySnapshotSchema.parse(await value(db, "public.inventory_snapshot()"));
      const row = snapshot.rows.find((r) => r.shop_id === 3 && r.product_id === p)!;
      return [shownStock(row), shownProductStock(ProductStockSchema.parse(await value(db, "public.product_stock(3::smallint, $1)", [p])))];
    };
    expect((await seen()).map((s) => stockLabel(s, 10_000))).toEqual(["sin datos", "sin datos"]);
    await count(3, p, day(-2), 25_000);
    expect((await seen()).map((s) => stockLabel(s, 10_000, day(-1)))).toEqual(["2,5 cajas, contado ayer", "2,5 cajas, contado ayer"]);
    // Where it never arrived there is none, if the till is on; nobody knows, if a scale sells.
    for (const on of [false, true]) {
      await setTills(db, [2], on);
      expect(await value(db, "public.product_stock(2::smallint, $1)", [p])).toEqual({ basis: on ? "current" : "none", grams: 0 });
    }
  });
});

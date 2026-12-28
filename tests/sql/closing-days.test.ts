import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { loadDayClose } from "@/lib/day-close/data";
import { adviceFor } from "@/lib/forecast/advice";
import { readAdvice } from "@/lib/forecast/data";
import { loadPurchase } from "@/lib/purchase/data";
import { schemaScripts } from "../../scripts/lib/schema.mjs";
import { insertMovement, insertSale } from "../support/day-close-fixtures";
import { supabaseOver } from "../support/pglite-supabase";
import { createTestDb, migrationFiles, readSql, ROOT, rows, type Db } from "./helpers";

/**
 * Weekly closing days (migration 20261228100200): the database's own forecast figures and calendar
 * stay as they were, and the advice and the screens apply the days off: averages over the days each
 * shop opened, closures on days every shop takes off, and "closed" rather than "no data" on a
 * shop's day off.
 */

const NARANJA = "11111111-1111-4111-8111-111111111111";
const TOMATE = "22222222-2222-4222-8222-222222222222";

async function products(db: Db): Promise<void> {
  await db.query(
    `insert into public.products (id, name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active)
     values ($1, 'Naranja', 'Fruta', 10000, 2.00, true), ($2, 'Tomate', 'Hortaliza', 6000, 3.00, true)`,
    [NARANJA, TOMATE],
  );
}

const at = (day: string, hour = "12:00") => `${day}T${hour}:00+01:00`;

/** Days from `from` to `to`, inclusive. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

async function sell(db: Db, shop: number, day: string, grams: number, product = NARANJA): Promise<void> {
  await insertSale(db, { shop, at: at(day), items: [{ product, grams }] });
}

async function deliver(db: Db, shop: number, day: string, grams: number, product = NARANJA): Promise<void> {
  await insertMovement(db, { shop, product, grams, type: "unloading", at: at(day, "07:00") });
}

async function close(db: Db, shop: number, weekdays: number[]): Promise<void> {
  await db.query("select public.set_shop_closed_weekdays($1::smallint, $2::smallint[])", [shop, weekdays]);
}

/** What the 04:30 advice of `day` adds up of the oranges. */
async function advised(db: Db, day: string) {
  const { result, counted } = adviceFor(await readAdvice(supabaseOver(db), day, new Date(at(day, "04:30"))));
  const oranges = result.products.find((p) => p.product_id === NARANJA);
  return { shops: counted.map((s) => s.id), sold: oranges?.grams_sold_7d, days: oranges?.open_days_7d, stock: oranges?.current_stock_grams };
}

const sortBy = <T,>(list: T[], key: (item: T) => string) => [...list].sort((a, b) => key(a).localeCompare(key(b)));

/** The forecast figures and the calendar, for a few days around holidays and weekends. */
async function snapshot(db: Db) {
  const out: unknown[] = [];
  for (const day of ["2027-03-11", "2027-03-14", "2027-12-07", "2027-12-09", "2027-12-13"]) {
    out.push(sortBy(await rows<{ product_id: string }>(db, "select * from public.forecast_inputs($1)", [day]), (r) => r.product_id));
  }
  out.push(
    await rows(db, "select event_date::text, event_name, demand_multiplier, affected_categories, affected_product_ids, shops_closed from public.v_calendar_events order by 1, 2"),
  );
  return out;
}

async function history(db: Db): Promise<void> {
  await products(db);
  for (const shop of [1, 2, 3]) {
    await deliver(db, shop, "2027-03-01", 20_000 + shop * 1_000);
    await deliver(db, shop, "2027-11-29", 9_000, TOMATE);
  }
  for (const day of days("2027-03-04", "2027-03-13")) {
    await sell(db, 1, day, 1_000);
    if (day !== "2027-03-09") await sell(db, 2, day, 700);
  }
  for (const day of days("2027-12-01", "2027-12-12")) await sell(db, 3, day, 450, TOMATE);
}

describe("the forecast figures and the calendar", () => {
  it("are exactly those without the migration, whatever days off the shops have", async () => {
    const without = await PGlite.create();
    const withIt = await createTestDb();
    try {
      const stubs = schemaScripts(ROOT)[0];
      await without.exec(stubs.sql);
      // The files from 20261229 on build on it, so they are left out as well.
      const others = migrationFiles().filter((f) => !f.includes("closing_days") && f < "supabase/migrations/20261229");
      expect(others).toHaveLength(9);
      for (const file of others) await without.exec(readSql(file));
      await history(without);
      await history(withIt);

      const before = await snapshot(without);
      // Not an empty comparison: the forecast has both products, with sales, and there are closures.
      expect((before[0] as Array<{ grams_sold_7d: unknown }>).map((r) => Number(r.grams_sold_7d) > 0)).toEqual([true, false]);
      expect((before.at(-1) as Array<{ shops_closed: boolean }>).some((e) => e.shops_closed)).toBe(true);
      expect(await snapshot(withIt)).toEqual(before);
      for (const shop of [1, 2, 3]) await close(withIt, shop, [0]);
      expect(await snapshot(withIt)).toEqual(before);
    } finally {
      await without.close();
      await withIt.close();
    }
  });
});

describe("weekly closing days, set", () => {
  it("averages each shop over the days it opened and adds up the shops open on the day", async () => {
    const db = await createTestDb();
    try {
      await products(db);
      await db.query("update public.feature_settings set enabled = true where key = 'till'");
      await deliver(db, 1, "2027-02-04", 20_000);
      await deliver(db, 2, "2027-02-04", 20_000);
      await deliver(db, 3, "2027-02-04", 2_000);
      // Shop 1 takes Sunday (7 February) off; shop 2 opens every day. No holiday that week.
      for (const day of days("2027-02-04", "2027-02-13")) {
        if (day !== "2027-02-07") await sell(db, 1, day, 1_000);
        await sell(db, 2, day, 700);
      }
      // 7 × (6000 / 6 + 4900 / 7) = 7 × 1700: a day without tickets is no day to average, set or not. Shop 3 has none at all.
      const thursday = { shops: [1, 2], sold: 11_900, days: 7, stock: 11_000 + 13_000 };
      expect(await advised(db, "2027-02-11")).toEqual(thursday);
      // Sunday 14 February: nobody has said that shop 1 rests.
      expect(await advised(db, "2027-02-14")).toMatchObject({ shops: [1, 2] });

      await close(db, 1, [0]);
      await close(db, 2, []);
      await close(db, 3, []);
      expect(await advised(db, "2027-02-11")).toEqual(thursday);
      // Now only shop 2's sales and stock count.
      expect(await advised(db, "2027-02-14")).toEqual({ shops: [2], sold: 4_900, days: 7, stock: 13_000 });

      // A Sunday shop 1 did open counts as one of its days.
      await sell(db, 1, "2027-02-07", 500);
      expect(await advised(db, "2027-02-11")).toMatchObject({ sold: 11_400, days: 7 });
    } finally {
      await db.close();
    }
  });

  it("is a closure when every shop takes that weekday off, announced only on the day itself", async () => {
    const db = await createTestDb();
    try {
      await products(db);
      for (const day of days("2027-04-01", "2027-04-07")) {
        if (day === "2027-04-04") continue;
        await sell(db, 1, day, 1_000);
        await sell(db, 2, day, 700);
      }
      for (const shop of [1, 2, 3]) await close(db, shop, [0]);
      expect(await advised(db, "2027-04-08")).toMatchObject({ sold: 10_200, days: 6 });

      const client = supabaseOver(db);
      const advice = async (day: string) => adviceFor(await readAdvice(client, day, new Date(at(day, "04:30")))).result;
      expect((await advice("2027-04-11")).closed).toEqual({ event_name: "Cierre semanal" });
      expect(await advice("2027-04-10")).toMatchObject({ closed: null, closures: [] });

      // A holiday on a day off is listed once, as the holiday.
      const [holiday] = await rows<{ day: string }>(
        db,
        "select event_date::text as day from public.calendar_events where shops_closed and extract(dow from event_date) = 0 and event_date >= '2027-01-01' order by 1 limit 1",
      );
      expect(await rows(db, "select event_name from public.v_calendar_events where event_date = $1 and shops_closed", [holiday.day])).not.toContainEqual({
        event_name: "Cierre semanal",
      });
    } finally {
      await db.close();
    }
  });

  it("reads as closed, not as missing data, on the day close, the buying screen and the stock rule", async () => {
    const db = await createTestDb();
    try {
      await products(db);
      await deliver(db, 1, "2027-03-01", 20_000);
      await deliver(db, 2, "2027-03-01", 20_000);
      for (const day of days("2027-03-01", "2027-03-13")) {
        if (day !== "2027-03-07") await sell(db, 1, day, 1_000);
        await sell(db, 2, day, 700);
      }
      const client = supabaseOver(db);
      const before = await loadDayClose(client, "2027-03-07");
      expect(before.shops[0].state).toBe("missing");
      expect(before.closingDaysUnset).toBe(true);

      await close(db, 1, [0]);
      await close(db, 2, []);
      await close(db, 3, []);
      const sunday = await loadDayClose(client, "2027-03-07");
      expect(sunday.shops.map((s) => [s.state, s.closure])).toEqual([
        ["closed", "Cierre semanal"],
        ["detail", null],
        ["missing", null],
      ]);
      expect(sunday.closingDaysUnset).toBe(false);
      // Its day off is not a day without sales for the current-stock rule either.
      const monday = await loadDayClose(client, "2027-03-08");
      expect(monday.products.find((p) => p.id === NARANJA)?.stock[0]).toEqual({ opening: true, closing: true });

      const view = await loadPurchase(client, "2027-03-14", new Date(at("2027-03-13", "22:00")));
      expect(view.closed).toBeNull();
      expect(view.closedThatDay).toEqual(["Shop 1"]);
      // Shop 3 never wrote a sale down: its part is the usual order, and shop 2's week needs no adjusting.
      expect([view.counted, view.gaps.onUsual, view.adjusted]).toEqual([["Shop 2"], ["Shop 3"], false]);
      expect(view.missingSales.map((m) => m.shop)).not.toContain("Shop 1");
      expect(view.calendar.filter((c) => c.weekly)).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it("validates what it stores and answers only the service role", async () => {
    const db = await createTestDb();
    try {
      await expect(close(db, 1, [7])).rejects.toThrow("INVALID_PAYLOAD");
      await expect(close(db, 1, [0, 1, 2, 3, 4, 5, 6])).rejects.toThrow("INVALID_PAYLOAD");
      await expect(db.query("select public.set_shop_closed_weekdays(1::smallint, null)")).rejects.toThrow("INVALID_PAYLOAD");
      await expect(close(db, 9, [0])).rejects.toThrow("SHOP_NOT_FOUND");
      await close(db, 1, [1, 0, 1]);
      expect(await rows(db, "select closed_weekdays from public.shops order by id")).toEqual([
        { closed_weekdays: [0, 1] },
        { closed_weekdays: null },
        { closed_weekdays: null },
      ]);
      await expect(db.query("update public.shops set closed_weekdays = '{0,1,2,3,4,5,6}' where id = 2")).rejects.toThrow("shops_closed_weekdays_check");
      await db.exec("set role authenticated");
      await expect(close(db, 1, [0])).rejects.toThrow("permission denied");
      await db.exec("reset role");
    } finally {
      await db.close();
    }
  });
});

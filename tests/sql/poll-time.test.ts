import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, madridInstant, migrationFiles, readSql, recordSale, rows, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/**
 * Migration 20270102300000 makes the tills' poll faster and nothing else: over random weeks its functions answer word for word
 * as the ones they replace. The weeks have shops that were shut, on weekly days off, holidays and days marked by hand; tills
 * switched on and off; shops where nothing was ever delivered; totals of one day and of several, replaced and taken back;
 * restarts; the turn of the year and the change of the clocks.
 */

function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), chance: (p: number) => next() < p };
}

/** The text of a function as the last file before the new one wrote it. */
function before(name: string): string {
  const files = migrationFiles().filter((f) => f < "supabase/migrations/20270102300000").map((f) => readSql(f).replaceAll("\r\n", "\n"));
  const start = `create or replace function ${name}(`;
  const sql = files.findLast((s) => s.includes(start))!;
  const at = sql.lastIndexOf(start);
  return sql.slice(at, sql.indexOf("\n$$;\n", at) + 5);
}
const OLD = ["private.last_unrecorded_day", "private.closing_day", "private.closing_info", "private.shop_days"].map(before).join("\n");
const seen = { days: 0, none: 0, answers: 0, totals: 0, off: 0 };

async function weeks(db: PGlite, seed: number): Promise<void> {
  const r = prng(seed);
  const from = ["2026-12-14", "2026-10-12", "2027-03-15", "2026-12-26"][seed % 4];
  const clock = async (day: string, time: string) => setNow(db, await madridInstant(db, day, time));
  await clock(from, "05:00");
  // What an opening day is may be known from the start, from halfway, or never.
  for (const shop of [1, 2, 3]) if (r.chance(0.7)) await setOpeningDays(db, shop, r.chance(0.5) ? [1, 2, 3, 4, 5, 6] : [0, 1, 3, 4, 5, 6], addDays(from, r.int(-20, 10)));
  await setTills(db, r.chance(0.5) ? [1, 2] : [1]);
  const goods = [await createProduct(db, { name: "Tomate" }), await createProduct(db, { name: "Cola", category: "Envasados" })];
  await db.query("update public.products set units_per_case = 12, unit_price = 1.5 where id = $1", [goods[1]]);
  const stocked = [1, 2, 3].filter(() => r.chance(0.7));
  for (let d = 0; d < 24; d += 1) {
    const day = addDays(from, d);
    await clock(day, "08:00");
    for (const shop of stocked) {
      if (d === 0 || r.chance(0.1)) await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) values ($1, $2, 20000, 'unloading', gen_random_uuid())", [shop, goods[0]]);
      if (r.chance(0.1)) await db.query("insert into public.inventory_ledger (shop_id, product_id, units_delta, movement_type, reference_id) values ($1, $2, 12, 'unloading', gen_random_uuid())", [shop, goods[1]]);
    }
    if (r.chance(0.15)) {
      await db.query("select public.set_feature_settings($1::jsonb, coalesce((select max(id) from public.feature_setting_changes), 0)::int, 'owner')", [JSON.stringify([{ key: "till", shop_id: r.int(1, 3), enabled: r.chance(0.5) }])]);
      seen.off += 1;
    }
    if (r.chance(0.04)) await value(db, "public.restart_shop_stock($1::smallint)", [r.int(1, 3)]);
    if (r.chance(0.05)) await db.query("update public.shops set closed_weekdays = $2, closed_weekdays_since = coalesce(closed_weekdays_since, $3::date) where id = $1", [r.int(1, 3), [r.int(0, 6)], day]);
    for (const shop of [1, 2, 3]) {
      await clock(day, "12:00");
      if (r.chance(shop === 3 ? 0.1 : 0.75)) await recordSale(db, { shopId: shop, items: [{ product_id: goods[0], grams_sold: 500, price_per_kg: 2 }] });
      else if (r.chance(0.1)) await value(db, "public.mark_shop_not_opened($1::smallint, $2::date, true)", [shop, day]);
      await clock(day, "21:00");
      if (shop === 3 && r.chance(0.6)) {
        const [standing] = await rows<{ id: string }>(db, "select id from public.scale_bookings where shop_id = 3 and replaced_at is null and day_to = $1", [day]);
        const first = r.chance(0.2) ? addDays(day, -r.int(1, 4)) : day;
        const known = first === day && r.chance(0.3);
        // Refused where it would reach into another evening: then that day stays without one.
        await submitEntry(db, "scale_sales", 3, day, {
          day_from: first, ...(standing ? { replaces: standing.id } : {}),
          scales: [{ scale_no: 1, printed_total: 10 + d, was_reset: true, ...(known ? { products: { articles: 1, amount: 10 + d, rows: [{ product_id: goods[0], grams: 1000, amount: 10 + d }] } } : {}) }],
          answers: { skipped_day: "only_today", includes_previous: "only_today", much_higher: "yes", much_lower: "yes", repeat: "yes_today", mixed: "different_sales" },
        }, { actor: "owner" }).then(() => (seen.totals += 1), (e: { message: string }) => expect(e.message).toBe("INVALID_PAYLOAD"));
        if (r.chance(0.1)) await db.query("select public.void_scale_booking(id) from public.scale_bookings where replaced_at is null order by day_to desc limit 1");
      }
      if (r.chance(0.2)) await submitEntry(db, "counts", shop, day, { context: r.chance(0.7) ? "closing" : "anytime", items: [{ id: randomUUID(), product_id: goods[0], counted_at: await madridInstant(db, day, "20:59"), grams: r.int(0, 20) * 1000 }] }, { actor: "owner" });
      if (r.chance(0.3)) await submitEntry(db, "waste", shop, day, { product_id: goods[0], grams: 200, entry: "scale" }, { actor: "owner" });
    }
    if (d % 6 !== 5) continue;
    // In the night too: until 06:00 the evening is still the one before.
    for (const [at, time] of [[day, "21:20"], [addDays(day, 1), "00:30"], [addDays(day, 1), "05:59"], [addDays(day, 1), "10:00"]] as const) {
      await clock(at, time);
      const where = `seed ${seed}, ${at} ${time}`;
      const ask = async () => ({
        polls: await Promise.all([1, 2, 3].map((shop) => value(db, "public.till_snapshot($1::smallint)", [shop]))),
        evenings: [await value(db, "public.closing_overview($1)", [at]), await value(db, "public.closing_overview($1)", [addDays(at, -1)]), await value(db, "public.closing_info(3::smallint, $1)", [addDays(at, -3)])],
        currency: [await value(db, "public.stock_currency($1)", [at]), await value(db, "public.stock_currency($1)", [addDays(at, -7)])],
        buying: await value(db, "public.buying_inputs($1)", [addDays(at, 1)]),
        // Of a stretch, of one day, and of none.
        shops: await Promise.all([[-24, 3], [0, 0], [1, 0]].map(([a, b]) => value(db, "(select jsonb_agg(to_jsonb(d) order by d.day, d.shop_id) from private.shop_days($1::date, $2::date) d)", [addDays(at, a), addDays(at, b)]))),
        // Every stretch of days, backwards and empty ones too.
        days: await rows<{ day: string | null }>(db, `select s.id, x.a, x.b, private.last_unrecorded_day(s.id, $1::date - x.a, $1::date - x.b)::text as day
            from public.shops s, (select a.n, b.n from generate_series(-1, 48, 7) a (n), generate_series(-1, 43, 11) b (n) union select n, n + 1 from generate_series(0, 23) n) x (a, b) order by 1, 2, 3`, [at]),
        nothing: await value(db, "private.last_unrecorded_day(1::smallint, null, $1::date)", [at]),
      });
      const now = await ask();
      await db.exec("begin");
      await db.exec(OLD);
      const then = await ask();
      await db.exec("rollback");
      expect(now, where).toEqual(then);
      seen.answers += 1;
      seen.days += now.days.filter((x) => x.day !== null).length;
      seen.none += now.days.filter((x) => x.day === null).length;
    }
  }
}

describe("the faster poll", () => {
  it("answers as before, whatever happened in a shop", { timeout: 600_000 }, async () => {
    for (let seed = 1; seed <= 8; seed += 1) {
      const db = await createTestDb({ clock: true });
      try {
        await weeks(db, seed);
      } finally {
        await db.close();
      }
    }
    expect(seen.answers).toBe(8 * 4 * 4);
    for (const [what, least] of [["days", 800], ["none", 800], ["totals", 40], ["off", 20]] as const) expect([what, seen[what] > least]).toEqual([what, true]);
  });

  it("the old functions are really asked: they are not the new ones", () => {
    expect(OLD).toContain("while v_day >= p_from loop");
    expect(OLD).not.toContain("closing_day_with");
    expect(OLD).toContain("cross join generate_series(p_from::timestamp");
  });
});

import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { loadDayClose } from "@/lib/day-close/data";
import { dayVerdict } from "@/lib/day-close/words";
import { loadNightlyInputs } from "@/lib/reports/nightly-data";
import { addDays, madridToday } from "@/lib/time";
import { insertMovement, insertSale } from "../support/day-close-fixtures";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, rows, value } from "./helpers";

/**
 * Review finding 4: one opening day without tickets must not hide a shop's stock for good.
 * Rule 2.2 (features/architecture.md): an empty past day is a gap only when the shop's days off
 * were already set then, or its till was off (the scale was selling). "No abrió" removes it,
 * and a restart counts the shop's stock from nothing. Days are October and November 2026:
 * past, and before the holiday calendar starts.
 */

const FIRST = "2026-10-01";
/** The evening after the last sale: what the fixes are offered about. */
const NOW = new Date("2026-11-20T20:00:00+01:00");
const GAP = "2026-10-05";
const VIEWED = "2026-11-19";

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Three shops, a delivery each on 1 October, a ticket every day but shop 2 on 5 October. */
async function shops(tillOn = true): Promise<{ db: PGlite; product: string }> {
  const db = await createTestDb();
  // As an installation that was already selling: the till on, with no change to remember.
  await db.query("update public.feature_settings set enabled = $1 where key = 'till' and baseline", [tillOn]);
  const product = await createProduct(db, { name: "Naranja", pricePerKg: 2 });
  for (const shop of [1, 2, 3]) {
    await insertMovement(db, { shop, product, grams: 60_000, type: "unloading", at: `${FIRST}T07:00:00+02:00` });
  }
  for (const day of days(FIRST, VIEWED)) {
    for (const shop of [1, 2, 3]) {
      if (shop === 2 && day === GAP) continue;
      await insertSale(db, { shop, at: `${day}T12:00:00+02:00`, items: [{ product, grams: 100 }] });
    }
  }
  return { db, product };
}

const setDaysOff = async (db: PGlite, since: string) => db.query("update public.shops set closed_weekdays = '{}', closed_weekdays_since = $1 where id = 2", [since]);

async function shop2(db: PGlite, day = VIEWED, now = NOW) {
  const view = await loadDayClose(supabaseOver(db), day, { now });
  return { view, stock: view.products.find((p) => p.name === "Naranja")!.stock[1] };
}

describe("an empty day and rule 2.2", () => {
  it("hides nothing while the days off are not set and the till was on", { timeout: 120_000 }, async () => {
    const { db } = await shops();
    try {
      expect((await shop2(db)).stock).toEqual({ opening: true, closing: true });
      // Set now: the past stays quiet.
      await db.query("select public.set_shop_closed_weekdays(2::smallint, '{}'::smallint[])");
      expect((await shop2(db)).stock).toEqual({ opening: true, closing: true });
    } finally {
      await db.close();
    }
  });

  it("is a gap once the days off were known then, or when the till was off", { timeout: 120_000 }, async () => {
    const known = await shops();
    const off = await shops(false);
    try {
      await setDaysOff(known.db, FIRST);
      expect((await shop2(known.db)).stock).toEqual({ opening: false, closing: false });
      expect((await shop2(off.db)).stock).toEqual({ opening: false, closing: false });
    } finally {
      await known.db.close();
      await off.db.close();
    }
  });

  it("is put right by 'ese día no abrió', and only for a past day without tickets", { timeout: 120_000 }, async () => {
    const { db } = await shops();
    try {
      await setDaysOff(db, FIRST);
      const { view } = await shop2(db);
      expect(view.stockFixes).toEqual([{ shopIndex: 1, day: GAP, canMarkClosed: true }]);

      await db.query("select public.mark_shop_not_opened(2::smallint, $1, true)", [GAP]);
      expect((await shop2(db)).stock).toEqual({ opening: true, closing: true });
      expect((await shop2(db)).view.stockFixes).toEqual([]);
      expect((await loadDayClose(supabaseOver(db), GAP, { now: NOW })).shops[1]).toMatchObject({ state: "closed", closure: "No abrió" });

      await db.query("select public.mark_shop_not_opened(2::smallint, $1, false)", [GAP]);
      expect((await shop2(db)).stock).toEqual({ opening: false, closing: false });

      await expect(db.query("select public.mark_shop_not_opened(1::smallint, $1, true)", [GAP])).rejects.toThrow("DAY_HAS_TICKETS");
      await expect(db.query("select public.mark_shop_not_opened(2::smallint, $1, true)", [addDays(madridToday(), 1)])).rejects.toThrow("DAY_NOT_ALLOWED");
    } finally {
      await db.close();
    }
  });

  it("is put right by a restart, which counts the shop's stock from nothing and keeps the history", { timeout: 120_000 }, async () => {
    const { db, product } = await shops();
    try {
      await setDaysOff(db, FIRST);
      const before = await rows<{ n: number }>(db, "select count(*)::int as n from public.inventory_ledger");
      const done = await value<{ products: number; grams: number }>(db, "public.restart_shop_stock(2::smallint)");
      expect(done).toEqual({ products: 1, grams: 60_000 - 100 * (days(FIRST, VIEWED).length - 1) });
      expect(await rows(db, "select movement_type::text as kind, note, -grams_delta::int as grams from public.inventory_ledger where movement_type = 'count'")).toEqual([
        { kind: "count", note: "reinicio", grams: done.grams },
      ]);
      expect((await rows<{ n: number }>(db, "select count(*)::int as n from public.inventory_ledger"))[0].n).toBe(before[0].n + 1);
      expect(await value(db, "(select coalesce(sum(grams_delta), 0)::int from public.inventory_ledger where shop_id = 2 and product_id = $1)", [product])).toBe(0);

      // Today: what was there before the restart is not known, what is there now is (0).
      const today = madridToday();
      const { view, stock } = await shop2(db, today, new Date());
      expect(stock).toEqual({ opening: false, closing: true });
      expect(view.stockFixes).toEqual([]);
      const currency = await value<{ shops: Array<{ shop_id: number; restart_day: string | null }> }>(db, "public.stock_currency($1)", [today]);
      expect(currency.shops.map((s) => [s.shop_id, s.restart_day]).sort()).toEqual([[1, null], [2, today], [3, null]]);
      // Days before the restart keep what they said.
      expect((await shop2(db, VIEWED, new Date())).stock).toEqual({ opening: false, closing: false });
    } finally {
      await db.close();
    }
  });

  it("tells the closing message the same about a till switched on halfway through the day", { timeout: 120_000 }, async () => {
    const { db, product } = await shops();
    try {
      // Shop 2's till was off this morning and is on again since noon.
      const today = madridToday();
      await db.query(
        "insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_by, changed_at) values ('till', 2, false, true, 'owner', $1)",
        [`${today}T12:00:00+01:00`],
      );
      await insertSale(db, { shop: 1, at: `${today}T12:30:00+01:00`, items: [{ product, grams: 100 }] });
      const inputs = await loadNightlyInputs(supabaseOver(db), today);
      expect(inputs.partDayShops).toEqual([2]);
      // (Shop 3 has no ticket either: once the day is over nobody knows of it.)
      expect(inputs.unknownShops).toContain(2);
      expect(inputs.unknownShops).not.toContain(1);
      expect(inputs.noTillShops).toEqual([2]);
      expect(inputs.unknownStock).toEqual([{ shop_id: 2, product_id: product }]);
    } finally {
      await db.close();
    }
  });

  it("never lets the headline say it all adds up while one shop's stock is unknown", { timeout: 120_000 }, async () => {
    const { db } = await shops();
    try {
      await setDaysOff(db, FIRST);
      const { view } = await shop2(db);
      const { text, tone } = dayVerdict(view, "20:00");
      expect(text).not.toMatch(/^Cuadra al gramo/);
      expect(text).toContain("No se sabe el stock de");
      expect(tone).toBe("warn");
    } finally {
      await db.close();
    }
  });
});

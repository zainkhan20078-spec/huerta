import { describe, expect, it } from "vitest";
import { madridToday, addDays } from "@/lib/time";
import { setupTestDb } from "./helpers";

/** Decision 77: the seed never starts with stock below zero, on no day of the week it invents. */

describe("the stock of the seed", () => {
  const db = setupTestDb({ seed: true });

  it("is never below zero, at the start of the week or after any day of it", async () => {
    const today = madridToday();
    const { rows } = await db().query<{ h: { opening: Array<{ grams: number }>; days: Array<{ shop_id: number; product_id: string; day: string; net_grams: number }>; current: Array<{ grams: number }> } }>(
      "select public.stock_history($1::date, $2::date) as h",
      [addDays(today, -7), today],
    );
    const { opening, days, current } = rows[0].h;
    expect([...opening, ...current].filter((s) => s.grams < 0)).toEqual([]);

    const balance = new Map<string, number>((opening as Array<{ shop_id: number; product_id: string; grams: number }>).map((o) => [`${o.shop_id}:${o.product_id}`, o.grams]));
    const below: string[] = [];
    for (const d of [...days].sort((a, b) => a.day.localeCompare(b.day))) {
      const key = `${d.shop_id}:${d.product_id}`;
      const now = (balance.get(key) ?? 0) + d.net_grams;
      balance.set(key, now);
      if (now < 0) below.push(`${key} ${d.day} ${now}`);
    }
    expect(days.length).toBeGreaterThan(0);
    expect(below).toEqual([]);
  });
});

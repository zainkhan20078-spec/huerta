import { afterAll, describe, expect, it } from "vitest";
import { TIENDA_3_COUNTS } from "@/lib/public-demo/trade";
import { loadPurchase } from "@/lib/purchase/data";
import type { ServiceClient } from "@/lib/supabase/server";
import { addDays, madridToday } from "@/lib/time";
import { Browser, closeAll, open, sql } from "./harness";

/** What a visitor finds of "Qué queda" and "Compra", at several days of the year. Invented figures. */

afterAll(closeAll);

const MOMENTS = ["2026-12-29T15:00", "2027-01-23T11:00", "2027-03-03T19:00", "2027-07-07T12:00", "2027-11-24T12:00"];

describe("the counts and the order of the public demo", () => {
  it.each(MOMENTS)("tell one story at %s", async (moment) => {
    const now = new Date(`${moment}:00+01:00`);
    const shop = await open(now.getTime());
    const client = new Browser().client(shop) as unknown as ServiceClient;
    const view = await loadPurchase(client, addDays(madridToday(now), 1), now);

    // No best seller reads "Agotado 6 de 7 días" by the luck of a delivery.
    const best = await sql<{ name: string }>(shop, "select p.name from public.products p join demo.products d on d.product_id = p.id order by d.daily_grams desc limit 15");
    expect(view.rows.filter((r) => best.some((b) => b.name === r.name) && r.outOfStockDays > 4).map((r) => [r.name, r.outOfStockDays])).toEqual([]);

    // One count that cannot be right, in the shop that sells on the tablet.
    expect(view.oddCounts?.map((o) => [o.shop, o.product])).toEqual([["Tienda 2", "Tomate Daniela"]]);
    // Tienda 3's use by its counts is near what its customers take: between a tenth and as much as the two tills together.
    for (const row of view.rows) {
      const [count] = row.estimate?.counts ?? [];
      if (!count) continue;
      const [perDay, tills] = [count.grams / count.days, row.sold / row.openDays];
      expect([row.name, perDay > tills / 10, perDay < tills]).toEqual([row.name, true, true]);
    }
    expect(view.rows.filter((r) => r.estimate?.counts.length).map((r) => r.name).sort()).toEqual([...TIENDA_3_COUNTS].sort());

    // Ten opening days of counts, and no record below zero.
    const [{ days, below }] = await sql<{ days: number; below: number }>(
      shop,
      `select (select count(distinct closing_day)::int from public.stock_counts where shop_id = 3) as days,
              (select count(*)::int from (select sum(grams_delta) over (partition by shop_id, product_id order by created_at, id) as grams from public.inventory_ledger) x where grams < 0) as below`,
    );
    expect([days >= 9, below]).toEqual([true, 0]);
  });
});

import "server-only";
import { z } from "zod";
import type { ShopId } from "@/lib/contracts";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { addDays, madridParts, madridToday } from "@/lib/time";

/** A week covers every weekday once. Today is left out, so the list stays put all day. */
const DAYS = 7;
const PAGE = 1000;

const SalesSchema = z.array(z.object({ sale_items: z.array(z.object({ product_id: z.string() })) }));

/** The instant a Madrid day starts. */
function madridMidnight(isoDate: string): string {
  const utc = new Date(`${isoDate}T00:00:00Z`);
  const local = madridParts(utc);
  return new Date(utc.getTime() - (local.hour * 60 + local.minute) * 60_000).toISOString();
}

/** One product id per sale line the shop rang up in the last seven days. */
export async function loadSoldLines(db: ServiceClient, shopId: ShopId, now: Date): Promise<string[]> {
  const today = madridToday(now);
  const lines: string[] = [];
  for (let from = 0; ; from += PAGE) {
    const result = await db
      .from("sales")
      .select("sale_items(product_id)")
      .eq("shop_id", shopId)
      .gte("created_at", madridMidnight(addDays(today, -DAYS)))
      .lt("created_at", madridMidnight(today))
      .order("created_at")
      .order("id")
      .range(from, from + PAGE - 1);
    const sales = readRows("sales.popular", SalesSchema, result);
    for (const sale of sales) for (const item of sale.sale_items) lines.push(item.product_id);
    if (sales.length < PAGE) return lines;
  }
}

import { shortDay } from "@/lib/closing/closing-day";
import "server-only";
import { z } from "zod";
import { oddCountWords } from "@/lib/closing/count-words";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import type { AdviceInputs } from "@/lib/forecast/advice";
import { loadOddCounts } from "@/lib/reports/night-counts";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt } from "@/lib/supabase/values";
import { addDays, madridToday } from "@/lib/time";
import type { OddCountLine, PurchaseView } from "./types";

/** What the buying screen needs to take a count back: the ids, and the last evening's counts that cannot be right. */

const Rows = z.array(z.object({ id: DbId, shop_id: DbInt, product_id: DbId, closing_day: z.iso.date().nullable() }));
const COLUMNS = "id, shop_id, product_id, closing_day";

/** Count id -> every count of its shop, product and evening that stands: "Anular" takes back all the answers of an evening. */
async function idsWith(client: ServiceClient, ids: readonly string[]): Promise<Record<string, string[]>> {
  if (ids.length === 0) return {};
  const named = readRows("stock_counts.named", Rows, await client.from("stock_counts").select(COLUMNS).in("id", [...ids]));
  const days = [...new Set(named.flatMap((c) => (c.closing_day === null ? [] : [c.closing_day])))];
  const all =
    days.length === 0
      ? []
      : readRows("stock_counts.evenings", Rows, await client.from("stock_counts").select(COLUMNS).is("voided_at", null).in("closing_day", days).in("product_id", [...new Set(named.map((c) => c.product_id))]));
  return Object.fromEntries(
    named.map((c) => {
      const same = c.closing_day === null ? [] : all.filter((o) => o.shop_id === c.shop_id && o.product_id === c.product_id && o.closing_day === c.closing_day).map((o) => o.id);
      return [c.id, same.length > 0 ? same : [c.id]];
    }),
  );
}

/** The latest evening there can be: the one on which the shops were open, and not after today. */
function lastEvening({ day, now, calendar }: AdviceInputs): string {
  const before = addDays(day, -1);
  let evening = before < madridToday(now) ? before : madridToday(now);
  for (let i = 0; i < 7 && calendar.some((e) => e.shops_closed && e.event_date === evening); i += 1) evening = addDays(evening, -1);
  return evening;
}

/** A closing older than this says nothing of the order any more. */
const LOOK_BACK_DAYS = 6;

const Names = z.array(z.object({ id: DbId, name: z.string() }));

/** The last closing's counts that cannot be right, for the top of "Compra" and the 04:30 message. None while "Qué queda" is off. */
export async function loadOddLines(client: ServiceClient, read: AdviceInputs, overrides: readonly FeatureOverride[]): Promise<OddCountLine[]> {
  if (!isOn(overrides, "shelf_count")) return [];
  // Each shop's own last closing: during the day, and until a shop closes tonight, that is an earlier evening's.
  const latest = lastEvening(read);
  const closings = await Promise.all(
    read.shops.map(async (s) => {
      const found = await client.from("stock_counts").select(COLUMNS).eq("shop_id", s.id).is("voided_at", null).gte("closing_day", addDays(latest, -LOOK_BACK_DAYS)).lte("closing_day", latest).order("closing_day", { ascending: false }).limit(1);
      return { shop: s.id, evening: readRows("stock_counts.last", Rows, found)[0]?.closing_day ?? null };
    }),
  );
  const evenings = [...new Set(closings.flatMap((c) => (c.evening === null ? [] : [c.evening])))];
  const shops = read.shops.map((s) => ({ shop_id: s.id, till_on: !read.tillsOff.includes(s.id) })) as Parameters<typeof loadOddCounts>[2];
  const found = await Promise.all(
    evenings.map(async (evening) => {
      const theirs = (await loadOddCounts(client, evening, shops)).filter((c) => closings.some((x) => x.shop === c.shopId && x.evening === evening));
      if (theirs.length === 0) return { odd: [], rows: [] };
      return { odd: theirs.map((c) => ({ ...c, day: evening })), rows: readRows("stock_counts.odd", Rows, await client.from("stock_counts").select(COLUMNS).is("voided_at", null).eq("closing_day", evening)) };
    }),
  );
  const odd = found.flatMap((f) => f.odd);
  const rows = found.flatMap((f) => f.rows);
  if (odd.length === 0) return [];
  const names = new Map(readRows("products.odd", Names, await client.from("products").select("id, name").in("id", odd.map((c) => c.productId))).map((p) => [p.id, p.name]));
  return odd
    .map((c) => ({
      shop: read.shops.find((s) => s.id === c.shopId)?.name ?? "",
      product: names.get(c.productId) ?? "",
      words: oddCountWords(c),
      day: c.day,
      productId: c.productId,
      ids: rows.filter((r) => r.shop_id === c.shopId && r.product_id === c.productId).map((r) => r.id),
    }))
    .sort((a, b) => a.shop.localeCompare(b.shop, "es") || a.product.localeCompare(b.product, "es"));
}

/** "Tienda 2, Tomate Daniela, el domingo 27: han contado 0,000 kg y debía haber 40,000 kg." The day, because it is read on a later one. */
export const oddSentence = (line: OddCountLine) => `${line.shop}, ${line.product}, el ${shortDay(line.day)}: ${line.words}`;

export async function withCounts(client: ServiceClient, read: AdviceInputs, view: PurchaseView, overrides: readonly FeatureOverride[]): Promise<PurchaseView> {
  const oddCounts = (await loadOddLines(client, read, overrides)).map((line) => {
    const stock = view.rows.find((r) => r.id === line.productId)?.stockByShop[view.shops.findIndex((s) => s.name === line.shop)];
    return stock === undefined || stock === null ? line : { ...line, now: stock };
  });
  const estimates = view.rows.flatMap((r) => r.estimate?.counts.flatMap((c) => [c.first.id, c.last.id]) ?? []);
  return { ...view, ...(oddCounts.length > 0 && { oddCounts }), ...(estimates.length > 0 && { countIds: await idsWith(client, estimates) }) };
}

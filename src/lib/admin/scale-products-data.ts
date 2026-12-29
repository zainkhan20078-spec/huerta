import "server-only";
import { z } from "zod";
import type { Booked, BookedScale, FormProduct, ScaleCode } from "@/lib/closing/scale-products";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import type { ShopId } from "@/lib/contracts";
import { readRows, type DbResult } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import { toCents } from "@/lib/money";
import { formatTimeMadrid, madridToday } from "@/lib/time";

/**
 * What "Añadir productos" of one shop's day opens with: the total in force, its products or those of the total it
 * replaced, the shop's codes and the products with the price of that day.
 */

const PAGE = 1000;
/** private.day_over_at(): the price then is the day's; one published later that evening is tomorrow's. */
const DAY_OVER = "21:30";

/** Every row, past PostgREST's cap. */
async function readAll<S extends z.ZodType>(source: string, row: S, page: (from: number, to: number) => PromiseLike<DbResult>): Promise<z.output<S>[]> {
  const all: z.output<S>[] = [];
  for (let from = 0; ; from += PAGE) {
    const some = readRows(source, z.array(row), await page(from, from + PAGE - 1));
    all.push(...some);
    if (some.length < PAGE) return all;
  }
}

const BookingRow = z.object({ id: DbId, day_from: z.string(), day_to: z.string(), answers: z.record(z.string(), z.unknown()), replaced_at: z.string().nullable(), replaced_by: DbId.nullable() });
const ReportRow = z.object({
  id: DbId,
  booking_id: DbId,
  scale_no: DbInt,
  unused: z.boolean(),
  printed_total: DbNum.nullable(),
  was_reset: z.boolean().nullable(),
  deducts_day: z.string().nullable(),
  printed_articles: DbInt.nullable(),
  printed_grams: DbInt.nullable(),
  printed_amount: DbNum.nullable(),
  no_product_amount: DbNum.nullable(),
  returns_amount: DbNum.nullable(),
  discounts_amount: DbNum.nullable(),
});
const LineRow = z.object({
  report_id: DbId,
  code: z.string().nullable(),
  plu: z.string().nullable(),
  printed_name: z.string().nullable(),
  product_id: DbId.nullable(),
  operations: DbInt.nullable(),
  grams: DbInt.nullable(),
  units: DbInt.nullable(),
  amount: DbNum,
});
const ProductRow = z.object({ id: DbId, name: z.string(), sold_by: z.enum(["weight", "unit"]), category_bracket: z.string(), is_active: z.boolean() });
const PriceRow = z.object({ product_id: DbId, valid_from: z.string(), price_per_kg: DbNum.nullable(), unit_price: DbNum.nullable(), offer_units: DbInt.nullable(), offer_price: DbNum.nullable() });

export interface ListedProduct extends FormProduct {
  category: string;
}

export type ProductsDay =
  /** No total yet, or one that holds another day too, so its products cannot be told apart. */
  | { state: "no_total" | "two_days" }
  | {
      state: "ready";
      booked: Booked;
      /** Where the lines come from: `booked`, or the total it replaced. */
      source: Booked;
      codes: ScaleCode[];
      products: ListedProduct[];
      /** The total in force has lines already. */
      saved: boolean;
      /** The total was corrected and the lines went with the old one. */
      removed: boolean;
    };

export async function loadProductsDay(db: ServiceClient, shop: ShopId, day: string, switches: readonly FeatureOverride[]): Promise<ProductsDay> {
  const bookings = readRows("scale_bookings", z.array(BookingRow), await db.from("scale_bookings").select("id, day_from, day_to, answers, replaced_at, replaced_by").eq("shop_id", shop).gte("day_to", day).lte("day_from", day));
  const current = bookings.find((b) => b.replaced_at === null);
  if (!current) return { state: "no_total" };
  if (current.day_from !== day || current.day_to !== day) return { state: "two_days" };

  const reports = readRows(
    "scale_reports",
    z.array(ReportRow),
    await db
      .from("scale_reports")
      .select("id, booking_id, scale_no, unused, printed_total, was_reset, deducts_day, printed_articles, printed_grams, printed_amount, no_product_amount, returns_amount, discounts_amount")
      .in("booking_id", bookings.map((b) => b.id))
      .order("scale_no"),
  );
  if (reports.some((r) => r.booking_id === current.id && r.deducts_day !== null)) return { state: "two_days" };
  const withLines = reports.filter((r) => r.printed_amount !== null).map((r) => r.id);
  const lines = withLines.length === 0 ? [] : await readAll("scale_report_rows", LineRow, (from, to) => db.from("scale_report_rows").select("report_id, code, plu, printed_name, product_id, operations, grams, units, amount").in("report_id", withLines).order("report_id").order("line_no").range(from, to));

  const bookedOf = (booking: (typeof bookings)[number]): Booked => ({
    id: booking.id,
    day,
    answers: booking.answers,
    scales: reports
      .filter((r) => r.booking_id === booking.id)
      .map(
        (r): BookedScale => ({
          no: r.scale_no,
          total: r.printed_total,
          unused: r.unused,
          wasReset: r.was_reset,
          deducts: r.deducts_day !== null,
          printed: r.printed_amount === null ? null : { articles: r.printed_articles ?? 0, grams: r.printed_grams, amount: r.printed_amount, noProduct: r.no_product_amount, returns: r.returns_amount, discounts: r.discounts_amount },
          rows: lines.filter((l) => l.report_id === r.id).map((l) => ({ code: l.code, plu: l.plu, name: l.printed_name, product: l.product_id, operations: l.operations, grams: l.grams, units: l.units, amount: l.amount })),
        }),
      ),
  });
  const booked = bookedOf(current);
  const hasLines = (b: Booked) => b.scales.some((s) => s.printed !== null);
  // Back along the totals this one has replaced, to the last one with lines.
  let source = booked;
  for (let at = current; !hasLines(source); ) {
    const before = bookings.find((b) => b.replaced_by === at.id);
    if (!before) break;
    at = before;
    source = bookedOf(before);
  }

  const codes = readRows("scale_codes", z.array(z.object({ code: z.string(), product_id: DbId })), await db.from("scale_codes").select("code, product_id").eq("shop_id", shop));
  const all = await readAll("products", ProductRow, (from, to) => db.from("products").select("id, name, sold_by, category_bracket, is_active").order("name").order("id").range(from, to));
  const used = new Set([...codes.map((c) => c.product_id), ...source.scales.flatMap((s) => s.rows.flatMap((r) => (r.product ? [r.product] : [])))]);
  const offered = all.filter((p) => p.is_active || used.has(p.id));

  const prices = await readAll("product_prices", PriceRow, (from, to) => db.from("product_prices").select("product_id, valid_from, price_per_kg, unit_price, offer_units, offer_price").order("valid_from", { ascending: false }).order("id", { ascending: false }).range(from, to));
  const inForce = new Map<string, z.output<typeof PriceRow>>();
  for (const price of prices) {
    const on = madridToday(new Date(price.valid_from));
    if (!inForce.has(price.product_id) && (on < day || (on === day && formatTimeMadrid(price.valid_from) <= DAY_OVER))) inForce.set(price.product_id, price);
  }
  const offers = isOn(switches, "offers");
  const products = offered.map((p): ListedProduct => {
    const price = inForce.get(p.id);
    const each = price?.price_per_kg ?? price?.unit_price ?? null;
    return {
      id: p.id,
      name: p.name,
      category: p.category_bracket,
      unit: p.sold_by === "unit",
      priceCents: each === null ? null : toCents(each),
      offer: offers && price?.offer_units && price.offer_price !== null ? { units: price.offer_units, price: price.offer_price } : null,
    };
  });

  return { state: "ready", booked, source, codes: codes.map((c) => ({ code: c.code, product: c.product_id })), products, saved: hasLines(booked), removed: !hasLines(booked) && hasLines(source) };
}

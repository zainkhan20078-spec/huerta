import { sumEur, toCents } from "@/lib/money";
import { mostThereCanBe, type StockRow } from "@/lib/stock";
import { addDays, daysBetween } from "@/lib/time";
import type { Question, TillEventPayload } from "./events";
import type { ClosingInfo, ScaleTotal } from "./types";

/**
 * What the tablet asks before it queues an entry, while the person is still there. The server
 * applies the same rules when the entry arrives (private.apply_*). Of a scale total it asks again
 * what was not answered. Waste and counts it never holds back: it stores them and marks the odd
 * ones (doubtful), and the owner reads "Sin confirmar". tests/fixtures/question-cases.ts holds
 * the cases both must agree on.
 *
 * Each function returns the first question still open, or null. Put the answer into the
 * payload's `answers` and ask again. The tablet may ask once more than the server (it cannot
 * tell a product never recorded from one that ran out), never less but for a second count of the same evening. No question ever says what
 * the record holds. Pure and client-safe.
 */

export interface StockContext {
  /** The product's row for this shop, as the poll gave it. */
  row: StockRow | undefined;
  /** Grams of a crate, or units of a case. */
  caseSize: number;
}

export interface CountContext extends StockContext {
  /** On the shelf but not priced yet, so not in the stock (ClosingInfo.waiting). */
  waiting?: number;
  /** ClosingInfo.counted_before. A first count is an opening balance: the shelf may hold what nobody ever recorded. */
  countedBefore: boolean;
  /** Whether the shop sells on the tablet. */
  tillOn: boolean;
  /**
   * The product was counted for this closing already, so `row` holds that answer and not what there was before it. Then the
   * tablet cannot judge and does not ask; the server does, without this evening's counts.
   */
  countedTonight?: boolean;
}

/** "¿Seguro?": more than half a crate above what there is, or more than 2 crates where nobody knows how much there is. */
export function wasteQuestion(amount: number, { row, caseSize }: StockContext): Question | null {
  const known = row !== undefined && row.basis === undefined;
  const most = known ? Math.max(mostThereCanBe(row), 0) + caseSize / 2 : 2 * caseSize;
  return amount > most ? { question: "over_stock", data: {} } : null;
}

/**
 * Whether the tablet asks "¿Seguro?" before it stores waste: the question above, and also kilos typed above one crate,
 * whatever there is (30 typed for 3). The server marks nothing for the second: the tablet alone asks it.
 */
export function asksAboutWaste(grams: number, entry: TillEventPayload<"waste">["entry"], stock: StockContext): boolean {
  return (entry === "typed" && grams > stock.caseSize) || wasteQuestion(grams, stock) !== null;
}

/**
 * "¿Seguro?" for a count (private.count_is_odd). Where a scale sells, only more than can be there is
 * odd: "Nada" is an honest answer. With the till on and the stock known: off by more than one crate
 * and more than half. With the till on and not known: also "Nada" although two crates or more can be left.
 */
export function countQuestion(amount: number, { row, caseSize, waiting = 0, countedBefore, tillOn, countedTonight = false }: CountContext): Question | null {
  if (countedTonight) return null;
  const most = (row === undefined ? 0 : mostThereCanBe(row)) + waiting;
  const known = row !== undefined && row.basis === undefined;
  const ceiling = Math.max(most, 0) + (countedBefore ? caseSize / 4 : 10 * caseSize);
  const off = Math.abs(amount - most);
  const odd =
    !tillOn || !known
      ? amount > ceiling || (tillOn && amount === 0 && most >= 2 * caseSize)
      : amount > most && !countedBefore
        ? amount > ceiling
        : off > caseSize && off * 2 > Math.abs(most);
  return odd ? { question: "far_off", data: { nothing: amount === 0 } } : null;
}

type ScaleSales = TillEventPayload<"scale_sales">;
type ScaleInUse = Extract<ScaleSales["scales"][number], { printed_total: number }>;

interface Booking {
  day: string;
  dayFrom: string;
  /** One row per scale. */
  scales: ScaleTotal[];
  /** null when no scale was used. */
  takings: number | null;
}

function bookingsOf(totals: readonly ScaleTotal[]): Booking[] {
  const byDay = new Map<string, ScaleTotal[]>();
  for (const t of totals) byDay.set(t.day, [...(byDay.get(t.day) ?? []), t]);
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, scales]) => {
      const known = scales.flatMap((s) => (s.takings === null ? [] : [s.takings]));
      return { day, dayFrom: scales[0].day_from, scales, takings: known.length === 0 ? null : sumEur(known) };
    });
}

const inUse = (scale: ScaleSales["scales"][number]): scale is ScaleInUse => "printed_total" in scale;

/** The takings of the closing being typed: the printed totals less what they still held. */
export function takingsOf(payload: ScaleSales, info: Pick<ClosingInfo, "scale_totals">): number {
  return sumEur(payload.scales.filter(inUse).map((s) => s.printed_total - (s.deducts === true ? (previousOf(s.scale_no, payload.day_from, info)?.printed_total ?? 0) : 0)));
}

/** The last total of that scale before `day`. */
function previousOf(scaleNo: number, day: string, info: Pick<ClosingInfo, "scale_totals">): ScaleTotal | undefined {
  return info.scale_totals.filter((t) => t.scale_no === scaleNo && !t.unused && t.day < day).sort((a, b) => b.day.localeCompare(a.day))[0];
}

/**
 * The first question about a scale total, in the server's order. `day` is the entry's day.
 * A day on which the tablet sold is refused to staff outright (DAY_HAS_TICKETS): the screen does
 * not offer this step then.
 */
export function scaleQuestion(payload: ScaleSales, day: string, info: Pick<ClosingInfo, "today" | "previous_day" | "days" | "days_without_total" | "scale_totals">): Question | null {
  const answers = payload.answers ?? {};
  const covered = info.days.filter((d) => d.day >= payload.day_from && d.day <= day);
  if (covered.some((d) => d.tickets.count > 0) && answers.mixed === undefined) return { question: "mixed", data: { day } };

  const booked = covered.find((d) => d.booking !== null)?.booking;
  if (booked && payload.replaces !== booked.id) return { question: "replace", data: { booking_id: booked.id, takings: booked.takings } };

  // The closing being replaced does not count as an earlier one.
  const earlier = bookingsOf(info.scale_totals.filter((t) => t.day < payload.day_from));
  const last = earlier.at(0);
  const oneDay = payload.day_from === day;
  if (last && oneDay && answers.skipped_day === undefined) {
    // Where nobody has said when the shop opens, only the day before today can be told.
    const sold = info.days.some((d) => d.day === info.previous_day && d.tickets.count > 0);
    const without = info.days_without_total ?? (day === info.today && !sold ? [info.previous_day] : []);
    const skipped = without.filter((d) => d > last.day && d < payload.day_from);
    if (skipped.length > 0) return { question: "skipped_day", data: { day: skipped[0], days: skipped } };
  }

  const used = payload.scales.filter(inUse);
  for (const [i, scale] of used.entries()) {
    const previous = previousOf(scale.scale_no, payload.day_from, info);
    // Answered about an older total, and the last one, which came in since, was cleared.
    const stale = scale.deducts === true && scale.deducts_day !== undefined && previous !== undefined && scale.deducts_day < previous.day && previous.was_reset !== false;
    if (previous && ((previous.was_reset === false && scale.deducts === undefined) || stale)) {
      const left = toCents(scale.printed_total) - toCents(previous.printed_total ?? 0);
      return {
        question: "not_reset",
        data: { scale_no: scale.scale_no, day: previous.day, previous_total: previous.printed_total, printed_total: scale.printed_total, today: left >= 0 ? left / 100 : null },
      };
    }
    if (scale.printed_total > 0 && answers.repeat === undefined) {
      const same = (total: number | null) => total !== null && toCents(total) === toCents(scale.printed_total);
      const tonight = used.slice(0, i).find((s) => same(s.printed_total));
      const before = info.scale_totals.filter((t) => t.day >= addDays(day, -7) && t.day < payload.day_from && same(t.printed_total)).sort((a, b) => b.day.localeCompare(a.day))[0];
      const twin = tonight ? { day, scale_no: tonight.scale_no } : before;
      if (twin) return { question: "repeat", data: { scale_no: scale.scale_no, total: scale.printed_total, same_as_day: twin.day, same_as_scale: twin.scale_no } };
    }
    const rest = scale.products && restOf(scale.products, scale.printed_total);
    if (rest && (rest.amount !== 0 || rest.grams !== 0 || rest.takings !== 0) && answers.unexplained === undefined) {
      return { question: "unexplained", data: { scale_no: scale.scale_no, amount: rest.amount, grams: rest.grams, takings: rest.takings } };
    }
  }

  const named = new Set(payload.scales.map((s) => s.scale_no));
  // Used last time, or in the closing this one takes the place of.
  const known = [...(last?.scales ?? []), ...(booked?.scales ?? [])].map((s) => s.scale_no);
  const gone = known.sort((a, b) => a - b).find((n) => !named.has(n));
  if (gone !== undefined && answers.scale_missing === undefined) return { question: "scale_missing", data: { scale_no: gone } };

  const takings = toCents(takingsOf(payload, info));
  const singleDays = earlier.filter((b) => b.dayFrom === b.day).map((b) => toCents(b.takings ?? 0)).filter((cents) => cents > 0);
  const lastTakings = last && last.dayFrom === last.day ? toCents(last.takings ?? 0) : 0;
  const deducting = used.some((s) => s.deducts === true);
  if (oneDay && !deducting && answers.includes_previous === undefined && lastTakings > 0 && 2 * takings >= 3 * lastTakings) {
    return { question: "includes_previous", data: { last_day: last?.day, last_takings: lastTakings / 100, takings: takings / 100 } };
  }
  // A digit too many or too few, for each day covered. A day that took nothing says nothing.
  const [highest, lowest] = [Math.max(...singleDays), Math.min(...singleDays)];
  const covering = daysBetween(payload.day_from, day) + 1;
  if (singleDays.length >= 3 && takings > 2 * highest * covering && answers.much_higher === undefined) {
    return { question: "much_higher", data: { takings: takings / 100, highest: highest / 100 } };
  }
  if (singleDays.length >= 3 && takings > 0 && 2 * takings < lowest && answers.much_lower === undefined) {
    return { question: "much_lower", data: { takings: takings / 100, lowest: lowest / 100 } };
  }

  // An evening typed after a later one. A scale that was not cleared still holds it in the later paper; if that one took
  // nothing off, only a person knows.
  for (const scale of used.filter((s) => !s.was_reset).sort((a, b) => a.scale_no - b.scale_no)) {
    const later = info.scale_totals.filter((t) => t.scale_no === scale.scale_no && !t.unused && t.day_from > day).sort((a, b) => a.day.localeCompare(b.day))[0];
    if (!later || later.takings === null || later.printed_total === null || answers.later_total !== undefined) continue;
    if (toCents(later.takings) === toCents(later.printed_total) && later.printed_total >= scale.printed_total) {
      return { question: "later_total", data: { scale_no: scale.scale_no, day, total: scale.printed_total, later_day: later.day, later_total: later.printed_total } };
    }
  }
  return null;
}

type ScaleProducts = NonNullable<ScaleInUse["products"]>;

/**
 * What the rows still miss of the printed totals: "Faltan 3 artículos, 1,240 kg y 4,35 €". `takings`: what they and the money
 * without a product, less returns and discounts, miss of the total of that scale (printed_total).
 */
export function restOf(products: ScaleProducts, printedTotal: number): { articles: number; amount: number; grams: number; takings: number } {
  const rows = products.rows.reduce((sum, r) => sum + toCents(r.amount), 0);
  const amount = toCents(products.amount) - rows;
  const takings = toCents(printedTotal) - (rows + toCents(products.no_product ?? 0) - toCents(products.returns ?? 0) - toCents(products.discounts ?? 0));
  const grams = products.grams === undefined ? 0 : products.grams - products.rows.reduce((sum, r) => sum + (r.grams ?? 0), 0);
  return { articles: products.articles - products.rows.length, amount: amount / 100, grams, takings: takings / 100 };
}

/**
 * Why these rows cannot be booked, or null: every article must be there, and at most 1 % of the
 * amount, of the takings and of the weight may be missing (SCALE_TOTALS_MISMATCH on the server).
 */
export function productsProblem(products: ScaleProducts, printedTotal: number): "articles" | "amount" | "weight" | null {
  const rest = restOf(products, printedTotal);
  if (rest.articles !== 0) return "articles";
  if (Math.abs(toCents(rest.amount)) * 100 > toCents(products.amount)) return "amount";
  if (Math.abs(toCents(rest.takings)) * 100 > toCents(printedTotal)) return "amount";
  if (products.grams !== undefined && Math.abs(rest.grams) * 100 > products.grams) return "weight";
  return null;
}

/**
 * Whether this entry makes its day known product by product (`has_products` of the booking): every scale that was used has its
 * products, and at most a tenth of its money has none: sold without an article, or on a code nobody knows. Otherwise the rows are kept, and the day stays a total.
 */
export function knowsProducts(payload: ScaleSales): boolean {
  const used = payload.scales.filter(inUse);
  return used.length > 0 && used.every(({ products, printed_total }) => {
    if (products === undefined) return false;
    const unknown = products.rows.reduce((sum, r) => (r.product_id === undefined ? sum + toCents(r.amount) : sum), toCents(products.no_product ?? 0));
    return unknown * 10 <= toCents(printed_total);
  });
}

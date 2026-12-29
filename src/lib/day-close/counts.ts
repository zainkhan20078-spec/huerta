import { kg } from "@/lib/admin/figures";
import { shortDay } from "@/lib/closing/closing-day";
import { oddCountWords, unpricedWords } from "@/lib/closing/count-words";
import { markOf, type MarkWords } from "@/lib/closing/mark";
import type { DayCount } from "@/lib/closing/types";
import { CRATE_WORDS, formatCount, UNIT_WORDS } from "@/lib/money";
import { allProducts } from "./view";
import { quartersText } from "@/lib/stock";
import { formatTimeMadrid, madridToday, sayWhen } from "@/lib/time";
import type { ReviewItem } from "./review";
import type { DayCloseProduct, DayCloseView } from "./types";

/**
 * "Recuento": the differences the counts of one day made, one line per shop and product, for the owner. The lines
 * of a shop add up to the "Recuento" term of its sum, to the gram. Everything is worked out at every look. Pure. (H)
 */

/** Rows in sight; the others are one tap away. */
export const COUNTS_SHOWN = 10;

export interface CountLine {
  key: string;
  shopIndex: number;
  shopName: string;
  productId: string;
  product: string;
  /** Counted in units, and then every figure of the line is in units. */
  byUnit?: true;
  /** Grams counted: of the last count that stands, or of the last one taken back. */
  counted: number;
  /** "nada", "½ caja"; null = typed in kilos. */
  words: string | null;
  /** What the record held, with the crates that had no price yet: they were on the shelf. null = not known. */
  record: number | null;
  /** "con 3 cajas sin publicar"; null = the record holds none. */
  unpriced: string | null;
  /** Counted less recorded, of every count of the evening that stands; null = not known. */
  difference: number | null;
  mark: MarkWords | null;
  first: boolean;
  /** What the opened row says. */
  detail: string[];
  /** Empty: every answer is taken back. */
  undoIds: string[];
  undone: string | null;
  question: string;
  /** What becomes of the stock. */
  becomes: string;
  /** Kept out of sight at first: within a quarter crate, or nothing to say of it. */
  folded: boolean;
}

/** A movement of the day's "Recuento" that no count of the day explains. */
export interface CountCorrection {
  key: string;
  title: string;
  reason: string;
  grams: number;
  byUnit?: true;
}

export interface CountListView {
  top: CountLine[];
  rest: CountLine[];
  corrections: CountCorrection[];
  /** "Contados 8 productos en la Tienda 1 y 6 en la 2; de los demás habla el registro." */
  summary: string;
}

const inShop = (name: string) => (name.startsWith("Tienda ") ? `la ${name}` : name);
const amountWords = (c: Pick<DayCount, "grams" | "quarters">): string | null => (c.grams === 0 ? "nada" : c.quarters ? quartersText(c.quarters) : null);
/** "1½ cajas" or "8,350 kg" */
const said = (c: Pick<DayCount, "grams" | "quarters">): string => amountWords(c) ?? `${kg(c.grams ?? 0)} kg`;
/** "29 uds" or "12,000 kg": a figure as its product is counted. */
export const countFigure = (amount: number, byUnit: boolean): string => (byUnit ? formatCount(amount, UNIT_WORDS) : `${kg(amount)} kg`);
const byTime = (a: DayCount, b: DayCount) => Date.parse(a.counted_at) - Date.parse(b.counted_at);

/** The counts of the day's view, by shop and product, oldest first. A count by unit has its units where the grams stand. */
function grouped(view: DayCloseView, counts: readonly DayCount[]): Array<{ shopIndex: number; product: DayCloseProduct | undefined; all: DayCount[] }> {
  const groups = new Map<string, DayCount[]>();
  for (const given of counts) {
    const c = given.grams === null && given.units != null ? { ...given, grams: given.units } : given;
    if (c.day !== view.day || c.grams === null) continue;
    const key = `${c.shop_id}:${c.product_id}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()].flatMap((all) => {
    const shopIndex = view.shops.findIndex((s) => s.id === all[0].shop_id);
    return shopIndex < 0 ? [] : [{ shopIndex, product: allProducts(view).find((p) => p.id === all[0].product_id), all: [...all].sort(byTime) }];
  });
}

/**
 * The difference and what the record held, of the counts that stand. Crates that were there without a price are
 * part of what there should have been, here as in the warning and in "Compra"; the ledger gets them when they are
 * priced, so until then the list shows them on a line of their own (correctionsOf).
 */
function differenceOf(standing: readonly DayCount[]): { difference: number | null; record: number | null; unpriced: number } {
  const last = standing.at(-1);
  if (!last || standing.some((c) => c.difference === null)) return { difference: null, record: null, unpriced: 0 };
  // Each count says what it moved from where the one before left it: together, what the evening moved.
  const moved = standing.reduce((sum, c) => sum + (c.difference ?? 0), 0);
  const ledger = (last.grams ?? 0) - moved;
  const unpriced = Math.max(0, last.most - ledger);
  return { difference: moved - unpriced, record: ledger + unpriced, unpriced };
}

export function countList(view: DayCloseView, counts: readonly DayCount[], nameOf: (productId: string) => string, today: string = madridToday()): CountListView | null {
  const groups = grouped(view, counts);
  const lines = groups.map(({ shopIndex, product, all }): CountLine => {
    const shop = view.shops[shopIndex];
    const standing = all.filter((c) => c.voided_at === null);
    const last = standing.at(-1) ?? all[all.length - 1];
    const { difference, record, unpriced: waiting } = differenceOf(standing);
    const name = product?.name ?? nameOf(last.product_id);
    const crate = product?.crateSize ?? null;
    const unpublished = product?.unpublishedCrates[shopIndex] ?? 0;
    const counted = last.grams ?? 0;
    const unpriced = unpricedWords({ grams: waiting, crates: unpublished });
    const at = formatTimeMadrid(last.counted_at);
    const mark = standing.length > 0 ? markOf(last) : null;
    const byUnit = last.units != null;
    const words = (c: DayCount) => (c.units != null ? (c.units === 0 ? "nada" : countFigure(c.units, true)) : said(c));
    const detail = [
      `Contado a las ${at}, ${byUnit ? "en unidades" : last.quarters === null ? "en kilos" : "por cajas"}.`,
      ...(last.late ? [`Llegó el ${shortDay(madridToday(new Date(last.received_at)))}.`] : []),
      ...all.filter((c) => c !== last).map((c) => `Antes, a las ${formatTimeMadrid(c.counted_at)}: ${words(c)}${c.voided_at === null ? "" : ", anulado"}.`),
      ...(difference === null && standing.length > 0 ? [`${shop.name}: contado ${countFigure(counted, byUnit)} a las ${at}.`] : []),
      // Where no record is shown, the crates are still worth knowing of.
      ...(unpublished > 0 && unpriced === null ? [`Hay ${formatCount(unpublished, CRATE_WORDS)} sin publicar.`] : []),
    ];
    return {
      key: `${shop.id}:${last.product_id}`,
      shopIndex,
      shopName: shop.name,
      productId: last.product_id,
      product: name,
      counted,
      ...(byUnit && { byUnit: true as const }),
      words: byUnit ? (counted === 0 ? "nada" : null) : amountWords(last),
      record,
      unpriced,
      difference,
      mark,
      first: (standing[0] ?? all[0]).first,
      detail,
      undoIds: standing.map((c) => c.count_id),
      undone: standing.length > 0 ? null : `Anulado ${sayWhen(last.voided_at ?? last.counted_at, today)}`,
      question: `¿Anular el recuento de ${name} en ${inShop(shop.name)}?`,
      becomes:
        record === null
          ? "El stock vuelve a quedar sin datos."
          : `El stock vuelve a ${countFigure(record, byUnit)}, lo que dice el registro. Si se ha contado otra vez después, vale lo contado después.`,
      folded: mark === null && standing.length > 0 && (difference === null || Math.abs(difference) <= (crate ?? 0) / 4),
    };
  });

  /** Worst first, in crates; taken back and unknown go last. */
  // A unit weighs as a twelfth of a crate here: only to put the worst first.
  const crates = (l: CountLine) => Math.abs(l.difference ?? 0) / (l.byUnit ? 12 : (view.products.find((p) => p.id === l.productId)?.crateSize ?? 1000));
  const rank = (l: CountLine) => (l.undone !== null ? 3 : l.mark !== null ? 0 : l.difference === null ? 2 : 1);
  const sorted = [...lines].sort((a, b) => rank(a) - rank(b) || crates(b) - crates(a) || a.product.localeCompare(b.product, "es") || a.shopIndex - b.shopIndex);
  const open = sorted.filter((l) => !l.folded);
  const top = open.slice(0, COUNTS_SHOWN);
  const corrections = correctionsOf(view, lines);
  if (lines.length === 0 && corrections.length === 0) return null;
  return { top, rest: [...open.slice(COUNTS_SHOWN), ...sorted.filter((l) => l.folded)], corrections, summary: summaryOf(view, lines) };
}

/**
 * What the sum's "Recuento" holds beyond the day's counts: a delivery priced after the shelf had been counted with
 * it, or a stock that started from zero. Without its own line the list would not add up.
 */
function correctionsOf(view: DayCloseView, lines: readonly CountLine[]): CountCorrection[] {
  return allProducts(view).flatMap((p) =>
    p.shops.flatMap((f, i) => {
      const line = lines.find((l) => l.shopIndex === i && l.productId === p.id);
      // Where nobody knows what the record should hold, what a count moved corrects nothing: its line says "s/d".
      if (line && line.undone === null && line.difference === null && !view.shops[i].restarted) return [];
      const grams = (f.other.count ?? 0) - (line?.difference ?? 0);
      if (grams === 0) return [];
      const reason = view.shops[i].restarted
        ? "El stock de la tienda empezó de cero."
        : grams > 0 && line?.unpriced
          ? "Cajas sin publicar: entran en el registro al ponerles precio."
          : "Ya estaba contado: lo apuntado después no lo suma dos veces.";
      return [{ key: `${view.shops[i].id}:${p.id}`, title: `${p.name}, ${view.shops[i].name}`, reason, grams, ...(p.unit === "unit" && { byUnit: true as const }) }];
    }),
  );
}

function summaryOf(view: DayCloseView, lines: readonly CountLine[]): string {
  const shops = view.shops.flatMap((s, i) => {
    const n = lines.filter((l) => l.shopIndex === i && l.undone === null).length;
    return n === 0 ? [] : [{ name: s.name, n }];
  });
  if (shops.length === 0) return "No queda ningún recuento en pie.";
  const number = (name: string) => /^Tienda (\d+)$/.exec(name)?.[1];
  const parts = shops.map((s, i) => {
    const where = i > 0 && number(s.name) !== undefined ? `la ${number(s.name)}` : inShop(s.name);
    return i === 0 ? `Contados ${formatCount(s.n, { one: "producto", other: "productos" })} en ${where}` : `${s.n} en ${where}`;
  });
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;
  return `${text}; de los demás habla el registro.`;
}

/** The odd counts in "Por revisar", after what does not add up. Not the late ones: what they say may be right. */
export function oddCountItems(view: DayCloseView, counts: readonly DayCount[], tillOn: (shopId: number) => boolean, nameOf: (productId: string) => string): ReviewItem[] {
  return grouped(view, counts).flatMap(({ shopIndex, product, all }) => {
    const last = all.filter((c) => c.voided_at === null).at(-1);
    if (!last || !last.doubtful || last.late) return [];
    const sells = tillOn(last.shop_id);
    const ledger = last.difference === null ? last.most : (last.grams ?? 0) - all.filter((c) => c.voided_at === null).reduce((sum, c) => sum + (c.difference ?? 0), 0);
    const waiting = { grams: Math.max(0, last.most - ledger), crates: product?.unpublishedCrates[shopIndex] ?? 0 };
    const words = oddCountWords({ counted: last.grams ?? 0, record: last.most, tillOn: sells, unpriced: waiting });
    return [
      {
        kind: "odd_count" as const,
        tone: "warn" as const,
        title: `${product?.name ?? nameOf(last.product_id)}, ${view.shops[shopIndex].name}`,
        reason: `${words.charAt(0).toUpperCase()}${words.slice(1)} ${markOf(last)?.text ?? ""}.`,
        amount: null,
        productId: last.product_id,
        shopIndex,
        goesTo: null,
      },
    ];
  });
}

/** Before what is only worth a look: after money, differences and shops without sales. */
export function withOddCounts(review: readonly ReviewItem[], odd: readonly ReviewItem[]): ReviewItem[] {
  const before = review.filter((i) => i.kind === "money" || i.kind === "difference" || i.kind === "no_detail");
  return [...before, ...odd, ...review.filter((i) => !before.includes(i))];
}

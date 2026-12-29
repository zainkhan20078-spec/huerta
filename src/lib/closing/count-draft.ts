import { z } from "zod";
import type { Product } from "@/lib/contracts";
import { crateGramsOrNull } from "@/lib/crates";
import { formatCount, formatKg, roundHalfUp, UNIT_WORDS } from "@/lib/money";
import { quartersText, type StockRow } from "@/lib/stock";
import { formatTimeMadrid } from "@/lib/time";
import type { TillEvent, TillEventPayload } from "./events";
import { countQuestion } from "./questions";
import type { StepProgress } from "./status";
import type { ClosingDay, ClosingInfo } from "./types";

/**
 * "Qué queda": what is tapped, how it is merged into the day, what goes to the server and when the tablet asks
 * "¿Seguro?". Pure. Nothing here ever turns the record into words. (H)
 */

/** One tap, or what "Más" gave: the last answer for a product stands. */
const AnswerSchema = z.object({
  /** The count's own id, made at the tap: sent twice, it is one count. */
  id: z.string(),
  product_id: z.string(),
  /** null for goods sold by unit, which have `units`. */
  grams: z.number().int().min(0).nullable(),
  units: z.number().int().min(0).optional(),
  /** As it was tapped; null = typed in kilos or units. */
  quarters: z.number().int().min(0).nullable(),
  /** The tablet's own clock. */
  at: z.string(),
  /** "Sí, es así" was said of this figure. */
  confirmed: z.boolean().optional(),
});
export type CountAnswer = z.infer<typeof AnswerSchema>;

export const CountDraftSchema = z.object({
  /** The products asked for, as they stood when the first key was tapped. */
  list: z.array(z.string()),
  /** "Contar otro": picked, counted or not. */
  extra: z.array(z.string()),
  answers: z.array(AnswerSchema),
});
export type CountDraft = z.infer<typeof CountDraftSchema>;
export const emptyCountDraft: CountDraft = { list: [], extra: [], answers: [] };

/** The keys, in quarters of a crate. "Más" is the eighth. */
export const COUNT_KEYS = [
  { quarters: 0, label: "Nada", spoken: "Nada" },
  { quarters: 1, label: "¼", spoken: "Un cuarto de caja" },
  { quarters: 2, label: "½", spoken: "Media caja" },
  { quarters: 3, label: "¾", spoken: "Tres cuartos de caja" },
  { quarters: 4, label: "1", spoken: "1 caja" },
  { quarters: 6, label: "1½", spoken: "Caja y media" },
  { quarters: 8, label: "2", spoken: "2 cajas" },
] as const;

/** Grams of so many quarters of a crate, half up. */
export const gramsOfQuarters = (quarters: number, crate: number): number => roundHalfUp((quarters * crate) / 4, 0);

/** What a crate of this product weighs here: the last delivery's where that is another one. null = unusable. */
export function crateOf(product: Pick<Product, "id" | "default_crate_weight_grams">, info: Pick<ClosingInfo, "crate_grams">): number | null {
  return crateGramsOrNull(info.crate_grams.find((c) => c.product_id === product.id)?.grams ?? product.default_crate_weight_grams);
}

/** "nada", "5 ½ cajas", "8,350 kg": the person's own answer, never anything else. */
export function answerWords({ grams, units, quarters }: { grams: number | null; units?: number | null; quarters: number | null }): string {
  if (units != null) return units === 0 ? "nada" : formatCount(units, UNIT_WORDS);
  if (grams === 0) return "nada";
  return quarters !== null && quarters > 0 ? quartersText(quarters) : formatKg(grams ?? 0);
}

/** Older than this, where the scale sells on: what was counted says nothing about tonight. */
export const STALE_MS = 2 * 60 * 60_000;

/** The shop's time, and whether it sells on the tablet. */
export interface Hour {
  now: Date;
  tillOn: boolean;
}

/** Whether a stored count is to be made again: the row is empty, and the total does not have it either. */
const stale = (countedAt: string, finishedAt: string | null, { now, tillOn }: Hour): boolean => !tillOn && finishedAt === null && now.getTime() - Date.parse(countedAt) > STALE_MS;

export interface CountRow {
  product: Product;
  /** One of the evening's list; false = added with "Contar otro". */
  listed: boolean;
  crate: number | null;
  /** The chosen answer; null = not counted. `units` only for goods sold by unit, whose grams are null. */
  chosen: { grams: number | null; units?: number; quarters: number | null } | null;
  /** "Contado a las 20:47", "A las 17:30: 2 cajas. Cuenta otra vez." */
  note: string | null;
}

export interface RowsInput {
  day: ClosingDay;
  info: ClosingInfo;
  draft: CountDraft;
  products: readonly Product[];
  /** The shop's time now, and how far the tablet's clock is behind it: TillClock. */
  now: Date;
  wrongBy: number;
  tillOn: boolean;
  /** The products this tablet counted itself: no hour is said of those. */
  mine: ReadonlySet<string>;
}


/** The evening's products: the list once somebody has fixed it, else what stood when the first key was tapped, else the candidates. */
export function countList(day: ClosingDay, info: ClosingInfo, draft: CountDraft, products: readonly Product[]): string[] {
  const list = day.count_list ?? (draft.list.length > 0 ? draft.list : info.count_candidates);
  // Goods sold by unit are in `products` only while the till sells them.
  const there = new Set(products.map((p) => p.id));
  return list.filter((id) => there.has(id));
}

export function countRows({ day, info, draft, products, now, wrongBy, tillOn, mine }: RowsInput): CountRow[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const list = countList(day, info, draft, products);
  const others = [...new Set([...day.counted.map((c) => c.product_id), ...draft.extra, ...draft.answers.map((a) => a.product_id)])].filter((id) => byId.has(id) && !list.includes(id));
  const collator = new Intl.Collator("es");
  // One walk through the shop: by category, then by name. The order gives nothing away.
  const order = [...list].sort((a, b) => collator.compare(byId.get(a)!.category_bracket, byId.get(b)!.category_bracket) || collator.compare(byId.get(a)!.name, byId.get(b)!.name));

  return [...order, ...others].map((id): CountRow => {
    const product = byId.get(id)!;
    const typed = draft.answers.find((a) => a.product_id === id);
    const known = day.counted.find((c) => c.product_id === id);
    const base = { product, listed: list.includes(id), crate: crateOf(product, info) };
    // The later tap stands, this tablet's or another's.
    const amount = (of: { grams: number | null; units?: number | null; quarters: number | null }) => ({ grams: of.grams, ...(of.units == null ? {} : { units: of.units }), quarters: of.quarters });
    if (typed !== undefined && (known === undefined || Date.parse(typed.at) + wrongBy >= Date.parse(known.counted_at))) {
      return { ...base, chosen: amount(typed), note: null };
    }
    if (known === undefined || (known.grams === null && known.units == null)) return { ...base, chosen: null, note: null };
    const hour = formatTimeMadrid(known.counted_at);
    if (stale(known.counted_at, day.finished_at, { now, tillOn })) {
      return { ...base, chosen: null, note: `A las ${hour}: ${answerWords(known)}. Cuenta otra vez.` };
    }
    return { ...base, chosen: amount(known), note: mine.has(id) ? null : `Contado a las ${hour}` };
  });
}

/** "5 de 8", "5 de 8, y 1 más" */
export function countedText(rows: readonly CountRow[]): string {
  const listed = rows.filter((r) => r.listed);
  const more = rows.filter((r) => !r.listed && r.chosen !== null).length;
  const text = `${listed.filter((r) => r.chosen !== null).length} de ${listed.length}`;
  return more === 0 ? text : `${text}, y ${more} más`;
}

export interface OddInput {
  product_id: string;
  crate: number | null;
  /** The stock less what waits on this tablet; never shown. */
  row: StockRow | undefined;
  info: ClosingInfo;
  day: ClosingDay;
  tillOn: boolean;
}

/** Whether "¿Seguro?" is due: countQuestion(), with what this shop knows of the product. */
export function isOdd(grams: number, { product_id, crate, row, info, day, tillOn }: OddInput): boolean {
  if (crate === null) return false;
  const waiting = info.waiting.find((w) => w.product_id === product_id)?.quantity ?? 0;
  const countedBefore = info.counted_before.includes(product_id);
  // Counted for this closing already: `row` holds that answer, so only the server can judge.
  const countedTonight = day.counted.some((c) => c.product_id === product_id);
  return countQuestion(grams, { row, caseSize: crate, waiting, countedBefore, tillOn, countedTonight }) !== null;
}

/** The draft with this answer in it; the list is pinned at the first tap. */
export function answered(draft: CountDraft, list: readonly string[], answer: CountAnswer): CountDraft {
  return { ...draft, list: draft.list.length > 0 ? draft.list : [...list], answers: [...draft.answers.filter((a) => a.product_id !== answer.product_id), answer] };
}

/** Without any answer for this product; `before` puts the earlier one back. */
export function unanswered(draft: CountDraft, productId: string, before?: CountAnswer): CountDraft {
  const rest = draft.answers.filter((a) => a.product_id !== productId);
  return { ...draft, answers: before ? [...rest, before] : rest };
}

/** What is left of the draft once these answers are stored. */
export function withoutSent(draft: CountDraft, sent: readonly CountAnswer[]): CountDraft {
  const ids = new Set(sent.map((a) => a.id));
  return { ...draft, answers: draft.answers.filter((a) => !ids.has(a.id)) };
}

/** The entry of everything answered and not sent; null = nothing. `list` goes along only if one of it was counted. */
export function countPayload(draft: CountDraft, list: readonly string[]): TillEventPayload<"counts"> | null {
  if (draft.answers.length === 0) return null;
  const listed = draft.answers.some((a) => list.includes(a.product_id));
  return {
    context: "closing",
    ...(listed && list.length <= 50 ? { list: [...list] } : {}),
    items: draft.answers.map((a) => ({
      id: a.id,
      product_id: a.product_id,
      counted_at: a.at,
      ...(a.units === undefined ? { grams: a.grams ?? 0 } : { units: a.units }),
      ...(a.quarters === null ? {} : { quarters: a.quarters }),
      ...(a.confirmed ? { answers: { far_off: "yes" as const } } : {}),
    })),
  };
}

/** "1 producto", "8 productos" */
export const productsWord = (n: number): string => (n === 1 ? "1 producto" : `${n} productos`);

/** After "Listo". */
export function countedToast(n: number, online: boolean): string {
  const said = `${n === 1 ? "Contado" : "Contados"} ${productsWord(n)}.`;
  return online ? said : `${said} Se envían cuando vuelva la conexión.`;
}

/** The last answer for each product stands; the first list is the evening's. */
export function mergeCounts(day: ClosingDay, event: TillEvent): ClosingDay {
  if (event.kind !== "counts" || event.payload.context !== "closing") return day;
  const counted = new Map(day.counted.map((c) => [c.product_id, c]));
  for (const { product_id, grams = null, units = null, quarters = null, counted_at } of event.payload.items) {
    const before = counted.get(product_id);
    const since = before === undefined ? 1 : Date.parse(counted_at) - Date.parse(before.counted_at);
    // The same count again, once the server has it: its row stays as it is.
    const same = since === 0 && before?.grams === grams && before.units === units;
    if (since >= 0 && !same) counted.set(product_id, { product_id, grams, units, quarters, counted_at });
  }
  const count_list = day.count_list ?? event.payload.list ?? null;
  return {
    ...day,
    count_list,
    to_count: count_list?.length ?? day.to_count,
    counted: [...counted.values()].sort((a, b) => Date.parse(a.counted_at) - Date.parse(b.counted_at)),
  };
}

/** "5 de 8". A past evening that never began it has no list: nobody counted. */
export function countsProgress(day: ClosingDay, hour?: Hour): StepProgress {
  const { to_count, count_list, finished_at } = day;
  // Without an hour (Cierre, the message) every count of the evening is one.
  const counted = hour ? day.counted.filter((c) => !stale(c.counted_at, finished_at, hour)) : day.counted;
  if (to_count === 0) return { status: "done", figure: "nada que contar" };
  const done = count_list === null ? counted.length : counted.filter((c) => count_list.includes(c.product_id)).length;
  if (to_count === null || done === 0) return { status: "todo", figure: null };
  return { status: done >= to_count ? "done" : "partial", figure: `${Math.min(done, to_count)} de ${to_count}` };
}

import { closingDayAt, shortDay } from "@/lib/closing/closing-day";
import { markOf, type MarkWords } from "@/lib/closing/mark";
import { eveningOf, stepWord, wasteWord, type StepState } from "@/lib/closing/status";
import { CLOSING_STEPS, type CashDay, type ClosingOverview, type ClosingStepId, type DayCount } from "@/lib/closing/types";
import { closedAtText, STEP_SLUGS, STEP_WORDS } from "@/lib/closing/words";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import type { FeatureKey } from "@/lib/features/registry";
import { formatCount, formatEur, formatKg } from "@/lib/money";
import { addDays, formatTimeMadrid } from "@/lib/time";

/**
 * One shop's evening for the owner: what was entered, step by step, with the way to change it on the shop's own
 * closing and what can be taken back. Plain data, built on the server; drawn by ShopEveningDialog. Pure.
 */

/** How far back an evening can still be put right (rpc closing_info). */
export const EVENING_DAYS_BACK = 30;

export type ShopClosing = ClosingOverview["shops"][number];

export const STEP_SWITCHES: Record<ClosingStepId, FeatureKey> = { counts: "shelf_count", scale_sales: "scale_sales", cash_count: "cash_count" };

export type UndoKind = "waste" | "counts" | "total" | "cash";

export interface EveningNote {
  id: string;
  title: string;
  figure: string;
  /** "20:24, estimado en cajas" */
  detail: string;
  mark: MarkWords | null;
  undone: string | null;
  undo: { kind: UndoKind; ids: string[]; question: string; text: string; verb: string } | null;
}

export interface EveningStep {
  id: ClosingStepId | "waste" | "packaged";
  title: string;
  /** "592,40 €", "faltan 7,40 €", "2 apuntes" */
  figure: string | null;
  /** "Hecho", "Sin hacer" */
  word: string;
  /** To the shop's own closing: "Cambiar" what is there, "Apuntar" what is not. */
  key: { label: string; href: string } | null;
  /** A second key: "Añadir productos" beside the total. */
  extra?: { label: string; href: string } | null;
  notes: EveningNote[];
}

export interface ShopEvening {
  shopId: number;
  name: string;
  day: string;
  /** "Cerró a las 21:40." */
  closed: string;
  steps: EveningStep[];
  /** For DrawerDay (G). `counts`: every time it was counted, from cash_days(). */
  drawer: (Pick<ShopClosing, "cash" | "movements" | "float"> & { counts?: CashDay["counts"]; history?: CashDay["history"]; typed?: CashDay["typed"] }) | null;
}

export interface EveningOptions {
  shopName: string;
  now: Date;
  nameOf: (productId: string) => string;
  /** Switched on in this shop, and built. */
  on: (key: FeatureKey) => boolean;
  /** This shop's drawer counts of the day, every version. */
  versions?: CashDay["counts"];
  /** What its drawer came to, one after the other. */
  history?: CashDay["history"];
  /** Its card and Bizum totals beside the tickets. */
  typed?: CashDay["typed"];
  /** day_counts() of the day, every shop's. */
  counts?: readonly DayCount[];
}

const HOW = { scale: "de la balanza", typed: "escrito a mano", crates: "estimado en cajas", units: "por unidades" } as const;

const units = (n: number) => formatCount(n, { one: "unidad", other: "unidades" });
const amount = ({ grams, units: n }: { grams: number | null; units: number | null }) => (n !== null ? units(n) : formatKg(grams ?? 0));

/** The hour, with the day when it is not the evening's own. */
function hourOf(at: string, day: string): string {
  const evening = closingDayAt(new Date(at));
  return evening === day ? formatTimeMadrid(at) : `${shortDay(evening)}, ${formatTimeMadrid(at)}`;
}

/** "Cerró a las 21:40." Not finished: only once the day is over it is something to know. */
export function closedSentence({ finished_at, state, day }: Pick<ShopClosing, "finished_at" | "state" | "day">): string {
  if (finished_at !== null) return `Cerró ${closedAtText(finished_at, day).replace(/^A /, "a ").replace(/^El /, "el ")}`;
  return state === "closed" ? "Ese día no abrió." : "Sin cerrar.";
}

function wasteNotes(c: ShopClosing, { nameOf, shopName }: EveningOptions): EveningNote[] {
  return c.waste.map((w) => {
    const product = nameOf(w.product_id);
    return {
      id: w.event_id,
      title: product,
      figure: amount(w),
      detail: [hourOf(w.at, c.day), ...(w.entry === null ? [] : [HOW[w.entry]])].join(", "),
      mark: w.voided_at === null ? markOf(w) : null,
      undone: w.voided_at === null ? null : `Anulada: ${hourOf(w.voided_at, c.day)}`,
      undo: { kind: "waste", ids: [w.event_id], question: `¿Anular ${amount(w)} de ${product}?`, text: `${w.units === 1 ? "Vuelve" : "Vuelven"} al stock de ${shopName}. Si después se ha contado este producto, vale lo contado.`, verb: "Anular merma" },
    };
  });
}

/** One line a product. Taking back only its last answer would bring back an earlier one, so all of them go. */
function countNotes(c: ShopClosing, { nameOf, counts = [] }: EveningOptions, byUnit = false): EveningNote[] {
  const mine = counts.filter((k) => k.shop_id === c.shop_id && k.day === c.day && (k.units !== null && k.units !== undefined) === byUnit);
  return [...new Set(mine.map((k) => k.product_id))].map((id) => {
    const of = mine.filter((k) => k.product_id === id).sort((a, b) => Date.parse(a.counted_at) - Date.parse(b.counted_at));
    const standing = of.filter((k) => k.voided_at === null);
    const last = standing.at(-1) ?? of[of.length - 1];
    const nothing = (last.units ?? last.grams) === 0;
    return {
      id: last.count_id,
      title: nameOf(id),
      figure: nothing ? "nada" : amount(last),
      detail: `${hourOf(last.counted_at, c.day)}${last.quarters !== null && !nothing ? ", por cajas" : ""}`,
      mark: standing.length > 0 ? markOf(last) : null,
      undone: standing.length > 0 || last.voided_at === null ? null : `Anulado: ${hourOf(last.voided_at, c.day)}`,
      undo: { kind: "counts", ids: standing.map((k) => k.count_id), question: `¿Anular el recuento de ${nameOf(id)}?`, text: "El stock vuelve a lo que dice el registro.", verb: "Anular recuento" },
    };
  });
}

function totalNotes({ booking, day }: ShopClosing): EveningNote[] {
  if (booking === null) return [];
  const money = booking.takings === null ? "sin datos" : formatEur(booking.takings);
  const span = booking.day_from === booking.day_to ? "" : `, del ${shortDay(booking.day_from)} al ${shortDay(booking.day_to)}`;
  return [
    ...booking.earlier.filter((e) => e.takings !== booking.takings).map((e, i): EveningNote => ({ id: `${booking.id}-${i}`, title: "Antes", figure: e.takings === null ? "sin datos" : formatEur(e.takings), detail: hourOf(e.made_at, day), mark: null, undone: "Cambiado después", undo: null })),
    {
      id: booking.id,
      title: "Total apuntado",
      figure: money,
      detail: `${hourOf(booking.made_at, day)}${span}`,
      mark: null,
      undone: null,
      undo: { kind: "total", ids: [booking.id], question: `¿Anular el total de ${money}?`, text: booking.day_from === booking.day_to ? "El día se queda sin datos de ventas hasta que se apunte otro." : "Esos días se quedan sin datos de ventas hasta que se apunte otro.", verb: "Anular total" },
    },
  ];
}

function cashNotes({ cash, day }: ShopClosing): EveningNote[] {
  if (cash.status === "none") return [];
  return [
    {
      id: cash.count_id,
      title: "Dinero contado",
      figure: formatEur(cash.counted),
      detail: hourOf(cash.counted_at, day),
      mark: null,
      undone: null,
      undo: { kind: "cash", ids: [cash.count_id], question: `¿Anular el recuento de ${formatEur(cash.counted)}?`, text: "El dinero de ese día se queda sin contar.", verb: "Anular recuento" },
    },
  ];
}

const NOTES: Record<ClosingStepId, (c: ShopClosing, options: EveningOptions) => EveningNote[]> = { counts: (c, options) => countNotes(c, options), scale_sales: totalNotes, cash_count: cashNotes };
const SLUG = Object.fromEntries(Object.entries(STEP_SLUGS).map(([slug, id]) => [id, slug])) as Record<ClosingStepId, string>;

export function shopEvening(closing: ShopClosing, options: EveningOptions): ShopEvening {
  const { now, on } = options;
  const today = closingDayAt(now);
  const { day } = closing;
  const evening = eveningOf(closing, { steps: CLOSING_STEPS.filter((id) => on(STEP_SWITCHES[id])), actor: "owner", current: true, tillOn: closing.till_on });
  // Products counted outside the list, or of an evening without one, leave the step "todo": its row would deny the counts under it.
  const counted = new Set((options.counts ?? []).filter((k) => k.shop_id === closing.shop_id && k.day === day && k.voided_at === null && (k.units ?? null) === null).map((k) => k.product_id)).size;
  const steps = evening.steps.map((s): StepState => (s.id === "counts" && s.status === "todo" && counted > 0 ? { ...s, status: "partial", figure: formatCount(counted, { one: "producto contado", other: "productos contados" }) } : s));
  const editable = on("close_shop") && day >= addDays(today, -EVENING_DAYS_BACK);
  const key = (step: StepState) => {
    // Today's shelf says nothing about an earlier evening.
    if (!editable || (step.id === "counts" && day !== today)) return null;
    return { label: step.status === "todo" ? "Apuntar" : "Cambiar", href: `/pos/${closing.shop_id}?cerrar=${day}&paso=${SLUG[step.id]}` };
  };
  // The lines of the shop's own scale: for a total of this day alone, while the scale step is on.
  const booking = closing.booking;
  const productsKey =
    on("scale_sales") && day >= addDays(today, -EVENING_DAYS_BACK) && booking !== null && booking.day_from === day && booking.day_to === day && booking.scales.every((s) => s.deducts_day === null)
      ? { label: booking.has_products ? "Cambiar productos" : "Añadir productos", href: `${DAY_CLOSE_PATH}/productos?tienda=${closing.shop_id}&dia=${day}` }
      : null;
  // Packaged goods are counted apart from «Qué queda», at any time: under a name of their own.
  const unitNotes = countNotes(closing, options, true);
  const packaged: EveningStep[] = unitNotes.length === 0 ? [] : [{ id: "packaged", title: "Envasados contados", figure: formatCount(unitNotes.length, { one: "producto", other: "productos" }), word: "", key: null, notes: unitNotes }];
  const waste: EveningStep[] = on("waste") || closing.waste.length > 0 ? [{ id: "waste", title: "Merma", figure: wasteTotal(closing), word: "", key: null, notes: wasteNotes(closing, options) }] : [];
  return {
    shopId: closing.shop_id,
    name: options.shopName,
    day,
    closed: closedSentence(closing),
    steps: [...waste, ...steps.map((s): EveningStep => ({ id: s.id, title: STEP_WORDS[s.id].title, figure: s.figure === "cuadra" ? "el dinero cuadra" : s.figure, word: stepWord(s), key: key(s), ...(s.id === "scale_sales" ? { extra: productsKey } : {}), notes: NOTES[s.id](closing, options) })), ...packaged],
    drawer: on("cash_count") ? { cash: closing.cash, movements: closing.movements, float: closing.float, counts: options.versions, history: options.history, typed: options.typed } : null,
  };
}

/** "2 apuntes, 3,350 kg" */
function wasteTotal(c: ShopClosing): string {
  const grams = c.waste.filter((w) => w.voided_at === null).reduce((sum, w) => sum + (w.grams ?? 0), 0);
  return grams === 0 ? wasteWord(c) : `${wasteWord(c)}, ${formatKg(grams)}`;
}

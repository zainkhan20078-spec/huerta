import { z } from "zod";
import { sumEur, toCents } from "@/lib/money";
import { cashSum, countPieces, openingOf, type CashFigures, type CashSum } from "./cash";
import type { TillEventPayload } from "./events";
import { readTotal } from "./scale-sales";
import { padText } from "./scale-words";
import { ShownSchema, type CashResult, type ClosingDay, type Shown } from "./types";

/**
 * The form of "Contar el dinero": what was typed, what is filled in, and the entry that comes of it. A figure
 * filled in goes as that answer and not as a number, so that it follows what the server learns later. Every
 * figure keeps the moment it was typed: a sale between two of them is then no "Faltan". Pure and client-safe.
 */

export const UNKNOWN = "?";
export const NOTHING = "nada";

export const FIELDS = ["opening", "typed", "card", "bizum"] as const;
export type CashField = (typeof FIELDS)[number];

/** A figure as said: absent = nobody yet, "?" = "No lo sé", "nada", or the pad's text. Times are the tablet's own clock. */
export const CashDraftSchema = z.object({
  view: z.enum(["form", "pieces", "result", "leave"]),
  /** What the pad types into; "none" = everything is answered, and nothing is overwritten unless it is chosen. */
  active: z.enum([...FIELDS, "total", "none"]),
  opening: z.string().optional(),
  card: z.string().optional(),
  bizum: z.string().optional(),
  typed: z.string().optional(),
  card_at: z.string().optional(),
  bizum_at: z.string().optional(),
  pieces: z.record(z.string(), z.string()),
  /** "Escribir el total" instead of the pieces. */
  total: z.string().optional(),
  byTotal: z.boolean(),
  counted_at: z.string().optional(),
  /** The first key of the count. */
  counting_from: z.string().optional(),
  /** The saved count that is being put right: the same money, until somebody counts anew. */
  corrects: z.string().optional(),
  /** Whether the tablet that does not answer was used after its last word. A new count asks anew. */
  others_used: z.boolean().optional(),
  others_at: z.string().optional(),
  answered_in: z.string().optional(),
  /** "Dejar otra cantidad": what stays in the drawer. */
  leave: z.string().optional(),
  /** The result was on screen: then "Terminar" may store the count. */
  seen: z.object({ payload: z.record(z.string(), z.unknown()), detail: z.string() }).optional(),
});
export type CashDraft = z.infer<typeof CashDraftSchema>;

type Counted = Exclude<CashResult, { status: "none" }>;
type CountPayload = TillEventPayload<"cash_count">;

export interface CashFormContext {
  day: ClosingDay;
  /** The shop sells on tablets: then the Bizum is what the tickets say. */
  sellsHere: boolean;
  /** The step of the scale's total is on. */
  scale: boolean;
}

/** Euros; null = "No lo sé"; undefined = nobody has said. */
export function said(text: string | undefined): number | null | undefined {
  if (text === UNKNOWN) return null;
  if (text === NOTHING) return 0;
  const cents = text === undefined ? null : readTotal(text);
  return cents === null ? undefined : cents / 100;
}

export interface CashReading {
  opening: number | null | undefined;
  card: number | null | undefined;
  bizum: number | null | undefined;
  typed: number | null | undefined;
  /** Cents. */
  counted: number | null;
  openingFilled: boolean;
  bizumByTickets: boolean;
  typedNeeded: boolean;
  /** What of the form is asked, in order. */
  order: CashField[];
  missing: string[];
}

export function readForm(form: CashDraft, { day, sellsHere, scale }: CashFormContext): CashReading {
  const { float, booking, tickets } = day;
  // Before the first count ever nobody can fill it in. A night that was not counted: not asked again, and said on top.
  const openingFilled = form.opening === undefined && float.counted_before;
  // What was paid by Bizum at the scale is on no ticket.
  const bizumByTickets = form.bizum === undefined && sellsHere && (booking === null || booking.takings === 0);
  const typedNeeded = !scale && !sellsHere && booking === null;
  const opening = openingFilled ? openingOf(float) : said(form.opening);
  const card = said(form.card);
  const bizum = bizumByTickets ? tickets.bizum : said(form.bizum);
  const typed = typedNeeded ? said(form.typed) : null;
  const counted = form.byTotal ? readTotal(form.total ?? "") : countPieces(form.pieces);
  return {
    opening, card, bizum, typed, counted, openingFilled, bizumByTickets, typedNeeded,
    order: FIELDS.filter((f) => (f === "opening" ? !float.counted_before : f === "typed" ? typedNeeded : true)),
    missing: [
      opening === undefined && "el dinero al abrir",
      typedNeeded && typed === undefined && "el total cobrado",
      card === undefined && "la tarjeta",
      bizum === undefined && "el Bizum",
      counted === null && "el dinero contado",
    ].filter((m): m is string => m !== false),
  };
}

/** Where the cursor goes from `from`: the next figure nobody has answered, then the count, then one left out before; else nowhere. */
export function nextField(reading: CashReading, from: CashDraft["active"]): CashDraft["active"] {
  const open = (f: CashField) => reading[f] === undefined;
  const at = reading.order.indexOf(from as CashField);
  return reading.order.slice(at + 1).find(open) ?? (reading.counted === null && from !== "total" ? "total" : (reading.order.find(open) ?? "none"));
}

/** A figure typed, answered or cleared (undefined) at `now`. */
export function sayFigure(form: CashDraft, field: CashField, text: string | undefined, now: Date): CashDraft {
  const at = text === undefined ? undefined : now.toISOString();
  return { ...form, seen: undefined, [field]: text, ...(field === "card" ? { card_at: at } : field === "bizum" ? { bizum_at: at } : {}) };
}

/** A key of the count: a pile, or the total. The money is counted from the first one to the last. */
export function sayCounted(form: CashDraft, to: Pick<CashDraft, "total"> | Pick<CashDraft, "pieces">, now: Date): CashDraft {
  const counted_at = now.toISOString();
  return { ...form, ...to, seen: undefined, corrects: undefined, others_used: undefined, others_at: undefined, answered_in: undefined, counted_at, counting_from: form.counting_from ?? counted_at };
}

/** "Contar otra vez": a new count, which begins with its next key. What was in doubt is typed anew. */
export function countAgain(form: CashDraft, inDoubt: boolean): CashDraft {
  const view = form.byTotal ? "form" : "pieces";
  const again: CashDraft = { ...form, seen: undefined, view, active: "total", counting_from: undefined, corrects: undefined, others_used: undefined, others_at: undefined, answered_in: undefined };
  return inDoubt ? { ...again, view: "form", active: "card", card: undefined, card_at: undefined, pieces: {}, total: undefined, counted_at: undefined } : again;
}

/** "¿Se ha usado después?", answered. The count stays the same. `session`: the owner's, in his own. */
export function sayOthers(form: CashDraft, used: boolean, now: Date, session?: string): CashDraft {
  return { ...form, seen: undefined, others_used: used, others_at: now.toISOString(), answered_in: session };
}

export function emptyForm(byTotal: boolean): CashDraft {
  return { view: "form", active: "card", pieces: {}, byTotal };
}

const text = (eur: number | null | undefined) => (eur === null || eur === undefined ? undefined : padText(toCents(eur)));

/**
 * The form filled with a count that is there already: the Bizum is added, or a figure put right. What was filled in then
 * is so again. `wrongBy`: the server's times on this tablet's clock (TillClock.wrongBy()); 0 for an entry of its own.
 */
export function formOf(count: Counted | CountPayload, wrongBy: number): CashDraft {
  const here = (at: string | null | undefined) => (at === null || at === undefined ? undefined : new Date(Date.parse(at) - wrongBy).toISOString());
  const own = "takings_from" in count ? null : count;
  const typed = own ? own.typed_takings : "takings_from" in count && count.takings_from === "typed" ? count.takings : undefined;
  return {
    view: "form",
    active: "none",
    pieces: {},
    byTotal: true,
    total: text(count.counted),
    opening: count.opening_filled ? undefined : text(count.opening_float),
    card: text(count.card_total),
    bizum: count.bizum_by_tickets ? undefined : text(count.bizum_total),
    typed: text(typed),
    card_at: here(count.card_at),
    bizum_at: here(count.bizum_at),
    counting_from: here(count.counting_from),
    counted_at: here(count.counted_at),
    corrects: own ? own.corrects : (count as Counted).count_id,
    // What was said of the other tablets stays with the count on the server, and may have been put right since: only what
    // somebody says now is sent, or what an entry held that never got through.
    others_used: own?.others_used,
    others_at: here(own?.others_at),
    answered_in: own?.answered_in,
    leave: text(count.float_left),
  };
}

export const shownOf = (s: Shown): Shown => ShownSchema.parse(s);

/** The entry. `float_left`: euros, null = "No lo sé". `shown`: the result on the screen, if there was one. */
export function countPayload(form: CashDraft, reading: CashReading, countedAt: string, float_left: number | null, shown?: Shown): CountPayload {
  const { opening, card, bizum, typed, counted, openingFilled, bizumByTickets } = reading;
  return {
    opening_float: openingFilled ? null : (opening ?? null),
    card_total: card ?? null,
    bizum_total: bizumByTickets ? null : (bizum ?? null),
    float_left,
    counted: (counted ?? 0) / 100,
    counted_at: countedAt,
    ...(openingFilled ? { opening_filled: true as const } : {}),
    ...(bizumByTickets ? { bizum_by_tickets: true as const } : {}),
    ...(form.card_at && card !== undefined ? { card_at: form.card_at } : {}),
    ...(form.bizum_at && !bizumByTickets && bizum !== undefined ? { bizum_at: form.bizum_at } : {}),
    ...(form.corrects ? { corrects: form.corrects } : {}),
    ...(form.others_used === undefined ? {} : { others_used: form.others_used, ...(form.others_at ? { others_at: form.others_at } : {}), ...(form.answered_in ? { answered_in: form.answered_in } : {}) }),
    ...(form.counting_from ? { counting_from: form.counting_from } : {}),
    ...(typeof typed === "number" ? { typed_takings: typed } : {}),
    ...(shown ? { shown: shownOf(shown) } : {}),
  };
}

/** What only this tablet knows of the sales, in euros: up to the count and not in the day, and in the day though made after it. */
export interface OwnSales {
  notInDay: number;
  afterInDay: number;
  bizum: { notInDay: number; afterInDay: number };
}

/** The tablet's own sum, for when the server cannot be asked. The caller takes "Faltan" and "Sobran" off it: careful(). */
export function ownSum(reading: CashReading, day: ClosingDay, own: OwnSales): CashSum {
  const bizum = reading.bizumByTickets ? sumEur([day.tickets.bizum, own.bizum.notInDay, -own.bizum.afterInDay]) : (reading.bizum ?? null);
  const figures: CashFigures = {
    opening_float: reading.opening ?? null,
    opening_filled: reading.openingFilled,
    card_total: reading.card ?? null,
    bizum_total: bizum,
    counted: (reading.counted ?? 0) / 100,
    typed_takings: reading.typed ?? null,
  };
  return cashSum(figures, { day, notInDay: own.notInDay, afterInDay: own.afterInDay });
}

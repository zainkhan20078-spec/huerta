import { toCents } from "@/lib/money";
import { padValue } from "@/lib/pos/pad";
import type { CashMissing, CashMovement, ClosingDay } from "./types";

/**
 * "Contar el dinero", in whole cents. The twin of private.cash_result(), so that the tablet can show the
 * result before it is saved, also without a network; the server's answer then replaces it. Both run
 * tests/fixtures/cash-cases.ts. A figure nobody gave is null and there is no verdict: never a zero.
 * Pure and client-safe.
 */

/** The euro notes and coins, largest first, in cents. */
export const PIECES = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

/** `pieces`: the pad's text for each kind, by its cents. null = nothing counted at all; "0" is counted. */
export function countPieces(pieces: Readonly<Record<string, string>>): number | null {
  let total: number | null = null;
  for (const piece of PIECES) {
    const many = padValue(pieces[piece] ?? "", "units");
    if (many !== null) total = (total ?? 0) + many * piece;
  }
  return total;
}

/** Up to this much either way fits (private.cash_result). */
export const FITS_UP_TO = 100;

/** What a person says in the form, in euros. null = "No lo sé". */
export interface CashFigures {
  opening_float: number | null;
  card_total: number | null;
  bizum_total: number | null;
  counted: number;
  /** Only in a shop with neither till nor scale totals. */
  typed_takings?: number | null;
}

/**
 * The day as last received, with what the tablet knows beyond it. All amounts in euros, however paid, and
 * only sales of that day.
 */
export interface CashDayKnown {
  day: Pick<ClosingDay, "booking" | "tickets" | "movements" | "float">;
  /** This tablet's sales up to the count that day.tickets does not have yet. */
  notInDay?: number;
  /** Sales charged after the count that day.tickets already has: they are not in this drawer. */
  afterInDay?: number;
  /** Sales the server is still waiting for. The tablet's own answer has them in `notInDay`: 0. */
  unsent?: number;
}

export interface CashSum {
  status: "unknown" | "ok" | "short" | "over";
  missing: CashMissing[];
  previous_day: string | null;
  opening_float: number | null;
  takings: number | null;
  takings_from: "till" | "scale" | "both" | "typed" | null;
  card_total: number | null;
  bizum_total: number | null;
  cash_in: number;
  cash_out: number;
  expected: number | null;
  counted: number;
  difference: number | null;
  /** The sum as far as it goes, where only the Bizum is missing. */
  without_bizum: number | null;
}

/** What was put in or taken out and not taken back. */
export function standingMovements(movements: readonly CashMovement[]): CashMovement[] {
  const cancelled = new Set(movements.map((m) => m.cancels));
  return movements.filter((m) => m.cancels === null && !cancelled.has(m.id));
}

const cents = (eur: number | null | undefined) => (eur === null || eur === undefined ? null : toCents(eur));
const euros = (c: number | null) => (c === null ? null : c / 100);

/** The change that should be in the drawer: what was left, and the cash taken after that count. */
export function openingOf(float: ClosingDay["float"]): number | null {
  return float.amount === null ? null : (toCents(float.amount) + toCents(float.after_cash ?? 0)) / 100;
}

export function cashSum(figures: CashFigures, known: CashDayKnown): CashSum {
  const { booking, tickets, movements, float } = known.day;
  const notInDay = toCents(known.notInDay ?? 0);
  const missing: CashMissing[] = [];
  let takings: number | null = null;
  let from: CashSum["takings_from"] = null;
  const sold = tickets.count > 0 || notInDay > 0;
  if (booking && booking.day_from !== booking.day_to) {
    missing.push("takings_of_one_day");
  } else if (sold || booking) {
    const till = sold ? toCents(tickets.total) + notInDay - toCents(known.afterInDay ?? 0) : 0;
    const scale = booking ? cents(booking.takings) : 0;
    if (scale === null) missing.push("takings");
    else takings = till + scale;
    from = !booking ? "till" : sold ? "both" : "scale";
  } else if (cents(figures.typed_takings) !== null) {
    takings = cents(figures.typed_takings);
    from = "typed";
  } else {
    missing.push("takings");
  }
  const [opening, card, bizum] = [cents(figures.opening_float), cents(figures.card_total), cents(figures.bizum_total)];
  if (opening === null) missing.push("opening_float");
  if (card === null) missing.push("card");
  if (bizum === null) missing.push("bizum");
  if ((known.unsent ?? 0) > 0) missing.push("unsent_sales");
  // A night nobody counted: its cash may still be in the drawer. Where the count said what it left and more
  // than that was taken out since, the float has no amount either, but `moved` says it was counted.
  if (float.counted_before && float.amount === null && (float.moved === null || float.moved === undefined)) missing.push("previous_count");

  const sum = (direction: "in" | "out") =>
    standingMovements(movements).reduce((total, m) => total + (m.direction === direction ? toCents(m.amount) : 0), 0);
  const [cashIn, cashOut] = [sum("in"), sum("out")];
  const known_ = (c: number | null) => c ?? 0;
  const withoutBizum = known_(opening) + known_(takings) - known_(card) - cashOut + cashIn;
  const expected = missing.length === 0 ? withoutBizum - known_(bizum) : null;
  const counted = toCents(figures.counted);
  const difference = expected === null ? null : counted - expected;
  return {
    status: difference === null ? "unknown" : Math.abs(difference) <= FITS_UP_TO ? "ok" : difference < 0 ? "short" : "over",
    missing,
    previous_day: float.counted_before ? float.day : null,
    opening_float: euros(opening),
    takings: euros(takings),
    takings_from: from,
    card_total: euros(card),
    bizum_total: euros(bizum),
    cash_in: cashIn / 100,
    cash_out: cashOut / 100,
    expected: euros(expected),
    counted: counted / 100,
    difference: euros(difference),
    without_bizum: missing.length === 1 && missing[0] === "bizum" ? withoutBizum / 100 : null,
  };
}

/**
 * A figure typed without its comma: from 1.000 €, and more than the whole day took, it is asked whether the
 * last two digits are cents. Cents in, cents out; null = nothing to ask.
 */
export function commaGuess(text: string, takings: number | null): number | null {
  const value = padValue(text, "eur");
  if (value === null || text.includes(",") || value < 100_000 || (takings !== null && value <= takings)) return null;
  return value / 100;
}

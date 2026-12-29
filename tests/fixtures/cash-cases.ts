import type { CashMissing } from "@/lib/closing/types";

/**
 * The drawer, worked out twice: private.cash_result() in SQL and cashSum() (src/lib/closing/cash.ts).
 * tests/lib/closing/cash.test.ts runs both on every case. Invented amounts in euros; a shop on its scale,
 * unless `till` says it sold on the tablet.
 */
export interface CashCase {
  name: string;
  /** Tickets charged before the tablet's last poll, and after it (only the tablet has those yet). */
  till?: { polled: number[]; after?: number[] };
  /** The scale's total; "two_days" = one total of yesterday and today. Without both, and without a till, there is none. */
  scale?: number | "two_days";
  typed?: number;
  /** An earlier count: of yesterday, or of the day before while yesterday was not counted. */
  before?: "yesterday" | "skipped";
  unsent?: number;
  movements?: { out?: number; in?: number; back?: boolean };
  figures: { opening_float: number | null; card_total: number | null; bizum_total: number | null; counted: number };
  expect: { status: "unknown" | "ok" | "short" | "over"; missing: CashMissing[]; difference: number | null };
}

const FIGURES = { opening_float: 100, card_total: 310.15, bizum_total: 24, counted: 290.85 };
/** 100 + 592,40 − 310,15 − 24 − 60 = 298,25. */
const demo = { scale: 592.4, movements: { out: 60 } } as const;

const sum = (name: string, counted: number, status: "ok" | "short" | "over", difference: number): CashCase => ({
  name, ...demo, figures: { ...FIGURES, counted }, expect: { status, missing: [], difference },
});

/** In the order the sum reports them. */
const GAPS: CashMissing[] = ["takings_of_one_day", "takings", "opening_float", "card", "bizum", "unsent_sales", "previous_count"];

function gaps(...missing: CashMissing[]): CashCase {
  const has = (m: CashMissing) => missing.includes(m);
  return {
    name: `missing: ${missing.join(" and ")}`,
    ...(has("takings_of_one_day") ? { scale: "two_days" as const } : has("takings") ? {} : { scale: 592.4 }),
    ...(has("previous_count") ? { before: "skipped" as const } : {}),
    ...(has("unsent_sales") ? { unsent: 1 } : {}),
    figures: {
      opening_float: has("opening_float") ? null : 100,
      card_total: has("card") ? null : 310.15,
      bizum_total: has("bizum") ? null : 24,
      counted: 290.85,
    },
    expect: { status: "unknown", missing: GAPS.filter(has), difference: null },
  };
}

export const CASH_CASES: readonly CashCase[] = [
  sum("the demo's figures: 7,40 missing", 290.85, "short", -7.4),
  sum("to the cent", 298.25, "ok", 0),
  sum("1,00 over fits", 299.25, "ok", 1),
  sum("1,01 over", 299.26, "over", 1.01),
  sum("1,00 short fits", 297.25, "ok", -1),
  sum("1,01 short", 297.24, "short", -1.01),
  { name: "put in and taken out", scale: 592.4, movements: { out: 60, in: 20 }, figures: { ...FIGURES, counted: 318.25 }, expect: { status: "ok", missing: [], difference: 0 } },
  { name: "a payment taken back counts no more", scale: 592.4, movements: { out: 60, back: true }, figures: { ...FIGURES, counted: 358.25 }, expect: { status: "ok", missing: [], difference: 0 } },
  { name: "tickets, all of them in the last poll", till: { polled: [20, 30.5] }, figures: { opening_float: 100, card_total: 0, bizum_total: 0, counted: 150.5 }, expect: { status: "ok", missing: [], difference: 0 } },
  { name: "without a network: the poll and this tablet's sales", till: { polled: [20], after: [30.5, 5] }, figures: { opening_float: 100, card_total: 0, bizum_total: 0, counted: 155.5 }, expect: { status: "ok", missing: [], difference: 0 } },
  { name: "without a network, nothing in the poll yet", till: { polled: [], after: [12] }, figures: { opening_float: 100, card_total: 0, bizum_total: 0, counted: 100 }, expect: { status: "short", missing: [], difference: -12 } },
  { name: "tickets and a scale", till: { polled: [50] }, scale: 100, figures: { opening_float: 100, card_total: 0, bizum_total: 0, counted: 250 }, expect: { status: "ok", missing: [], difference: 0 } },
  { name: "typed takings", typed: 80, figures: { opening_float: 100, card_total: 30, bizum_total: 0, counted: 150 }, expect: { status: "ok", missing: [], difference: 0 } },
  { name: "a scale that sold nothing", scale: 0, figures: { opening_float: 100, card_total: 0, bizum_total: 0, counted: 100 }, expect: { status: "ok", missing: [], difference: 0 } },
  { name: "the change left yesterday", scale: 100, before: "yesterday", figures: { opening_float: 100, card_total: 0, bizum_total: 0, counted: 200 }, expect: { status: "ok", missing: [], difference: 0 } },
  // Every gap alone and in pairs. No total and a total of two days cannot both be.
  ...GAPS.map((a) => gaps(a)),
  ...GAPS.flatMap((a, i) => GAPS.slice(i + 1).filter((b) => !(a === "takings_of_one_day" && b === "takings")).map((b) => gaps(a, b))),
];

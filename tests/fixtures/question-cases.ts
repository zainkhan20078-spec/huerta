import type { QuestionId, TillEventPayload } from "@/lib/closing/events";

/**
 * What must be asked before something is stored, and what must not. The tablet asks
 * (src/lib/closing/questions.ts); the server asks a scale total again, and marks waste and counts
 * as doubtful in the same cases (private.apply_*): both run these. Quantities are grams; a crate
 * is 10 kg.
 */

export const CASE_SIZE = 10_000;

export interface StockCase {
  name: string;
  /** current: known. count / none: not current, with and without an earlier count. */
  basis: "current" | "count" | "none";
  /** What the record holds. Where stock is not current, the most there can be. */
  record: number;
  amount: number;
  asks: boolean;
}

export const WASTE_CASES: readonly StockCase[] = [
  { name: "half a crate above what there is", basis: "current", record: 20_000, amount: 25_000, asks: false },
  { name: "more than half a crate above what there is", basis: "current", record: 20_000, amount: 25_001, asks: true },
  { name: "half a crate when the record is below zero", basis: "current", record: -500, amount: 5_000, asks: false },
  { name: "more than half a crate when the record is below zero", basis: "current", record: -500, amount: 5_001, asks: true },
  { name: "two crates when nobody knows", basis: "none", record: 90_000, amount: 20_000, asks: false },
  { name: "more than two crates when nobody knows", basis: "count", record: 90_000, amount: 20_001, asks: true },
];

export interface CountCase extends StockCase {
  tillOn: boolean;
  countedBefore: boolean;
  /** Crates in the shop whose price is not published yet. */
  waiting?: number;
}

const TILL = { tillOn: true, basis: "current", countedBefore: true } as const;
const TILL_NOT_KNOWN = { tillOn: true, basis: "count", countedBefore: true } as const;
const SCALE = { tillOn: false, basis: "count", countedBefore: true } as const;

export const COUNT_CASES: readonly CountCase[] = [
  { name: "one crate off", ...TILL, record: 40_000, amount: 30_000, asks: false },
  { name: "more than a crate off, but under half", ...TILL, record: 40_000, amount: 25_000, asks: false },
  { name: "more than a crate off and more than half", ...TILL, record: 40_000, amount: 15_000, asks: true },
  { name: "nothing where the record has four crates", ...TILL, record: 40_000, amount: 0, asks: true },
  { name: "far more than the record", ...TILL, record: 20_000, amount: 45_000, asks: true },
  { name: "a first count, far more than the record", ...TILL, countedBefore: false, record: 20_000, amount: 45_000, asks: false },
  { name: "a first count, over ten crates more", ...TILL, countedBefore: false, record: 20_000, amount: 120_001, asks: true },
  { name: "a first count of nothing where the record has four crates", ...TILL, countedBefore: false, record: 40_000, amount: 0, asks: true },
  { name: "what the record and the unpriced crates make", ...TILL, countedBefore: false, record: 10_000, waiting: 30_000, amount: 40_000, asks: false },
  { name: "not known: nothing where two crates or more can be left", ...TILL_NOT_KNOWN, record: 20_000, amount: 0, asks: true },
  { name: "not known: nothing where less than two crates can be left", ...TILL_NOT_KNOWN, record: 19_999, amount: 0, asks: false },
  { name: "not known: nothing, with unpriced crates on the shelf", ...TILL_NOT_KNOWN, basis: "none", countedBefore: false, record: 10_000, waiting: 10_000, amount: 0, asks: true },
  { name: "not known: more than there can be", ...TILL_NOT_KNOWN, record: 30_000, amount: 32_501, asks: true },
  { name: "not known: a quarter of a crate over, which is an estimate", ...TILL_NOT_KNOWN, record: 30_000, amount: 32_500, asks: false },
  { name: "on a scale: nothing left", ...SCALE, record: 40_000, amount: 0, asks: false },
  { name: "on a scale: a quarter of a crate over", ...SCALE, record: 40_000, amount: 42_500, asks: false },
  { name: "on a scale: more than there can be", ...SCALE, record: 40_000, amount: 42_501, asks: true },
  { name: "on a scale: a first count, ten crates over", ...SCALE, basis: "none", countedBefore: false, record: 20_000, amount: 120_000, asks: false },
  { name: "on a scale: a first count, more than that", ...SCALE, basis: "none", countedBefore: false, record: 20_000, amount: 120_001, asks: true },
  { name: "on a scale: the first count of what nobody recorded", ...SCALE, basis: "none", countedBefore: false, record: 0, amount: 45_000, asks: false },
];

type ScaleSales = TillEventPayload<"scale_sales">;

export interface ScaleCase {
  name: string;
  /**
   * Earlier closings, by days before the closing being typed (1 = the night before): one entry per
   * scale. null = "Hoy no se usó".
   */
  history: readonly { before: number; scale: number; total: number | null; reset?: boolean }[];
  /** Days before the closing that its total starts on; 0 = one day. */
  from?: number;
  scales: ScaleSales["scales"];
  answers?: ScaleSales["answers"];
  asks: QuestionId | null;
}

const total = (printed_total: number, o: { scale_no?: number; was_reset?: boolean; deducts?: boolean } = {}) => ({ scale_no: 1, was_reset: true, printed_total, ...o });
const LAST_NIGHT = [{ before: 1, scale: 1, total: 612.4 }] as const;
const MONTH = [{ before: 3, scale: 1, total: 700 }, { before: 2, scale: 1, total: 650 }, { before: 1, scale: 1, total: 612.4 }] as const;
const NOT_CLEARED = [{ before: 1, scale: 1, total: 612.4, reset: false }] as const;

export const SCALE_CASES: readonly ScaleCase[] = [
  { name: "the first total ever", history: [], scales: [total(592.4)], asks: null },
  { name: "an ordinary night", history: LAST_NIGHT, scales: [total(592.4)], asks: null },
  { name: "last night was not cleared", history: NOT_CLEARED, scales: [total(1204.8)], asks: "not_reset" },
  { name: "last night was not cleared, and it was taken off", history: NOT_CLEARED, scales: [total(1204.8, { deducts: true })], asks: null },
  { name: "last night was not cleared, but it is only today's", history: NOT_CLEARED, scales: [total(592.4, { deducts: false })], asks: null },
  { name: "half as much again as the last night", history: LAST_NIGHT, scales: [total(918.6)], asks: "includes_previous" },
  { name: "just under half as much again", history: LAST_NIGHT, scales: [total(918.59)], asks: null },
  { name: "a big day, confirmed as one day", history: LAST_NIGHT, scales: [total(918.6)], answers: { includes_previous: "only_today" }, asks: null },
  { name: "a night was skipped", history: [{ before: 2, scale: 1, total: 612.4 }], scales: [total(592.4)], asks: "skipped_day" },
  { name: "a night was skipped, and this is only today", history: [{ before: 2, scale: 1, total: 612.4 }], scales: [total(592.4)], answers: { skipped_day: "only_today" }, asks: null },
  { name: "a night was skipped, and this is both", history: [{ before: 2, scale: 1, total: 612.4 }], from: 1, scales: [total(1204.8)], asks: null },
  { name: "the same total as last night", history: LAST_NIGHT, scales: [total(612.4)], asks: "repeat" },
  { name: "the same total as last night, and it is today's", history: LAST_NIGHT, scales: [total(612.4)], answers: { repeat: "yes_today" }, asks: null },
  { name: "the same paper for both scales", history: [], scales: [total(300), total(300, { scale_no: 2 })], asks: "repeat" },
  { name: "the second scale is not mentioned", history: [...LAST_NIGHT, { before: 1, scale: 2, total: 200 }], scales: [total(592.4)], asks: "scale_missing" },
  { name: "the second scale was not used", history: [...LAST_NIGHT, { before: 1, scale: 2, total: 200 }], scales: [total(592.4), { scale_no: 2, unused: true }], asks: null },
  {
    name: "more than twice the highest of the month",
    history: [{ before: 3, scale: 1, total: 700 }, { before: 2, scale: 1, total: 650 }, { before: 1, scale: 1, total: 612.4 }],
    scales: [total(5924)],
    answers: { includes_previous: "only_today" },
    asks: "much_higher",
  },
  { name: "three days in one total, each of them an ordinary day", history: MONTH.map((h) => ({ ...h, before: h.before + 3 })), from: 2, scales: [total(1900)], asks: null },
  { name: "a digit too few", history: MONTH, scales: [total(59.24)], asks: "much_lower" },
  { name: "a digit too few, confirmed", history: MONTH, scales: [total(59.24)], answers: { much_lower: "yes" }, asks: null },
  { name: "a slow day", history: MONTH, scales: [total(306.2)], asks: null },
  { name: "ten times as much with only one night to compare", history: LAST_NIGHT, scales: [total(5924)], answers: { includes_previous: "only_today" }, asks: null },
];

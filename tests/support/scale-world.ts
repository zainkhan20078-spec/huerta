import { nextStep, type Next, type ScaleDraft, type ScaleInfo } from "@/lib/closing/scale-sales";
import { ClosingInfoSchema, type ScaleTotal } from "@/lib/closing/types";
import { addDays } from "@/lib/time";

/** Monday 28 December: the evening the scale's acceptance tests are told about. */
export const MONDAY = "2026-12-28";
export const back = (n: number) => addDays(MONDAY, -n);

export interface Evening {
  day: string;
  from?: string;
  /** null = "Hoy no se usó". */
  scales: { no?: number; total: number | null; takes?: number; reset?: boolean }[];
}

const emptyDay = (day: string) => ({
  day, state: "missing", finished_at: null, count_list: null, to_count: null, counted: [], waste: [], booking: null,
  cash: { status: "none", cash_in: 0, cash_out: 0 }, float: { amount: null, day: null, after_cash: null, counted_before: false },
  movements: [], tickets: { count: 0, total: 0, bizum: 0 },
});

/** The poll of a shop on its scale after these evenings. `takes` = the earlier total a paper still held and was taken off. */
export function scaleInfo(history: Evening[], o: { today?: string; previous?: string; without?: string[] | null } = {}): ScaleInfo {
  const today = o.today ?? MONDAY;
  const previous = o.previous ?? addDays(today, -2);
  const totals: ScaleTotal[] = [...history]
    .sort((a, b) => b.day.localeCompare(a.day))
    .flatMap((e) =>
      e.scales.map((s) => ({
        day: e.day,
        day_from: e.from ?? e.day,
        scale_no: s.no ?? 1,
        unused: s.total === null,
        printed_total: s.total,
        was_reset: s.total === null ? null : (s.reset ?? true),
        takings: s.total === null ? null : Math.round((s.total - (s.takes ?? 0)) * 100) / 100,
      })),
    );
  return ClosingInfoSchema.parse({
    today, previous_day: previous, opening_days_set: o.without !== null, days: [emptyDay(previous), emptyDay(today)],
    count_candidates: [], counted_before: [], waiting: [], crate_grams: [], days_without_total: o.without === undefined ? [] : o.without, scale_totals: totals,
  });
}

/** What was typed, then "Apuntar". One string = scale 1; null = "Hoy no se usó". */
export const typed = (...texts: (string | null)[]): ScaleDraft => ({
  scales: texts.map((text, i) => ({ no: i + 1, text: text ?? "", ...(text === null ? { unused: true } : {}) })),
  confirmed: true,
  said: {},
});

/** Taps the keys named, one after another. A label may be its beginning. */
export function tap(draft: ScaleDraft, info: ScaleInfo, labels: string[], day = info.today): { next: Next; draft: ScaleDraft; asked: string[] } {
  const asked: string[] = [];
  for (const label of labels) {
    const next = nextStep(draft, info, day);
    if (next.kind !== "ask") throw new Error(`«${label}»: nothing is asked (${next.kind}, after ${asked.join(", ")})`);
    asked.push(next.ask.id);
    const key = [...next.ask.keys, ...(next.ask.quiet ? [next.ask.quiet] : [])].find((k) => k.label.replace(/\s/g, " ").startsWith(label));
    if (!key || key.draft === "form") throw new Error(`«${label}» is not among ${next.ask.keys.map((k) => k.label).join(" / ")}`);
    draft = key.draft;
  }
  return { next: nextStep(draft, info, day), draft, asked };
}

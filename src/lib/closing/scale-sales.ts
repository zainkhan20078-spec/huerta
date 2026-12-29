import { z } from "zod";
import { formatEur, sumEur, toCents } from "@/lib/money";
import { padValue } from "@/lib/pos/pad";
import { addDays, daysBetween } from "@/lib/time";
import type { Question, TillEvent, TillEventPayload } from "./events";
import { scaleQuestion, takingsOf } from "./questions";
import type { StepProgress } from "./status";
import type { ClosingDay, ClosingInfo, ScaleTotal } from "./types";
import * as words from "./scale-words";

/**
 * "Ventas de la balanza": what the tablet knows before it asks, what it asks and in which order, and what it
 * sends. The questions are about today's money, never about the machine. What arithmetic answers is not asked.
 * Behind them scaleQuestion() (questions.ts, the server's rules) has the last word. Pure and client-safe.
 */

export type ScaleSales = TillEventPayload<"scale_sales">;

export const ScaleDraftSchema = z.object({
  /** `text` is the pad's own; `unused` = "Hoy no se usó"; `gone` = "Ya no está en la tienda". */
  scales: z.array(z.object({ no: z.number(), text: z.string(), unused: z.boolean().optional(), gone: z.boolean().optional() })),
  /** "Apuntar" was tapped: now the questions come. Any change of a figure starts again (edited). */
  confirmed: z.boolean(),
  /** The question on screen, for the list of steps: "cleared" = only "¿está borrado?" is left. */
  open: z.string().optional(),
  /** "Cambiar": the booking this one takes the place of. */
  replaces: z.string().optional(),
  said: z.object({
    /** "Sí, es el de hoy" or "No, son dos". */
    same: z.boolean().optional(),
    /** A figure far from a usual day, kept as typed. */
    kept: z.enum(["higher", "lower"]).optional(),
    /** "No ha vendido nada". */
    nothing: z.boolean().optional(),
    /** What the paper holds. `only` = "No: solo hoy". */
    days: z.object({ from: z.string(), minus: z.record(z.string(), z.boolean()), only: z.boolean() }).optional(),
    /** "Otros días" was opened; with several scales, the day said for each so far. */
    others: z.record(z.string(), z.string()).optional(),
    /** Whether each scale is cleared: the last question. */
    cleared: z.record(z.string(), z.boolean()).optional(),
    /** "No, o no lo sé" with two scales or more: then which one. */
    which: z.boolean().optional(),
  }),
});
export type ScaleDraft = z.infer<typeof ScaleDraftSchema>;
type DraftScale = ScaleDraft["scales"][number];

export const emptyDraft = (scales: number[]): ScaleDraft => ({ scales: scales.map((no) => ({ no, text: "" })), confirmed: false, said: {} });

/** A figure was typed or a row changed: what was said about the old one goes. */
export const edited = (draft: ScaleDraft, scales: DraftScale[]): ScaleDraft => ({ ...draft, scales, confirmed: false, open: undefined, said: {} });

/**
 * Whole cents of a figure as the pad keeps it ("282,25+310,15") or as it is shown ("1.204,80"); null where
 * there is none, or where it is no figure. A dot only ever groups thousands.
 */
export function readTotal(text: string): number | null {
  const terms = text.replace(/\s/g, "").split("+");
  if (terms.some((t) => t.includes(".") && !/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(t))) return null;
  return padValue(terms.map((t) => t.replace(/\./g, "")).join("+"), "eur");
}

export type ScaleInfo = Pick<ClosingInfo, "today" | "previous_day" | "days" | "days_without_total" | "scale_totals">;

interface Closing {
  day: string;
  dayFrom: string;
  scales: ScaleTotal[];
  /** Cents; null = unknown. */
  takings: number | null;
}

export interface Facts {
  day: string;
  today: string;
  /** The last closing before this one. */
  last: Closing | undefined;
  /** The rows of last time, in order; empty on the first evening ever. */
  scales: number[];
  /** Cents of a usual day: the middle one of the last 7 one-day closings. */
  usual: number | null;
  /** The same for one scale. */
  usualOf: Record<number, number | null>;
  /** The last total of each scale before this day. */
  previous: Record<number, ScaleTotal | undefined>;
  /** Opening days since the last total with neither total nor ticket, oldest first. */
  missing: string[];
  /** Totals of the last 7 days, for "is this the paper of another day?". */
  recent: ScaleTotal[];
}

function middle(cents: number[]): number | null {
  if (cents.length === 0) return null;
  const s = [...cents].sort((a, b) => a - b);
  return Math.round((s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2);
}

export function scaleFacts(info: ScaleInfo, day: string): Facts {
  const before = info.scale_totals.filter((t) => t.day < day);
  const days = [...new Set(before.map((t) => t.day))].sort().reverse();
  const closings: Closing[] = days.map((d) => {
    const scales = before.filter((t) => t.day === d).sort((a, b) => a.scale_no - b.scale_no);
    const unknown = scales.some((s) => !s.unused && s.takings === null);
    return { day: d, dayFrom: scales[0].day_from, scales, takings: unknown ? null : toCents(sumEur(scales.map((s) => s.takings ?? 0))) };
  });
  const single = closings.filter((c) => c.day === c.dayFrom);
  const last = closings.at(0);
  const all = [...new Set(before.map((t) => t.scale_no))].sort((a, b) => a - b);
  const usualOf: Facts["usualOf"] = {};
  const previous: Facts["previous"] = {};
  for (const no of all) {
    previous[no] = days.flatMap((d) => before.filter((t) => t.day === d && t.scale_no === no && !t.unused))[0];
    const own = single.flatMap((c) => c.scales.filter((s) => s.scale_no === no && !s.unused && s.takings !== null && s.takings > 0));
    usualOf[no] = middle(own.slice(0, 7).map((s) => toCents(s.takings!)));
  }
  const sold = info.days.some((d) => d.day === info.previous_day && d.tickets.count > 0);
  const without = info.days_without_total ?? (day === info.today && !sold ? [info.previous_day] : []);
  return {
    day,
    today: info.today,
    last,
    scales: last ? last.scales.map((s) => s.scale_no) : [],
    usual: middle(single.flatMap((c) => (c.takings !== null && c.takings > 0 ? [c.takings] : [])).slice(0, 7)),
    usualOf,
    previous,
    missing: last ? without.filter((d) => d > last.day && d < day) : [],
    recent: before.filter((t) => !t.unused && t.printed_total !== null && t.day >= addDays(day, -7)).sort((a, b) => b.day.localeCompare(a.day)),
  };
}

/** The rows of the form: those of last time, and any the person added. */
export function scaleRows(facts: Facts, draft: ScaleDraft | null): DraftScale[] {
  const typed = draft?.scales ?? [];
  const numbers = [...new Set([...facts.scales, ...typed.map((s) => s.no)])].sort((a, b) => a - b);
  return numbers.map((no) => typed.find((s) => s.no === no) ?? { no, text: "" });
}

/** Why the green key is grey, or null. A blank is never a zero, and a zero is no total. */
export function missingWords(rows: DraftScale[]): string | null {
  const open = rows.filter((r) => !r.unused && !r.gone);
  if (rows.length === 0 || (open.length > 0 && open.every((r) => r.text === ""))) return words.NO_TOTAL;
  const blank = open.find((r) => readTotal(r.text) === null);
  if (blank) return words.missingScale(blank.no);
  return open.some((r) => readTotal(r.text) === 0) ? words.ZERO : null;
}

interface Used {
  no: number;
  cents: number;
}

const usedRows = (draft: ScaleDraft): Used[] => draft.scales.filter((s) => !s.unused && !s.gone).map((s) => ({ no: s.no, cents: readTotal(s.text) ?? 0 }));

const prevPrinted = (facts: Facts, no: number): number | null => {
  const total = facts.previous[no]?.printed_total;
  return total === null || total === undefined ? null : toCents(total);
};

/** What may still be in this paper of an earlier one: nothing where the paper is smaller than that. */
const mayBeIn = (facts: Facts, s: Used): number => {
  const prev = prevPrinted(facts, s.no);
  return prev !== null && s.cents >= prev ? prev : 0;
};

/** Which scales a "Sí" takes the last total off: not cleared then, or half as much again as its own last day. */
function toTakeOff(facts: Facts, used: Used[]): Used[] {
  const total = used.reduce((sum, s) => sum + s.cents, 0);
  const last = facts.last && facts.last.day === facts.last.dayFrom ? (facts.last.takings ?? 0) : 0;
  const high = last > 0 && 2 * total >= 3 * last;
  return used.filter((s) => {
    const prev = facts.previous[s.no];
    if (!prev || mayBeIn(facts, s) === 0) return false;
    if (prev.was_reset === false) return true;
    const own = prev.takings === null ? 0 : toCents(prev.takings);
    return high && own > 0 && 2 * s.cents >= 3 * own;
  });
}

export interface Key {
  label: string;
  /** What the draft is after this key; "form": back to the pad with the figures as typed. */
  draft: ScaleDraft | "form";
}

export type AskId = "repeat" | "same_paper" | "much_higher" | "much_lower" | "nothing_sold" | "not_reset" | "skipped_day" | "since_when" | "cleared" | "which_not_cleared";

export interface ScaleAsk extends words.Words {
  id: AskId;
  /** Two keys for the AskPanel; more is a list. */
  keys: Key[];
  quiet?: Key;
}

const say = (draft: ScaleDraft, said: Partial<ScaleDraft["said"]>): ScaleDraft => ({ ...draft, said: { ...draft.said, ...said } });
const change = (draft: ScaleDraft, no: number, to: Partial<DraftScale>): ScaleDraft => ({ ...draft, scales: draft.scales.map((s) => (s.no === no ? { ...s, ...to } : s)) });

/** Questions 1 to 4: the number. At most one of them is answered by "it stands". */
function aboutTheNumber(draft: ScaleDraft, facts: Facts, used: Used[]): ScaleAsk | null {
  const { said } = draft;
  const several = draft.scales.filter((s) => !s.gone).length > 1;
  if (used.length === 0) {
    if (said.nothing) return null;
    return { id: "nothing_sold", ...words.nothingSold(facts), keys: [{ label: words.NOTHING_SOLD, draft: say(draft, { nothing: true }) }, { label: words.CORRECT, draft: "form" }] };
  }
  if (said.same || said.kept) return null;
  for (const s of used) {
    const twin = facts.recent.find((t) => toCents(t.printed_total!) === s.cents);
    if (!twin) continue;
    return {
      id: "repeat",
      ...words.repeat(facts, s.cents, twin, s.no),
      keys: [
        { label: words.YES_TODAYS, draft: say(draft, { same: true }) },
        several ? { label: words.UNUSED, draft: change(draft, s.no, { unused: true, text: "" }) } : { label: words.NO_CORRECT, draft: "form" },
      ],
    };
  }
  for (const [i, s] of used.entries()) {
    const other = used.slice(0, i).find((o) => o.cents === s.cents);
    if (!other) continue;
    const once = facts.scales.includes(s.no) ? change(draft, s.no, { gone: true, text: "" }) : { ...draft, scales: draft.scales.filter((r) => r.no !== s.no) };
    return { id: "same_paper", ...words.samePaper(other.no, s.no, s.cents), keys: [{ label: words.ONCE, draft: once }, { label: words.TWO, draft: say(draft, { same: true }) }] };
  }
  return farFromUsual(draft, facts, used);
}

function farFromUsual(draft: ScaleDraft, facts: Facts, used: Used[]): ScaleAsk | null {
  const usual = facts.usual;
  if (usual === null) return null;
  const total = used.reduce((sum, s) => sum + s.cents, 0);
  const covered = draft.said.days ? daysBetween(draft.said.days.from, facts.day) + 1 : facts.missing.length + 1;
  const rest = used.map((s) => ({ ...s, rest: s.cents - mayBeIn(facts, s), own: facts.usualOf[s.no] ?? null }));
  const over = rest.reduce((sum, s) => sum + s.rest, 0) > 2 * usual * covered;
  const high = rest.find((s) => s.own !== null && s.rest > 4 * s.own * covered) ?? (over ? [...rest].sort((a, b) => b.rest / (b.own ?? usual) - a.rest / (a.own ?? usual))[0] : undefined);
  const low = rest.find((s) => s.own !== null && 5 * s.cents < s.own);
  const odd = high ?? low;
  if (!odd) return null;
  const kind = high ? "higher" : "lower";
  // The other figure is offered only where moving the comma gives an ordinary day.
  const factors = high ? [0.1, 0.01] : [10, 100];
  const other = factors.map((f) => Math.round(odd.cents * f)).find((cents) => {
    const sum = total - odd.cents + cents;
    return 2 * sum >= usual && 2 * sum <= 3 * usual;
  });
  const several = draft.scales.filter((s) => !s.gone).length > 1;
  const keep: Key = { label: other === undefined ? words.IT_IS_RIGHT : words.noItIs(odd.cents), draft: say(draft, { kept: kind }) };
  const keys: Key[] =
    other === undefined
      ? [keep, { label: words.CORRECT, draft: "form" }]
      : [{ label: words.yesItIs(other), draft: change(draft, odd.no, { text: words.padText(other) }) }, keep];
  return { id: high ? "much_higher" : "much_lower", ...words.farFromUsual(kind, odd.cents, other, several ? odd.no : null), keys };
}

/** Questions 5 and 6: the days. One of them, and only where arithmetic does not answer it. */
function aboutTheDays(draft: ScaleDraft, facts: Facts, used: Used[]): ScaleAsk | null {
  const { day, last, missing } = facts;
  if (draft.said.days || used.length === 0 || !last) return null;
  const off = toTakeOff(facts, used);
  if (missing.length === 0 && off.length === 0) return null;

  const total = used.reduce((sum, s) => sum + s.cents, 0);
  const minus = (yes: boolean) => Object.fromEntries(off.map((s) => [s.no, yes]));
  const unreset = off.filter((s) => facts.previous[s.no]?.was_reset === false);
  const taken = (list: Used[]) => list.reduce((sum, s) => sum + mayBeIn(facts, s), 0);
  if (draft.said.others) return sinceWhen(draft, facts, used);
  const quiet: Key = { label: words.OTHER_DAYS, draft: say(draft, { others: {} }) };
  const no = (label: string): Key => ({ label, draft: say(draft, { days: { from: day, minus: minus(false), only: true } }) });

  if (missing.length > 0) {
    const also = Object.fromEntries(unreset.map((s) => [s.no, true]));
    const amount = total - taken(unreset);
    return {
      id: "skipped_day",
      ...words.skippedDay(facts, amount, total, taken(unreset), last.day),
      keys: [{ label: words.yesSince(facts, amount), draft: say(draft, { days: { from: missing[0], minus: also, only: false } }) }, no(words.noOnlyToday(facts, total))],
      quiet,
    };
  }
  const amount = total - taken(off);
  return {
    id: "not_reset",
    ...words.notReset(facts, last.day, total, off.map((s) => ({ no: s.no, total: s.cents, before: mayBeIn(facts, s) })), used.map((s) => ({ no: s.no, total: s.cents }))),
    keys: [{ label: words.yesToday(facts, amount), draft: say(draft, { days: { from: day, minus: minus(true), only: false } }) }, no(words.noToday(facts, total))],
    quiet,
  };
}

/** "Otros días": since which day the paper has been adding up. With several scales, one after another. */
function sinceWhen(draft: ScaleDraft, facts: Facts, used: Used[]): ScaleAsk | null {
  const { day, last } = facts;
  const said: Record<string, string> = draft.said.others ?? {};
  const next = used.find((s) => said[s.no] === undefined);
  if (!next || !last) return null;
  const count = Math.min(daysBetween(last.day, day), 6);
  const options = Array.from({ length: count }, (_, i) => addDays(day, -(i + 1)));
  const answer = (choice: string): ScaleDraft => {
    const others: Record<string, string> = { ...said, [next.no]: choice };
    if (used.some((s) => others[s.no] === undefined)) return say(draft, { others });
    // The day of the last total: that total is in the paper, and what is today's starts the day after.
    const from = used.map((s) => (others[s.no] === last.day ? addDays(last.day, 1) : others[s.no])).sort()[0];
    const minus = Object.fromEntries(used.filter((s) => mayBeIn(facts, s) > 0).map((s) => {
      const holds = others[s.no] === last.day || (facts.previous[s.no]?.was_reset === false && others[s.no] !== day);
      return [s.no, holds];
    }));
    return say(draft, { others, days: { from, minus, only: from === day && !Object.values(minus).some(Boolean) } });
  };
  return {
    id: "since_when",
    ...words.sinceWhen(used.length > 1 ? next.no : null),
    // A total reaches back a week at most: an older one is taken as the last seven days together.
    keys: [
      { label: words.onlyToday(facts), draft: answer(day) },
      ...options.map((d) => ({ label: words.dayKey(facts, d), draft: answer(d) })),
      ...(daysBetween(last.day, day) > 6 ? [{ label: words.OVER_A_WEEK, draft: answer(addDays(day, -6)) }] : []),
    ],
  };
}

/** Question 7, always last: is it cleared? "No, o no lo sé" is the safe key. */
function aboutClearing(draft: ScaleDraft, facts: Facts, used: Used[], takings: number): ScaleAsk | null {
  const cleared = draft.said.cleared ?? {};
  const open = used.filter((s) => cleared[s.no] === undefined);
  if (open.length === 0) return null;
  const all = (yes: (no: number) => boolean) => say(draft, { cleared: Object.fromEntries(used.map((s) => [s.no, yes(s.no)])) });
  if (used.length > 1 && draft.said.which) {
    return {
      id: "which_not_cleared",
      ...words.whichNotCleared(),
      keys: [...used.map((s) => ({ label: words.scaleName(s.no), draft: all((no) => no !== s.no) })), { label: words.allOrUnsure(used.length), draft: all(() => false) }],
    };
  }
  const yes: Key = { label: words.yesCleared(used.length), draft: all(() => true) };
  const no: Key = { label: words.NOT_CLEARED, draft: used.length > 1 ? say(draft, { which: true }) : all(() => false) };
  return { id: "cleared", ...words.cleared(facts, takings, used.length), keys: [yes, no] };
}

/**
 * What goes to the server. A scale whose clearing nobody has confirmed goes as not cleared, which is also
 * what "Terminar" sends before the last answer.
 */
export function scaleEntry(draft: ScaleDraft, facts: Facts): ScaleSales {
  const { said } = draft;
  const scales = draft.scales.filter((s) => !s.gone).map((s): ScaleSales["scales"][number] => {
    if (s.unused) return { scale_no: s.no, unused: true };
    const cents = readTotal(s.text);
    if (cents === null) throw new Error(`Falta la balanza ${s.no}.`);
    const prev = facts.previous[s.no];
    let deducts = said.days?.minus[s.no];
    // A paper smaller than the last total cannot hold it: nobody is asked.
    if (deducts === undefined && prev?.was_reset === false && (said.days !== undefined || mayBeIn(facts, { no: s.no, cents }) === 0)) deducts = false;
    return {
      scale_no: s.no,
      printed_total: cents / 100,
      was_reset: said.cleared?.[s.no] === true,
      ...(deducts === undefined ? {} : { deducts }),
      ...(deducts && prev ? { deducts_day: prev.day } : {}),
    };
  });

  const answers: NonNullable<ScaleSales["answers"]> = {};
  if (said.same) answers.repeat = "yes_today";
  if (said.kept === "higher") answers.much_higher = "yes";
  if (said.kept === "lower") answers.much_lower = "yes";
  const dayFrom = said.days?.from ?? facts.day;
  if (said.days?.only) {
    // The key named the amount.
    if (facts.missing.length > 0) answers.skipped_day = "only_today";
    answers.includes_previous = "only_today";
    answers.much_higher = "yes";
  } else if (said.days && dayFrom === facts.day) answers.skipped_day = "only_today";
  const used = usedRows(draft);
  // High only because a scale works again that rested last time: nothing of the last day is in it.
  const last = facts.last && facts.last.day === facts.last.dayFrom ? (facts.last.takings ?? 0) : 0;
  if (!said.days && last > 0 && 2 * used.reduce((sum, s) => sum + s.cents, 0) >= 3 * last && toTakeOff(facts, used).length === 0) {
    answers.includes_previous = "only_today";
  }
  const named = new Set(scales.map((s) => s.scale_no));
  if (draft.scales.some((s) => s.gone && !named.has(s.no))) answers.scale_missing = "gone";

  return {
    day_from: dayFrom,
    ...(draft.replaces ? { replaces: draft.replaces } : {}),
    scales,
    ...(Object.keys(answers).length > 0 ? { answers } : {}),
  };
}

export type Next =
  | { kind: "form" }
  | { kind: "ask"; ask: ScaleAsk }
  /** The server's rules still want something: shown with the words of question-words.ts. */
  | { kind: "server"; question: Question; payload: ScaleSales }
  | { kind: "ready"; payload: ScaleSales; takings: number };

/** The next thing after "Apuntar": the number, then the days, then "¿está borrado?", then the entry. */
export function nextStep(draft: ScaleDraft, info: ScaleInfo, day: string): Next {
  const facts = scaleFacts(info, day);
  if (!draft.confirmed || missingWords(scaleRows(facts, draft)) !== null) return { kind: "form" };
  const whole = { ...draft, scales: scaleRows(facts, draft) };
  const used = usedRows(whole);
  const ask = aboutTheNumber(whole, facts, used) ?? aboutTheDays(whole, facts, used);
  if (ask) return { kind: "ask", ask };
  const payload = scaleEntry(whole, facts);
  const takings = takingsOf(payload, info);
  const last = aboutClearing(whole, facts, used, toCents(takings));
  if (last) return { kind: "ask", ask: last };
  const question = scaleQuestion(payload, day, info);
  return question ? { kind: "server", question, payload } : { kind: "ready", payload, takings };
}

// ---------------------------------------------------------------------------
// In the merged day, and how far it is.
// ---------------------------------------------------------------------------

/** The day of the total a scale still held: the last one before this. */
function heldDay(scaleNo: number, payload: ScaleSales, info: Pick<ClosingInfo, "scale_totals">): string | null {
  const days = info.scale_totals.filter((t) => t.scale_no === scaleNo && !t.unused && t.day < payload.day_from).map((t) => t.day);
  return days.sort().at(-1) ?? null;
}

/** One total may stand for several days: it is each one's. The one made last takes the place of the others. */
export function mergeScaleSales(day: ClosingDay, event: TillEvent, info: Pick<ClosingInfo, "scale_totals">): ClosingDay {
  if (event.kind !== "scale_sales") return day;
  const { event_id: id, occurred_at: made_at, payload } = event;
  const before = day.booking;
  if (before !== null && (before.id === id || Date.parse(before.made_at) > Date.parse(made_at))) return day;
  const scales = payload.scales.map((s) => {
    const used = "printed_total" in s ? s : null;
    return {
      scale_no: s.scale_no,
      unused: used === null,
      printed_total: used?.printed_total ?? null,
      was_reset: used?.was_reset ?? null,
      deducts_day: used?.deducts ? heldDay(s.scale_no, payload, info) : null,
    };
  });
  const gone = payload.scales.some((s, i) => "deducts" in s && s.deducts === true && scales[i].deducts_day === null);
  return {
    ...day,
    booking: {
      id,
      day_from: payload.day_from,
      day_to: event.day,
      has_products: payload.scales.some((s) => "products" in s && s.products !== undefined),
      made_at,
      takings: gone ? null : takingsOf(payload, info),
      earlier: before === null ? [] : [...before.earlier, { takings: before.takings, made_at: before.made_at }],
      scales,
    },
  };
}

export function scaleSalesProgress({ day, booking }: ClosingDay): StepProgress {
  if (booking === null) return { status: "todo", figure: null };
  const amount = booking.takings === null ? "apuntado" : formatEur(booking.takings);
  // Said on the evening it was typed: one total holds an earlier day too.
  const since = booking.day_from < day && booking.day_to === day ? `, con ${words.dayOf(booking.day_from)}` : "";
  return { status: "done", figure: amount + since };
}

/**
 * The earlier totals with those this tablet has not sent yet: a Saturday typed without a network is known on
 * Monday. `own`: saved entries, oldest first.
 */
export function withOwnTotals(info: ScaleInfo, own: readonly TillEvent[]): ScaleInfo {
  let totals = info.scale_totals;
  for (const event of own) {
    if (event.kind !== "scale_sales") continue;
    const { payload, day } = event;
    const rows: ScaleTotal[] = payload.scales.map((s) => {
      const used = "printed_total" in s ? s : null;
      return {
        day,
        day_from: payload.day_from,
        scale_no: s.scale_no,
        unused: used === null,
        printed_total: used?.printed_total ?? null,
        was_reset: used?.was_reset ?? null,
        takings: used === null ? null : takingsOf({ ...payload, scales: [used] }, { scale_totals: totals }),
      };
    });
    totals = [...rows, ...totals.filter((t) => t.day !== day)].sort((a, b) => b.day.localeCompare(a.day) || a.scale_no - b.scale_no);
  }
  return { ...info, scale_totals: totals };
}

import { eurSigned, notChecked, verdict, type Verdict } from "@/lib/closing/cash-words";
import type { CashDay } from "@/lib/closing/types";
import { toCents } from "@/lib/money";
import { WEEKDAY_NAMES_ES, weekdayOf } from "@/lib/time";

/** One shop's drawer over a month, from cash_days(): the head, the sums and a row for each day. Pure. */

export interface MonthRow {
  day: string;
  state: "ok" | "short" | "over" | "bizum" | "unchecked" | "uncounted";
  /** Cents; null = not known, never 0. */
  takings: number | null;
  /** "Faltan 7,40 €" · "Cuadra, −0,35" · "Falta el Bizum" · "Sin comprobar" · "Sin contar". */
  words: Verdict;
  counted: number | null;
  left: number | null;
  /** Counted less left: taken out when closing. */
  taken: number | null;
}

export interface CashMonth {
  /** Newest first. Days the shop was closed have none, unless somebody counted. */
  rows: MonthRow[];
  head: string[];
  /** In cents, each with its number of days. */
  sums: {
    over: { days: number; cents: number };
    short: { days: number; cents: number };
    fit: { days: number; cents: number };
    difference: number;
    takenAtClose: number;
    duringDay: number;
    forOwner: number;
  };
}

const cents = (eur: number | null) => (eur === null ? null : toCents(eur));
const dayName = (d: string) => `${WEEKDAY_NAMES_ES[weekdayOf(d)]} ${Number(d.slice(8, 10))}`;
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`);
const many = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

function rowOf(d: CashDay, sales: number | null): MonthRow {
  if (d.status === "none") {
    return { day: d.day, state: "uncounted", takings: cents(sales), words: { text: "Sin contar", amber: false }, counted: null, left: null, taken: null };
  }
  const counted = toCents(d.counted);
  const left = cents(d.float_left);
  const base = { day: d.day, takings: cents(d.takings), counted, left, taken: left === null ? null : counted - left };
  if (d.status === "unknown" || d.difference === null) {
    const bizum = notChecked(d) === "falta el Bizum";
    return { ...base, state: bizum ? "bizum" : "unchecked", words: { text: bizum ? "Falta el Bizum" : "Sin comprobar", amber: false } };
  }
  const said = verdict(d.difference);
  const off = toCents(d.difference);
  const text = d.status !== "ok" ? said.text : off === 0 ? "Cuadra" : `Cuadra, ${eurSigned(off).replace(/\s€$/, "")}`;
  return { ...base, state: d.status, words: { text, amber: said.amber } };
}

/**
 * `sales`: what each day took by shop_day_sales(), for the days nobody counted. A day after `today`, and
 * today while it is not counted, is not one "sin contar".
 */
export function cashMonth(days: readonly CashDay[], sales: ReadonlyMap<string, number | null>, today: string): CashMonth {
  const shown = days.filter((d) => d.status !== "none" || (d.day < today && !d.closed));
  const rows = shown.map((d) => rowOf(d, sales.get(d.day) ?? null)).sort((a, b) => b.day.localeCompare(a.day));
  const difference = new Map(shown.map((d) => [d.day, d.status === "none" ? null : d.difference]));
  const group = (state: "ok" | "short" | "over") => {
    const of = rows.filter((r) => r.state === state);
    return { days: of.length, cents: of.reduce((sum, r) => sum + toCents(difference.get(r.day) ?? 0), 0) };
  };
  const [over, short, fit] = [group("over"), group("short"), group("ok")];
  const takenAtClose = rows.reduce((sum, r) => sum + (r.taken ?? 0), 0);
  const duringDay = days.reduce((sum, d) => sum + toCents(d.withdrawn), 0);

  const counted = rows.filter((r) => r.state !== "uncounted").length;
  const head: string[] = [];
  if (days.some((d) => d.opening === "unset" && !d.closed)) {
    head.push(`${many(counted, "día contado", "días contados")}.`, "Pon los días de cierre en Funciones para saber cuáles faltan.");
  } else {
    head.push(`${counted} de ${many(rows.length, "día contado", "días contados")}.`);
    const uncounted = rows.filter((r) => r.state === "uncounted").map((r) => dayName(r.day)).reverse();
    if (uncounted.length > 0) head.push(`Sin contar: ${list(uncounted)}.`);
  }
  const unchecked = rows.filter((r) => r.state === "unchecked").length;
  if (unchecked > 0) head.push(`${many(unchecked, "día", "días")} sin comprobar.`);
  const bizum = rows.filter((r) => r.state === "bizum").length;
  if (bizum > 0) head.push(`${many(bizum, "día", "días")} sin el Bizum.`);

  return { rows, head, sums: { over, short, fit, difference: over.cents + short.cents + fit.cents, takenAtClose, duringDay, forOwner: takenAtClose + duringDay } };
}

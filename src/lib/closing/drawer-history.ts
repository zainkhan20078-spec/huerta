import { formatEur, toCents } from "@/lib/money";
import { formatTimeMadrid } from "@/lib/time";
import { notChecked } from "./cash-words";
import { closingDayAt, shortDay } from "./closing-day";
import type { CashDay } from "./types";

/**
 * What a drawer once came to, for the owner alone (decision 98): cash_days().history in plain words. "A las 22:00 faltaban
 * 50,00 €", and what changed it afterwards. Nobody is named. Pure and client-safe.
 */

export type Verdict = CashDay["history"][number];

const cents = (v: Verdict) => toCents(v.difference ?? 0);
const eur = (n: number) => formatEur(Math.abs(n) / 100);

/** "a las 22:10", with the day when it is not the evening's own. */
function when(at: string, day: string): string {
  const on = closingDayAt(new Date(at));
  return `${on === day ? "" : `el ${shortDay(on)} `}a las ${formatTimeMadrid(at)}`;
}

function came(v: Verdict): string {
  switch (v.status) {
    case "short":
      return `faltaban ${eur(cents(v))}`;
    case "over":
      return `sobraban ${eur(cents(v))}`;
    case "ok":
      return "cuadraba";
    case "none":
      return "quedó sin contar";
    case "unknown": {
      const why = notChecked({ missing: v.missing, previous_day: v.previous_day, takings_from: null }).replace(/^sin comprobar(: )?/, "");
      return `no se podía comprobar${why === "" ? "" : ` (${why})`}`;
    }
  }
}

const FIGURES: Record<string, string> = { opening_float: "el dinero al abrir", card_total: "la tarjeta", bizum_total: "el Bizum", typed_takings: "el total cobrado", counted: "lo contado", float_left: "el cambio que se deja" };
const list = (parts: readonly string[]) => new Intl.ListFormat("es", { type: "conjunction" }).format(parts);

function because({ cause, detail, by_owner }: Verdict, day: string): string {
  const money = detail.amount === undefined ? "" : ` de ${formatEur(detail.amount)}`;
  const other = detail.of_day !== undefined && detail.of_day !== day ? ` del ${shortDay(detail.of_day)}` : "";
  const used = `que la otra tablet ${detail.used ? "sí" : "no"} se había usado`;
  const what = (): string => {
    switch (cause) {
      case "count":
        return other ? "se contó el dinero" : "se contó otra vez";
      case "correction": {
        const changed = (detail.changed ?? []).flatMap((name) => FIGURES[name] ?? []);
        return changed.length > 0 ? `se cambió ${list(changed)}` : "se guardó otra vez el recuento";
      }
      case "answer":
        return `la tienda dijo ${used}`;
      case "owner_answer":
        return `dijiste ${used}`;
      case "void":
        return "anulaste el recuento";
      case "movement":
        return detail.direction === "in" ? `se apuntó dinero metido${money}` : `se apuntó un pago${money}`;
      case "movement_back":
        return "se quitó un pago o una entrada de dinero";
      case "total":
        return "se apuntó el total de la balanza";
      case "total_void":
        return "se quitó el total de la balanza";
      case "sale":
        return `llegó una venta${money}`;
      case "tablet":
        return detail.waiting ? "una tablet dijo que tenía algo sin enviar" : "una tablet se encendió y no tenía nada sin enviar";
      case "retired":
        return "dijiste que la otra tablet ya no se usa";
      case "open_days":
        return "cambiaste si la tienda abrió";
      default:
        return "cambió otra cosa";
    }
  };
  const own = by_owner && ["count", "correction", "movement", "movement_back", "total"].includes(cause) ? " (tú)" : "";
  return `${what()}${other}${own}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The history as sentences, oldest first; [] where the drawer never was short or over. */
export function historyLines(history: readonly Verdict[], day: string): string[] {
  let saved = false;
  return history.flatMap((v, i) => {
    if (v.preview) {
      // Saved as it was shown: said once.
      return history.slice(i + 1).find((x) => !x.preview)?.difference === v.difference ? [] : [`${capital(when(v.at, day))}, antes de guardar, ${came(v)}.`];
    }
    const first = !saved;
    saved = true;
    return [first ? `${capital(when(v.at, day))} ${came(v)}.` : `${capital(when(v.at, day))} ${because(v, day)}: ${came(v)}.`];
  });
}

type Figure = keyof NonNullable<Verdict["figures"]>;
const SIGN: Record<Figure, 1 | -1> = { counted: 1, card_total: 1, bizum_total: 1, cash_out: 1, opening_float: -1, takings: -1, cash_in: -1 };
const known = (v: Verdict) => v.difference !== null;

/**
 * What each verdict would come to by its figures, also where nothing could be said: in cents. A figure that is not known any more
 * counts as it was last known, so that forgetting one and changing another are told apart.
 */
function underneath(saved: readonly Verdict[]): number[] {
  const last: Partial<Record<Figure, number>> = {};
  let before = 0;
  return saved.map((v) => {
    Object.assign(last, v.figures);
    const names = Object.keys(SIGN) as Figure[];
    const whole = v.figures !== undefined && names.every((name) => last[name] !== undefined);
    before = known(v) ? cents(v) : whole ? names.reduce((sum, name) => sum + SIGN[name] * toCents(last[name]!), 0) : before;
    return before;
  });
}

export interface HiddenShortage {
  /** Below zero. */
  cents: number;
  at: string;
  /** What hid it, last of all. */
  by: Verdict;
}

/**
 * The largest shortage of a saved count that the evening does not show any more, or shows smaller, where something other than the
 * owner hid it: he is told once. A change hides a shortage when it stood until then and does not any more, and also when the
 * result was unknown already and the figures under it came to less. Whose change it was is asked of every one of them, not of the
 * first alone. What was seen before saving is only in the drawer's own list: a wrong key is nothing to be asked about.
 */
export function hiddenShortage(history: readonly Verdict[]): HiddenShortage | null {
  const saved = history.filter((v) => !v.preview);
  const under = underneath(saved);
  const less = (v: Verdict, than: number) => v.status !== "short" || cents(v) > than;
  const found: HiddenShortage[] = [];
  for (const [j, by] of saved.entries()) {
    if (j === 0 || by.by_owner) continue;
    const i = saved.slice(0, j).findLastIndex(known);
    const short = saved[i];
    if (short?.status !== "short") continue;
    const amount = cents(short);
    if (!less(by, amount) || !(i === j - 1 || Math.min(0, under[j]) > Math.min(0, under[j - 1]))) continue;
    // It came back afterwards: then it is that one which was hidden, or not.
    if (saved.slice(j + 1).some((v) => !less(v, amount))) continue;
    found.push({ cents: amount, at: short.at, by });
  }
  if (found.length === 0) return null;
  const most = Math.min(...found.map((h) => h.cents));
  const same = found.filter((h) => h.cents === most);
  return { cents: most, at: same[0].at, by: same[same.length - 1].by };
}

/** "A las 22:00 faltaban 50,00 €. Ahora no se puede comprobar." */
export function hiddenReason(history: readonly Verdict[], day: string): string | null {
  const hidden = hiddenShortage(history);
  const last = history.filter((v) => !v.preview).at(-1);
  if (hidden === null || last === undefined) return null;
  const now = { short: `solo faltan ${eur(cents(last))}`, over: `sobran ${eur(cents(last))}`, ok: "cuadra", none: "está sin contar", unknown: "no se puede comprobar" }[last.status];
  return `${capital(when(hidden.at, day))} faltaban ${eur(hidden.cents)}. Después, ${because(hidden.by, day)}. Ahora ${now}.`;
}


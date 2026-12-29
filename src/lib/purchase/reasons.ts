import { eventLabel } from "@/lib/calendar-names";
import type { ProductForecast } from "@/lib/forecast/advisor";
import type { ForecastReason } from "@/lib/forecast/messages";
import { CRATE_WORDS, formatCount, formatKg } from "@/lib/money";
import { addDays, daysBetween, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

/**
 * computeForecast's structured reasons in plain Spanish for the screen ("Sábado: se vende
 * más", "Nochevieja en 3 días (jue 31)"). Wording only: no figure is computed here.
 */

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "jue 31" */
export function shortDay(day: string): string {
  return `${WEEKDAY_NAMES_ES[weekdayOf(day)].slice(0, 3)} ${Number(day.slice(8, 10))}`;
}

/** When `date` is, seen from today: "hoy", "mañana", "en 3 días (jue 31)". */
export function relativeDay(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return "hoy";
  if (days === 1) return "mañana";
  return days > 1 ? `en ${days} días (${shortDay(date)})` : `el ${shortDay(date)}`;
}

/** "hoy", "mañana", "el jueves": the days of the order are at most a week away, so the weekday names one. */
export function onDay(date: string, today: string): string {
  const days = daysBetween(today, date);
  return days === 0 ? "hoy" : days === 1 ? "mañana" : `el ${WEEKDAY_NAMES_ES[weekdayOf(date)]}`;
}

/**
 * Why a product's crates differ from the usual order, in a few words: the first that applies.
 * What the stock says is left out where the stock is not known.
 */
export function rowReason(p: ProductForecast, about: { day: string; today: string; categoryFiesta: string | null; stockKnown: boolean; nothingKnown: boolean }): string {
  // The whole list is the usual order, and is said to be.
  if (about.nothingKnown) return "–";
  const change = p.delta_crates;
  const weekday = p.day_of_week_factor;
  if (p.reasons.some((r) => r.kind === "bad_crate")) return "Peso por caja mal";
  if (p.fiesta !== null && p.fiesta_multiplier > 1 && p.fiesta.event_name !== about.categoryFiesta) return `${eventLabel(p.fiesta.event_name)} ${onDay(p.fiesta.event_date, about.today)}`;
  // A line by counts says what "sale", never what was sold.
  const counted = p.counted_daily_grams > 0;
  if (p.grams_sold_7d === 0 && !counted) return p.usual_part_grams > 0 ? "Pedido habitual" : "Sin ventas en 7 días";
  if (about.stockKnown && p.recommended_crates === 0 && p.current_stock_grams > 0) return "Hay de sobra";
  if (about.stockKnown && change !== null && change < 0 && p.current_stock_crates >= 1) return "Queda mucho";
  if (change !== null && change !== 0 && weekday !== 1 && Math.sign(change) === Math.sign(weekday - 1)) {
    return `${capital(WEEKDAY_NAMES_ES[weekdayOf(about.day)])}: se vende ${weekday > 1 ? "más" : "menos"}`;
  }
  if (change === null) return "Sin pedido habitual";
  if (change > 0) return about.categoryFiesta === null ? (counted ? "Está saliendo más" : "Se está vendiendo más") : p.alert_reasons.includes("baseline_delta") ? "Se vende más con la fiesta" : "";
  return change < 0 ? (counted ? "Está saliendo menos" : "Se está vendiendo menos") : "–";
}

/** `day` is the day being bought for; `today` is when the screen is read. `atClosing`: the stock is the one expected at closing. */
export function reasonText(reason: ForecastReason, day: string, today: string, { atClosing = false }: { atClosing?: boolean } = {}): string {
  switch (reason.kind) {
    case "stock":
      if (atClosing) return `Al cerrar ${reason.crates === 1 ? "quedará" : "quedarán"} ${formatCount(reason.crates, CRATE_WORDS)}`;
      return `${reason.crates === 1 ? "Queda" : "Quedan"} ${formatCount(reason.crates, CRATE_WORDS)} en stock`;
    case "no_sales":
      return "Sin ventas en 7 días";
    case "bad_crate":
      return `Peso por caja mal (${formatKg(reason.grams)}): se cuentan cajas de 10 kg`;
    case "weekday":
      return `${capital(WEEKDAY_NAMES_ES[reason.weekday])}: se vende ${reason.trend === "busy" ? "más" : "menos"}`;
    case "fiesta": {
      const when = relativeDay(addDays(day, reason.daysUntil), today);
      if (reason.shopsClosed) return `Cierre por ${reason.eventName} ${when}`;
      return reason.trend === "slow" ? `${reason.eventName} ${when}: se vende menos` : `${reason.eventName} ${when}`;
    }
  }
}

import type { ForecastReason } from "@/lib/forecast/messages";
import { CRATE_WORDS, formatCount } from "@/lib/money";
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

/** `day` is the day being bought for; `today` is when the screen is read. */
export function reasonText(reason: ForecastReason, day: string, today: string): string {
  switch (reason.kind) {
    case "stock":
      return `${reason.crates === 1 ? "Queda" : "Quedan"} ${formatCount(reason.crates, CRATE_WORDS)} en stock`;
    case "no_sales":
      return "Sin ventas en 7 días";
    case "weekday":
      return `${capital(WEEKDAY_NAMES_ES[reason.weekday])}: se vende ${reason.trend === "busy" ? "más" : "menos"}`;
    case "fiesta": {
      const when = relativeDay(addDays(day, reason.daysUntil), today);
      if (reason.shopsClosed) return `Cierre por ${reason.eventName} ${when}`;
      return reason.trend === "slow" ? `${reason.eventName} ${when}: se vende menos` : `${reason.eventName} ${when}`;
    }
  }
}

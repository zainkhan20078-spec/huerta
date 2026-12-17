import { fmtIsoDate, styleKit, type MessageStyle } from "@/lib/bot/format";
import type { BotLocale } from "@/lib/env";
import type { ForecastResult, ProductForecast } from "./advisor";
import { closureNotices, forecastClosedNote, forecastFootnote, forecastLine, forecastMore, forecastNoChanges, forecastTitle } from "./messages";

/**
 * The 04:30 buying advice as the owner's message (spec §S5.3): the title, the closures of the
 * next days, then one line per alerted product (at most MAX_ALERT_LINES) and the footnote.
 */

export const MAX_ALERT_LINES = 25;

export function forecastLineFor(locale: BotLocale, p: ProductForecast): string {
  return forecastLine(locale, {
    productName: p.product_name,
    recommendedCrates: p.recommended_crates,
    baselineCrates: p.baseline_crates,
    reasons: p.reasons,
  });
}

export function formatForecastMessage(
  result: ForecastResult,
  { locale, style, maxLines = MAX_ALERT_LINES }: { locale: BotLocale; style: MessageStyle; maxLines?: number },
): string {
  const k = styleKit(style);
  if (result.closed) {
    const note = forecastClosedNote(locale, result.closed.event_name);
    return `${k.bold(note.title)} ${k.text(note.body)}`;
  }
  const title = k.bold(forecastTitle(locale, fmtIsoDate(result.date), result.weekday));
  const head = [title, ...closureNotices(locale, result.closures).map((notice) => k.bold(notice))].join("\n\n");
  if (result.alerts.length === 0) return `${head}\n\n${k.text(forecastNoChanges(locale))}`;

  const shown = result.alerts.slice(0, maxLines).map((p) => `• ${k.text(forecastLineFor(locale, p))}`);
  const hidden = result.alerts.length - shown.length;
  if (hidden > 0) shown.push(k.text(forecastMore(locale, hidden)));
  return `${head}\n\n${shown.join("\n")}\n\n${k.italic(forecastFootnote(locale))}`;
}

import { fmtIsoDate, styleKit, type MessageStyle } from "@/lib/bot/format";
import type { BotLocale } from "@/lib/env";
import type { ForecastResult, ProductForecast } from "./advisor";
import {
  closureNotices,
  forecastClosedNote,
  forecastFootnote,
  forecastGapNotes,
  forecastLine,
  forecastMore,
  forecastNoChanges,
  forecastTitle,
  forecastUsualLine,
  NO_GAPS,
  type ForecastGaps,
} from "./messages";

/**
 * The 04:30 buying advice as the owner's message (spec §S5.3): the title, the closures of the
 * next days, what could not be worked out, then one line per alerted product (at most
 * MAX_ALERT_LINES) and the footnote. When nothing could, the usual order itself.
 */

export const MAX_ALERT_LINES = 25;

/** Said after a product that rests on shelf counts. */
const byCounts = (locale: BotLocale, p: ProductForecast) => (p.counted_daily_grams > 0 ? (locale === "es" ? " (por recuentos)" : " (by shelf counts)") : "");

export function forecastLineFor(locale: BotLocale, p: ProductForecast): string {
  const line = forecastLine(locale, {
    productName: p.product_name,
    recommendedCrates: p.recommended_crates,
    baselineCrates: p.baseline_crates,
    reasons: p.reasons,
  });
  return line + byCounts(locale, p);
}

export function formatForecastMessage(
  result: ForecastResult,
  { locale, style, gaps = NO_GAPS, maxLines = MAX_ALERT_LINES, odd = [] }: { locale: BotLocale; style: MessageStyle; gaps?: ForecastGaps; maxLines?: number; odd?: readonly string[] },
): string {
  const k = styleKit(style);
  // Counts of the last closing that cannot be right: last, where they are not taken for something to buy.
  const look = odd.length === 0 ? "" : `\n\n${[k.bold(locale === "es" ? "Para mirar" : "To check"), ...odd.map((line) => `• ${k.text(line)}`)].join("\n")}`;
  if (result.closed) {
    const note = forecastClosedNote(locale, result.closed.event_name);
    return `${k.bold(note.title)} ${k.text(note.body)}`;
  }
  const title = k.bold(forecastTitle(locale, fmtIsoDate(result.date), result.weekday));
  const usual = result.products.filter((p) => p.recommended_crates > 0).sort((a, b) => b.recommended_crates - a.recommended_crates || a.product_name.localeCompare(b.product_name, "es"));
  const notes = forecastGapNotes(locale, gaps, usual.length > 0).map((note) => k.text(note));
  const head = [title, ...closureNotices(locale, result.closures).map((notice) => k.bold(notice)), ...notes].join("\n\n");
  const list = (lines: readonly string[]) => {
    const shown = lines.slice(0, maxLines).map((line) => `• ${k.text(line)}`);
    const hidden = lines.length - shown.length;
    return [...shown, ...(hidden > 0 ? [k.text(forecastMore(locale, hidden))] : [])].join("\n");
  };
  // With no shop's sales the list is the order itself: the usual one, and what the counts change.
  if (gaps.nothingKnown || gaps.noSales) return (usual.length === 0 ? head : `${head}\n\n${list(usual.map((p) => forecastUsualLine(locale, p.recommended_crates, p.product_name) + byCounts(locale, p)))}`) + look;
  if (result.alerts.length === 0) return `${head}\n\n${k.text(forecastNoChanges(locale, gaps.onUsual.length === 0))}${look}`;
  return `${head}\n\n${list(result.alerts.map((p) => forecastLineFor(locale, p)))}\n\n${k.italic(forecastFootnote(locale, gaps.stockOf, (gaps.byCounts?.length ?? 0) > 0))}${look}`;
}

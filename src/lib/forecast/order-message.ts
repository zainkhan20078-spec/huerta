import { crateWord } from "@/lib/bot/format";
import { fmtIsoDate, styleKit, type MessageStyle } from "@/lib/bot/format";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import type { BotLocale } from "@/lib/env";
import { categoryLabel } from "@/lib/day-close/ledger";
import { formatEur } from "@/lib/money";
import { casesPhrase } from "@/lib/purchase/words";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { WEEKDAY_NAMES_EN, WEEKDAY_NAMES_ES, weekdayOf } from "@/lib/time";
import { alertThreshold, type ForecastResult } from "./advisor";
import { closureNotices, forecastGapNotes, forecastUsualLine, type ForecastGaps } from "./messages";

/**
 * The 04:30 message once he has written something for the day: his order, all of it, in the order of
 * the paper. `view` is the screen's, with his lines over it (applyOrder), so both say the same number.
 */

const CATEGORY_EN: Record<string, string> = { Fruta: "Fruit", Verdura: "Greens", Hortaliza: "Vegetables" };

function totalLine(es: boolean, view: PurchaseView): string {
  const { total, budget, money } = view.order!;
  const packaged = total.packaged ?? 0;
  const crates = es ? casesPhrase(total.crates, packaged) : `${total.crates} ${crateWord(total.crates, "en")}${packaged > 0 ? ` and ${packaged} of packaged goods` : ""}`;
  if (!money || total.priced === 0) return `${crates}.`;
  const sum = formatEur(total.cents / 100);
  let line = es ? `${crates}, ${sum} a los precios de tu última compra.` : `${crates}, ${sum} at the prices of your last purchase.`;
  if (total.unpriced > 0) {
    const one = total.unpriced === 1;
    line = es
      ? `${crates}. Con precio, ${sum}; ${total.unpriced} ${one ? "producto" : "productos"} sin precio: el total real será mayor.`
      : `${crates}. Priced, ${sum}; ${total.unpriced} ${one ? "product has" : "products have"} no price: the real total will be higher.`;
  }
  if (budget.amount === null) return line;
  const limit = formatEur(budget.amount);
  const over = total.cents - Math.round(budget.amount * 100);
  const by = formatEur(Math.abs(over) / 100);
  if (total.unpriced > 0) {
    return over > 0 ? `${line} ${es ? `Presupuesto ${limit}: te pasas al menos ${by}.` : `Budget ${limit}: over by at least ${by}.`}` : line;
  }
  const standing = over > 0 ? (es ? `te pasas ${by}` : `over by ${by}`) : over < 0 ? (es ? `quedan ${by}` : `${by} left`) : es ? "justo lo previsto" : "exactly as planned";
  return `${line} ${es ? "Presupuesto" : "Budget"} ${limit}: ${standing}.`;
}

/** One bracket at most: what was calculated on a number of his, else the usual figure when the change is large. */
function bracket(es: boolean, row: PurchaseRow): string {
  const { calculated, mine } = row.own!;
  if (mine !== null && calculated !== null && calculated !== mine) {
    const word = row.estimate?.estimated ? (es ? "estimado" : "estimated") : es ? "calculado" : "calculated";
    return ` (${word} ${calculated})`;
  }
  const usual = row.usualCrates;
  if (usual !== null && Math.abs(row.crates - usual) >= alertThreshold(usual)) return ` (${es ? "pedido habitual" : "usually"}: ${usual})`;
  return (row.estimate?.counts.length ?? 0) > 0 ? ` (${es ? "por recuentos" : "by shelf counts"})` : "";
}

export function formatOrderMessage(view: PurchaseView, result: ForecastResult, { locale, style, gaps }: { locale: BotLocale; style: MessageStyle; gaps: ForecastGaps }): string {
  const k = styleKit(style);
  const es = locale === "es";
  const weekday = weekdayOf(view.day);
  const title = es
    ? `Tu pedido para hoy, ${WEEKDAY_NAMES_ES[weekday]} ${fmtIsoDate(view.day)}`
    : `Your order for today, ${WEEKDAY_NAMES_EN[weekday]} ${fmtIsoDate(view.day)}`;
  const buy = view.rows.filter((r) => r.crates > 0);
  const known = new Set<string>(CATEGORY_BRACKETS);
  const categories = [...CATEGORY_BRACKETS, ...new Set(buy.map((r) => r.category).filter((c) => !known.has(c)))];
  const blocks = categories.flatMap((category) => {
    const rows = buy.filter((r) => r.category === category).sort((a, b) => a.name.localeCompare(b.name, "es"));
    if (rows.length === 0) return [];
    const crates = rows.reduce((acc, r) => acc + r.crates, 0);
    const name = es ? categoryLabel(category) : (CATEGORY_EN[category] ?? categoryLabel(category));
    return [[k.bold(`${name}, ${crates} ${crateWord(crates, locale)}`), ...rows.map((r) => `• ${k.text(forecastUsualLine(locale, r.crates, r.name) + bracket(es, r))}`)].join("\n")];
  });
  const odd = (view.oddCounts ?? []).map((c) => `• ${k.text(es ? `${c.shop}, ${c.product}: ${c.words} Se puede anular en Compra.` : `${c.shop}, ${c.product}: check the count. It can be taken back in Compra.`)}`);
  const look = view.rows
    .filter((r) => (r.own?.marked && r.own.calculated !== null) || (r.kept !== undefined && r.crates > 0))
    .sort((a, b) => a.name.localeCompare(b.name, "es"))
    .map((r) => {
      if (r.kept !== undefined) return `• ${k.text(es ? `${r.name}: pediste ${r.crates}. ${r.kept}.` : `${r.name}: you ordered ${r.crates}, and its minimum no longer asks for it.`)}`;
      const now = r.own!.calculated!;
      return `• ${k.text(es ? `${r.name}: pediste ${r.crates} y ahora ${now === 1 ? "sale" : "salen"} ${now}.` : `${r.name}: you ordered ${r.crates} and it now comes to ${now}.`)}`;
    });
  return [
    k.bold(title),
    k.text(totalLine(es, view)),
    ...closureNotices(locale, result.closures).map((notice) => k.bold(notice)),
    ...forecastGapNotes(locale, gaps, true).map((note) => k.text(note)),
    ...(blocks.length > 0 ? blocks : [k.text(es ? "Nada que comprar." : "Nothing to buy.")]),
    ...(look.length + odd.length > 0 ? [[k.bold(es ? "Para mirar" : "To check"), ...look, ...odd].join("\n")] : []),
  ].join("\n\n");
}

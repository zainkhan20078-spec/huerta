import { closingDayAt, shortDay } from "@/lib/closing/closing-day";
import { notChecked, verdict } from "@/lib/closing/cash-words";
import { AFTER_LAST_SALE, eveningOf, type Evening } from "@/lib/closing/status";
import { CLOSING_STEPS, type ClosingOverview } from "@/lib/closing/types";
import { closedAtText, missingList } from "@/lib/closing/words";
import type { FeatureKey } from "@/lib/features/registry";
import { addDays, madridParts } from "@/lib/time";
import { DAY_CLOSE_PATH } from "./day";
import { STEP_SWITCHES } from "./shop-evening";

/** Resumen: which shops have closed and whether the drawer fits, one line a shop (decision 73). Pure. */

type Shop = ClosingOverview["shops"][number];

export interface ClosingLine {
  shopId: number;
  text: string;
  /** Somebody may want to look. */
  warn: boolean;
  /** To the shop's evening in Cierre; null where that screen is off. */
  href: string | null;
}

export interface ClosingLines {
  title: string;
  lines: ClosingLine[];
}

export interface ClosingLineOptions {
  /** The evening these shops are of. */
  day: string;
  nameOf: (shopId: number) => string;
  on: (key: FeatureKey, shopId: number) => boolean;
  /** Whether Cierre is there to go to. */
  href: boolean;
  /** It is the next morning: shown only if something is missing. */
  before?: boolean;
  /** Whether Cierre has something to say of what was typed for that drawer (decision 100). */
  look?: (shopId: number) => boolean;
}

/** Until noon the evening before is still news; null otherwise (before six it is still that evening). */
export function eveningBefore(now: Date): string | null {
  const { hour } = madridParts(now);
  return hour >= 6 && hour < 12 ? addDays(closingDayAt(now), -1) : null;
}

/** What the drawer says, and whether that is worth a look. Nothing where the shop does not count it. */
function money(cash: Shop["cash"], look: boolean): { text: string; warn: boolean; missing?: true } {
  if (cash.status === "none") return { text: "El dinero está sin contar.", warn: true };
  if (cash.status === "unknown" || cash.difference === null) {
    // An everyday state: it is typed when the bank has it. Never amber (decisions 16 and 83).
    if (notChecked(cash) === "falta el Bizum") return { text: "Falta el Bizum.", warn: false, missing: true };
    const why = notChecked(cash).replace(/^sin comprobar(: )?/, "");
    return { text: why ? `El dinero está sin comprobar: ${why}.` : "El dinero está sin comprobar.", warn: true };
  }
  if (cash.status === "ok" && look) return { text: "El dinero cuadra, pero hay algo que mirar.", warn: true };
  if (cash.status === "ok") return { text: "El dinero cuadra.", warn: false };
  const { text, amber } = verdict(cash.difference);
  return { text: `En el dinero ${text.charAt(0).toLowerCase()}${text.slice(1)}${look ? ", y hay algo que mirar" : ""}.`, warn: amber || look };
}

function line(shop: Shop, { day, nameOf, on, href, look }: ClosingLineOptions): { line: ClosingLine; missing: boolean } {
  const name = nameOf(shop.shop_id);
  const to = href ? `${DAY_CLOSE_PATH}?dia=${day}&tienda=${shop.shop_id}` : null;
  if (shop.finished_at === null) return { line: { shopId: shop.shop_id, text: `${name} no ha cerrado.`, warn: false, href: to }, missing: true };
  const evening: Evening = eveningOf(shop, { steps: CLOSING_STEPS.filter((id) => on(STEP_SWITCHES[id], shop.shop_id)), actor: "owner", current: true, tillOn: shop.till_on });
  const at = closedAtText(shop.finished_at, day);
  const words = [`${name} cerró ${at.charAt(0).toLowerCase()}${at.slice(1)}`];
  // What the shop had to say after its last sale; the drawer has a sentence of its own.
  const left = evening.missing.filter((id) => AFTER_LAST_SALE.includes(id) && id !== "cash_count");
  if (left.length > 0) words.push(`Falta ${missingList(left)}.`);
  const drawer = on("cash_count", shop.shop_id) ? money(shop.cash, look?.(shop.shop_id) ?? false) : null;
  if (drawer) words.push(drawer.text);
  const missing = drawer?.warn === true || drawer?.missing === true || evening.missing.some((id) => AFTER_LAST_SALE.includes(id));
  return { line: { shopId: shop.shop_id, text: words.join(" "), warn: left.length > 0 || drawer?.warn === true, href: to }, missing };
}

/** null when there is nothing to say: today until the first shop has closed, the evening before when nothing is missing. */
export function closingLines(shops: readonly Shop[], options: ClosingLineOptions): ClosingLines | null {
  const listed = shops.filter((s) => s.state !== "closed" && options.on("close_shop", s.shop_id));
  const all = listed.map((s) => line(s, options));
  const worth = options.before ? all.some((l) => l.missing) : listed.some((s) => s.finished_at !== null);
  if (!worth) return null;
  return { title: options.before ? `Anoche, ${shortDay(options.day)}` : "Cierre de las tiendas", lines: all.map((l) => l.line) };
}

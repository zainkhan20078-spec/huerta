/**
 * What the server writes into a page that may be stored (CopyMark.tsx), and what the device reads there. A page without
 * the mark is never stored: the PIN screen, an error, a till whose products could not be read, a page that stopped half-way.
 */

export interface PageMark {
  kind: "till" | "purchase";
  who: string;
  label: string;
  /** When the server drew the page. */
  at: number;
  /** When the session it was drawn in ends. */
  sessionEnds: number;
}

export type CopyMark = PageMark | "off";

export const MARK_ATTRIBUTE = "data-huerta-copy";

const HOUR_MS = 60 * 60_000;
/** Prices older than this are not sold at: from Saturday evening to Tuesday evening, a long weekend. */
export const TILL_COPY_MS = 72 * HOUR_MS;
/** From one afternoon's look at "Compra" to the market of the next morning. */
export const PURCHASE_COPY_MS = 24 * HOUR_MS;

/** When a browser was last the till of a shop's staff. */
export const SHOP_TABLET_KEY = "huerta.shop-tablet";
export const SHOP_TABLET_MS = 30 * 24 * HOUR_MS;

/**
 * Until when a copy opens. The owner's list on a tablet that staff use lives no longer than his session: switching the
 * network off shows nobody more than they would see with it.
 */
export function endOf(mark: PageMark, shopTablet: boolean): number {
  if (mark.kind === "till") return mark.at + TILL_COPY_MS;
  const end = mark.at + PURCHASE_COPY_MS;
  return shopTablet ? Math.min(end, mark.sessionEnds) : end;
}

/** The value of the attribute. */
export const markText = (mark: CopyMark): string => (mark === "off" ? "off" : encodeURIComponent(JSON.stringify(mark)).replaceAll("'", "%27"));

export function markOf(html: string): CopyMark | null {
  const raw = new RegExp(`<div hidden="" ${MARK_ATTRIBUTE}="([^"]*)"`).exec(html)?.[1];
  if (raw === undefined) return null;
  if (raw === "off") return "off";
  try {
    const mark = JSON.parse(decodeURIComponent(raw)) as Partial<PageMark>;
    const { kind, who, label, at, sessionEnds } = mark;
    if ((kind !== "till" && kind !== "purchase") || typeof who !== "string" || typeof label !== "string" || !Number.isFinite(at) || !Number.isFinite(sessionEnds)) return null;
    return mark as PageMark;
  } catch {
    return null;
  }
}

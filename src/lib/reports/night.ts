import { eveningOf } from "@/lib/closing/status";
import { hiddenShortage } from "@/lib/closing/drawer-history";
import { typedDifference, type TypedDifference } from "@/lib/closing/typed-figures";
import { CLOSING_STEPS, type CashDay, type ClosingOverview, type ClosingStepId } from "@/lib/closing/types";
import { STEP_SWITCHES } from "@/lib/day-close/shop-evening";
import { markOf } from "@/lib/closing/mark";
import type { FeatureKey } from "@/lib/features/registry";
import { toCents } from "@/lib/money";
import type { ShopDay } from "@/lib/shop-day";
import type { Told, ToldShop } from "./told";

/**
 * The evening of every shop as the messages tell it: who has closed, the money, the drawer, the waste. Pure; the
 * rows come from loadNight (./night-data.ts), the words are in ./night-format.ts.
 */

/** A count that could not be right by the record (night-counts.ts). Grams. */
export interface NightCount {
  shopId: number;
  productId: string;
  counted: number;
  record: number;
  /** Of `record`, what had no price then. */
  unpriced?: { grams: number; crates: number };
  tillOn: boolean;
  /** "¿Seguro?" was answered "Sí, es así". */
  asked: boolean;
}

export interface NightShop {
  id: number;
  name: string;
  /** "Cerrar tienda" is on and the shop is not known to be shut: the message waits for it. */
  expected: boolean;
  /** Expected, and not closed yet. */
  open: boolean;
  closedAt: string | null;
  /** Only the owner said that it had closed: he needs no message about it. */
  byOwner: boolean;
  /** It did not open that day. */
  shut: boolean;
  day: ShopDay | undefined;
  told: ToldShop;
  missing: ClosingStepId[];
  /** "A las 22:00 faltaban 50,00 €…": a shortage the evening does not show any more. */
  hidden: { cents: number; at: string } | null;
  /** A card or Bizum total that its own tickets do not have. */
  typed: TypedDifference | null;
  /** Waste somebody has to look at. */
  doubtful: Array<{ product: string; grams: number | null; units: number | null }>;
  /** Counts somebody has to look at. */
  oddCounts: Array<Omit<NightCount, "shopId" | "productId"> & { product: string }>;
}

export interface Night {
  date: string;
  /** A shop closes with the tablet. If none does, the message is the released one, at 21:30. */
  closes: boolean;
  shops: NightShop[];
  /** Nobody recorded anything anywhere, and nobody has said on which days the shops open. */
  silent: boolean;
}

export interface NightRows {
  date: string;
  shops: ReadonlyArray<{ id: number; name: string }>;
  overview: ClosingOverview["shops"];
  days: readonly ShopDay[];
  /** Who sent "Terminar", per shop. */
  finishes: ReadonlyArray<{ shop_id: number; actor: string }>;
  nameOf: (productId: string) => string;
  /** What each drawer came to (cash_days). Left out: nothing. */
  histories?: ReadonlyMap<number, CashDay["history"]>;
  /** The same drawers with what was typed beside the tickets. Left out: nothing. */
  drawers?: ReadonlyMap<number, CashDay | null>;
  /** Left out: none. */
  oddCounts?: readonly NightCount[];
  on: (key: FeatureKey, shopId: number) => boolean;
}

export function buildNight({ date, shops, overview, days, finishes, nameOf, on, oddCounts = [], histories, drawers }: NightRows): Night {
  const made = shops.map(({ id, name }): NightShop => {
    const closing = overview.find((c) => c.shop_id === id);
    const day = days.find((d) => d.shop_id === id);
    const recorded = closing !== undefined && (closing.finished_at !== null || closing.tickets.count > 0 || closing.waste.length > 0 || closing.counted.length > 0 || closing.booking !== null || closing.movements.length > 0 || closing.cash.status !== "none");
    const shut = (day?.state === "closed" || closing?.state === "closed") && !recorded;
    const expected = on("close_shop", id) && !shut;
    const closedAt = closing?.finished_at ?? null;
    const evening = closing && eveningOf(closing, { steps: CLOSING_STEPS.filter((step) => on(STEP_SWITCHES[step], id)), actor: "owner", current: true, tillOn: closing.till_on });
    const waste = closing?.waste.filter((w) => w.voided_at === null) ?? [];
    const cash = closing?.cash;
    // Nothing sold so far is not known to be nothing: at night a shop without a ticket has no figure, never a zero.
    const money = day === undefined || day.revenue === null || (day.state === "not_yet" && day.booking_id === null) ? null : toCents(day.revenue);
    const hidden = on("cash_count", id) ? hiddenShortage(histories?.get(id) ?? []) : null;
    const drawer = drawers?.get(id) ?? null;
    const differs = on("cash_count", id) && drawer ? typedDifference(drawer) : null;
    // While tickets are on their way it is not said: it may be nothing.
    const typed = differs?.waiting ? null : differs;
    const mine = finishes.filter((f) => f.shop_id === id);
    return {
      id,
      name,
      expected,
      open: expected && closedAt === null,
      closedAt,
      byOwner: mine.length > 0 && mine.every((f) => f.actor === "owner"),
      shut,
      day,
      told: {
        open: expected && closedAt === null,
        money,
        cash: !on("cash_count", id) || cash === undefined ? null : cash.status === "none" ? { status: "none", difference: null } : { status: cash.missing.includes("bizum") && cash.status === "unknown" ? "no_bizum" : cash.status, difference: cash.difference === null ? null : toCents(cash.difference) },
        ...(hidden === null ? {} : { hid: hidden.cents }),
        ...(typed === null ? {} : { typed: typed.parts.reduce((sum, p) => sum + p.typed - p.tickets, 0) }),
        waste: waste.reduce((sum, w) => sum + (w.grams ?? 0), 0),
        ...(waste.some((w) => w.units !== null) && { wasteUnits: waste.reduce((sum, w) => sum + (w.units ?? 0), 0) }),
        counts: on("shelf_count", id) && closing?.to_count ? [Math.min(closing.count_list === null ? closing.counted.length : closing.counted.filter((c) => closing.count_list?.includes(c.product_id)).length, closing.to_count), closing.to_count] : null,
      },
      missing: expected ? (evening?.missing ?? []) : [],
      hidden,
      typed,
      doubtful: waste.filter((w) => markOf(w)?.warn && !w.late).map((w) => ({ product: nameOf(w.product_id), grams: w.grams, units: w.units })),
      oddCounts: on("shelf_count", id) ? oddCounts.filter((c) => c.shopId === id).map(({ productId, counted, record, unpriced, tillOn, asked }) => ({ product: nameOf(productId), counted, record, ...(unpriced && { unpriced }), tillOn, asked })) : [],
    };
  });
  const something = (s: NightShop) => s.shut || s.closedAt !== null || s.told.money !== null || s.told.waste > 0 || (s.told.wasteUnits ?? 0) > 0 || (s.told.cash !== null && s.told.cash.status !== "none") || (s.told.counts?.[0] ?? 0) > 0;
  return {
    date,
    closes: shops.some((s) => on("close_shop", s.id)),
    shops: made,
    silent: !made.some(something) && made.every((s) => s.day === undefined || s.day.opening === "unset"),
  };
}

export const toldOf = (night: Night): Told => Object.fromEntries(night.shops.map((s) => [String(s.id), s.told]));

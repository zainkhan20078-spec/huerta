import { describe, expect, it } from "vitest";
import { totalShopDays, type ShopDay } from "@/lib/shop-day";

/**
 * Whom a sum of shops leaves out (decision 30). Every case has two shops with 812,40 and 745,10, and a third
 * that sells on its scale: whatever is not known of it, the sum says so, or 1.557,50 of two shops reads as all three.
 */

const SATURDAY = "2026-12-26";
const SUNDAY = "2026-12-27";
const MONDAY = "2026-12-28";

const shop = (shop_id: number, day: string, o: Partial<ShopDay> = {}): ShopDay => ({
  shop_id, day, state: "detail", opening: "open", today: false, first_record: "2026-12-01", part_day: false, sells_on: "till", revenue: 0, tickets: 0,
  booking_id: null, covers_from: null, covers_to: null, scale_unused: false, lines: 0, gross_margin_eur: null, margin: null, cost_known_revenue: null, lines_without_cost: 0, ...o,
});
const others = (day: string) => [shop(1, day, { revenue: 812.4, tickets: 80 }), shop(2, day, { revenue: 745.1, tickets: 74 })];
/** The third shop's day under a total typed for `from` to `to`: its money stands on the last one. */
const typed = (day: string, revenue: number | null, from = day, to = day) =>
  shop(3, day, { state: "total", sells_on: "scale", revenue, tickets: null, booking_id: "b", covers_from: from, covers_to: to });

describe("the money of a shop that is not in the sum", () => {
  const left = (days: readonly ShopDay[]) => {
    const { revenue, revenueWithout } = totalShopDays(days);
    return [revenue, revenueWithout];
  };

  it("is nobody's when the total is known", () => {
    expect(left([...others(MONDAY), typed(MONDAY, 592.4)])).toEqual([2149.9, []]);
  });

  it("is named when nothing was typed, or what was typed cannot be worked out", () => {
    expect(left([...others(MONDAY), shop(3, MONDAY, { state: "missing", sells_on: "scale", revenue: null, tickets: null })])).toEqual([1557.5, [3]]);
    expect(left([...others(MONDAY), typed(MONDAY, null)])).toEqual([1557.5, [3]]);
  });

  it("is named on a day whose total was typed with a later one, and not once both days are added up", () => {
    const saturday = typed(SATURDAY, null, SATURDAY, MONDAY);
    const monday = typed(MONDAY, 1204.8, SATURDAY, MONDAY);
    expect(left([...others(SATURDAY), saturday])).toEqual([1557.5, [3]]);
    expect(left([saturday, monday])).toEqual([1204.8, []]);
    // The Sunday between them it was shut: that is not missing.
    expect(left([saturday, shop(3, SUNDAY, { state: "closed", revenue: null, tickets: null }), monday])).toEqual([1204.8, []]);
    expect(left([saturday, { ...monday, revenue: null }])).toEqual([null, [3]]);
  });

  it("is named when only the morning's tickets of that day are in the sum", () => {
    // The tablet charged 20,00 until 13:00; what the scale took afterwards was typed on Monday.
    const saturday = typed(SATURDAY, 20, SATURDAY, MONDAY);
    expect(left([...others(SATURDAY), saturday])).toEqual([1577.5, [3]]);
    expect(left([saturday, typed(MONDAY, 1204.8, SATURDAY, MONDAY)])).toEqual([1224.8, []]);
  });
});

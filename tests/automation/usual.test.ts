import { describe, expect, it } from "vitest";
import type { CalendarEventRow } from "@/lib/forecast/advisor";
import { usualOrders } from "@/lib/forecast/usual";

/** LMO.md O6: the usual order is the average of the days he bought it, fiestas left out. Invented purchases. */

const event = (event_date: string, event_name: string, demand_multiplier: number, o: Partial<CalendarEventRow> = {}): CalendarEventRow => ({
  event_date, event_name, demand_multiplier, affected_categories: [], affected_product_ids: [], shops_closed: false, ...o,
});
const product = (id: string, category = "Fruta") => ({ product_id: id, category_bracket: category });
const bought = (id: string, days: string[], crates: number[]) => days.flatMap((day, i) => (crates[i] > 0 ? [{ product_id: id, day, crates: crates[i] }] : []));

const THURSDAYS = ["2026-12-10", "2026-12-17", "2026-12-24", "2026-12-31"];
const TUESDAYS = ["2027-02-02", "2027-02-09", "2027-02-16", "2027-02-23"];
const FIESTAS = [event("2026-12-24", "Nochebuena", 1.3, { affected_product_ids: ["uva"] }), event("2026-12-31", "Nochevieja – uvas", 3.5, { affected_product_ids: ["uva"] })];

describe("the usual order", () => {
  it("leaves out the days the calendar changed that product's demand", () => {
    const usual = usualOrders(bought("uva", THURSDAYS, [3, 2, 12, 40]), [product("uva")], FIESTAS);
    expect(usual.get("uva")).toEqual({ crates: 3, average: 3, bought: 2, of: 2 });
  });

  it("is the average of the days it was bought on", () => {
    const rows = [...bought("lechuga", TUESDAYS, [3, 3, 3, 3]), ...bought("ajo", TUESDAYS, [0, 2, 0, 0]), ...bought("kiwi", TUESDAYS, [4, 0, 6, 0])];
    const usual = usualOrders(rows, [product("lechuga"), product("ajo"), product("kiwi"), product("pera")], []);
    expect(usual.get("lechuga")).toEqual({ crates: 3, average: 3, bought: 4, of: 4 });
    // Bought on fewer than half of those days: not in the order, and said apart.
    expect(usual.get("ajo")).toEqual({ crates: null, average: 2, bought: 1, of: 4 });
    expect(usual.get("kiwi")).toEqual({ crates: 5, average: 5, bought: 2, of: 4 });
    expect(usual.has("pera")).toBe(false);
  });
});

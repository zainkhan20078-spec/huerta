import { describe, expect, it } from "vitest";
import { computeForecast, type CalendarEventRow, type ForecastInputRow } from "@/lib/forecast/advisor";
import { stillToSell, withClosingStock, type OpenDay } from "@/lib/forecast/closing-stock";

/**
 * The list for tomorrow, read while today is still selling: it subtracts the stock there will be
 * at closing, not this morning's full shelves. Closed, it is the 04:30 message's list.
 */

const GRAPE = "11111111-1111-4111-8111-111111111111";
const LEEK = "22222222-2222-4222-8222-222222222222";
/** A Wednesday and the Thursday after it: neither has a weekday factor. */
const TODAY = "2026-12-16";
const TOMORROW = "2026-12-17";

/** 40 kg a day, in crates of 5 kg. */
const row = (over: Partial<ForecastInputRow> = {}): ForecastInputRow => ({
  product_id: GRAPE,
  product_name: "Uva Blanca",
  category_bracket: "Fruta",
  default_crate_weight_grams: 5_000,
  grams_sold_7d: 280_000,
  open_days_7d: 7,
  current_stock_grams: 0,
  configured_baseline_crates: 9,
  historical_baseline_crates: null,
  ...over,
});

const event = (over: Partial<CalendarEventRow>): CalendarEventRow => ({ event_date: TODAY, event_name: "Nochebuena", demand_multiplier: 1, affected_categories: [], affected_product_ids: [], shops_closed: false, ...over });

interface Moment {
  /** On the shelves after this morning's delivery. */
  delivered: number;
  sold: number;
  today?: string;
  tomorrow?: string;
  events?: CalendarEventRow[];
  closed?: boolean;
}

/** Tomorrow's grapes, read when `sold` of what was delivered has gone. */
function list({ delivered, sold, today = TODAY, tomorrow = TOMORROW, events = [], closed = false }: Moment) {
  const rows = [row({ current_stock_grams: delivered - sold })];
  const open: OpenDay = { date: today, rows, events, sold: new Map([[GRAPE, sold]]) };
  const result = computeForecast(tomorrow, withClosingStock(rows, closed ? null : open), events);
  return { crates: result.products[0]?.recommended_crates ?? 0, stock: result.products[0]?.current_stock_grams, message: computeForecast(tomorrow, rows, events) };
}

describe("the stock at closing, before computeForecast", () => {
  it("fills the list in the early morning, when the whole delivery is still there", () => {
    // 60 kg delivered, 40 kg expected today: 20 kg at closing. Tomorrow needs 44 kg: 24 kg, 5 crates.
    expect(list({ delivered: 60_000, sold: 0 })).toMatchObject({ crates: 5, stock: 20_000 });
    // Without the step the full shelves would leave nothing to buy.
    expect(list({ delivered: 60_000, sold: 0, closed: true }).crates).toBe(0);
  });

  it("does not move while the day sells as expected: morning, midday, evening and closed give one list", () => {
    const hours = [0, 9_000, 21_500, 38_000, 40_000].map((sold) => list({ delivered: 60_000, sold }));
    expect(hours.map((h) => h.crates)).toEqual([5, 5, 5, 5, 5]);
    expect(list({ delivered: 60_000, sold: 40_000, closed: true }).crates).toBe(5);
  });

  it("still counts on the expected sales on a slow day, and corrects itself at closing", () => {
    expect(list({ delivered: 60_000, sold: 10_000 }).crates).toBe(5);
    // 50 kg were left in the end: nothing to buy.
    expect(list({ delivered: 60_000, sold: 10_000, closed: true }).crates).toBe(0);
  });

  it("takes nothing more off once more was sold than expected", () => {
    // A very busy day: 52 kg sold of 40 expected, 8 kg left. 44 − 8 = 36 kg, 8 crates.
    for (const closed of [false, true]) expect(list({ delivered: 60_000, sold: 52_000, closed })).toMatchObject({ crates: 8, stock: 8_000 });
  });

  it("never goes below an empty shelf", () => {
    // 10 kg left and 40 still expected: tomorrow's whole 44 kg, 9 crates, not 74 kg.
    expect(list({ delivered: 10_000, sold: 0 })).toMatchObject({ crates: 9, stock: 0 });
  });

  it("expects a holiday eve to sell what the formula says of it", () => {
    const eve = { today: "2026-12-24", tomorrow: "2026-12-26", events: [event({ event_date: "2026-12-24", demand_multiplier: 1.4 }), event({ event_date: "2026-12-25", event_name: "Navidad", shops_closed: true })] };
    // 40 × 1.4 = 56 kg expected on the Thursday: 60 − 56 = 4 kg at closing. The Saturday sells 52 kg: 57.2 − 4, 11 crates.
    expect(list({ delivered: 60_000, sold: 0, ...eve })).toMatchObject({ crates: 11, stock: 4_000 });
    expect(list({ delivered: 60_000, sold: 56_000, closed: true, ...eve }).crates).toBe(11);
  });

  it("uses today's own weekday, not tomorrow's", () => {
    // A Thursday (×1) before a Friday (×1.30): 40 kg expected today, 57.2 kg to have tomorrow.
    expect(list({ delivered: 60_000, sold: 0, today: "2026-12-17", tomorrow: "2026-12-18" })).toMatchObject({ stock: 20_000, crates: 8 });
  });

  it("expects nothing on a day the shops are closed", () => {
    const holiday = { events: [event({ event_name: "Navidad", shops_closed: true })] };
    expect(stillToSell({ date: TODAY, rows: [row()], events: holiday.events, sold: new Map() }).size).toBe(0);
    expect(list({ delivered: 60_000, sold: 0, ...holiday }).stock).toBe(60_000);
    // Nor is there anything to buy for a closed day.
    expect(list({ delivered: 60_000, sold: 0, events: [event({ event_date: TOMORROW, shops_closed: true })] }).crates).toBe(0);
  });

  it("is the 04:30 message's list, to the last field, once closed", () => {
    const rows = [row({ current_stock_grams: 13_370 }), row({ product_id: LEEK, product_name: "Puerro", category_bracket: "Verdura", current_stock_grams: -200, configured_baseline_crates: null })];
    expect(withClosingStock(rows, null)).toBe(rows);
    expect(computeForecast(TOMORROW, withClosingStock(rows, null), [])).toEqual(computeForecast(TOMORROW, rows, []));
  });

  it("leaves a product alone that today's figures do not know", () => {
    const rows = [row({ product_id: LEEK, current_stock_grams: 7_000 })];
    expect(withClosingStock(rows, { date: TODAY, rows: [row()], events: [], sold: new Map() })[0].current_stock_grams).toBe(7_000);
  });
});

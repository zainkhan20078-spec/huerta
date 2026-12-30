import { describe, expect, it } from "vitest";
import {
  alertThreshold,
  computeForecast,
  dayOfWeekFactorPercent,
  eventAppliesTo,
  forecastProduct,
  pickFiesta,
  resolveBaseline,
  upcomingClosures,
  type CalendarEventRow,
  type ForecastInputRow,
} from "@/lib/forecast/advisor";
import { loadEvents, loadProducts, readAdvice } from "@/lib/forecast/data";
import { forecastLineFor, formatForecastMessage } from "@/lib/forecast/format";
import { DbError } from "@/lib/supabase/read";
import { createFakeSupabase, opArgs } from "./support/fakes";

const WED = "2026-12-16"; // Wednesday (factor 1.00)
const TUE = "2026-12-15"; // Tuesday (0.85)
const SAT = "2026-12-19"; // Saturday (1.30)

let seq = 0;
function product(overrides: Partial<ForecastInputRow> = {}): ForecastInputRow {
  seq += 1;
  return {
    product_id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    product_name: `Producto ${seq}`,
    category_bracket: "Fruta",
    default_crate_weight_grams: 10000,
    grams_sold_7d: 70000, // 10 kg/day
    open_days_7d: 7,
    current_stock_grams: 0,
    configured_baseline_crates: null,
    historical_baseline_crates: null,
    ...overrides,
  };
}

function event(overrides: Partial<CalendarEventRow> = {}): CalendarEventRow {
  return {
    event_date: "2026-12-18",
    event_name: "Fiesta",
    demand_multiplier: 2,
    affected_categories: [],
    affected_product_ids: [],
    shops_closed: false,
    ...overrides,
  };
}

describe("day-of-week factor", () => {
  it("is +30% Fri/Sat, -15% Mon/Tue, 1.00 otherwise", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(dayOfWeekFactorPercent)).toEqual([100, 85, 85, 100, 100, 130, 130]);
    expect(forecastProduct(SAT, product(), []).day_of_week_factor).toBe(1.3);
    expect(forecastProduct(TUE, product(), []).day_of_week_factor).toBe(0.85);
  });
});

describe("fiesta multiplier", () => {
  const p = { product_id: "00000000-0000-4000-8000-0000000000aa", category_bracket: "Fruta" };

  it("applies to listed products, listed categories, or everything when both lists are empty", () => {
    expect(eventAppliesTo(event(), p)).toBe(true);
    expect(eventAppliesTo(event({ affected_product_ids: [p.product_id.toUpperCase()] }), p)).toBe(true);
    expect(eventAppliesTo(event({ affected_categories: ["Fruta"] }), p)).toBe(true);
    expect(eventAppliesTo(event({ affected_categories: ["Verdura"] }), p)).toBe(false);
    expect(eventAppliesTo(event({ affected_product_ids: ["00000000-0000-4000-8000-0000000000bb"] }), p)).toBe(false);
  });

  it("only looks at events in [D, D+4] and keeps the highest multiplier", () => {
    const events = [
      event({ event_date: "2026-12-15", event_name: "Ayer", demand_multiplier: 9 }),
      event({ event_date: "2026-12-21", event_name: "Lejos", demand_multiplier: 9 }), // D+5
      event({ event_date: "2026-12-20", event_name: "Domingo", demand_multiplier: 1.5 }), // D+4
      event({ event_date: "2026-12-16", event_name: "Hoy", demand_multiplier: 1.2 }), // D
    ];
    expect(pickFiesta(WED, events, p)).toEqual({
      hundredths: 150,
      event: { event_name: "Domingo", event_date: "2026-12-20", days_until: 4, shops_closed: false },
    });
  });

  it("prefers the nearest event on ties and treats a winning multiplier of exactly 1.00 as neutral", () => {
    const tie = [event({ event_date: "2026-12-19", event_name: "B", demand_multiplier: 2 }), event({ event_date: "2026-12-17", event_name: "A", demand_multiplier: 2 })];
    expect(pickFiesta(WED, tie, p).event?.event_name).toBe("A");
    expect(pickFiesta(WED, [event({ demand_multiplier: 1 })], p)).toEqual({ hundredths: 100, event: null });
  });

  it("applies a lone demand-reducing event (multiplier < 1.00)", () => {
    expect(pickFiesta(WED, [event({ event_name: "Puente", demand_multiplier: 0.7 })], p)).toEqual({
      hundredths: 70,
      event: { event_name: "Puente", event_date: "2026-12-18", days_until: 2, shops_closed: false },
    });
    // Highest multiplier wins: a neutral 1.00 closure next to a 0.70 event resolves to neutral.
    const mixed = [event({ event_name: "Puente", demand_multiplier: 0.7 }), event({ event_date: "2026-12-17", event_name: "Cierre", demand_multiplier: 1, shops_closed: true })];
    expect(pickFiesta(WED, mixed, p)).toEqual({ hundredths: 100, event: null });
    // ...and a spike beats a reduction.
    expect(pickFiesta(WED, [event({ event_name: "Puente", demand_multiplier: 0.7 }), event({ event_name: "Pico", demand_multiplier: 1.2 })], p).hundredths).toBe(120);
  });

  it("lowers the recommendation and says why for a demand-reducing event", () => {
    // 10 kg × 1.00 × 0.70 × 1.10 = 7.7 kg -> 7 700 g -> 1 crate of 10 kg (vs 2 without the event).
    const f = forecastProduct(WED, product({ product_name: "Melón", configured_baseline_crates: 2 }), [event({ event_name: "Puente de agosto", demand_multiplier: 0.7 })]);
    expect(f).toMatchObject({ fiesta_multiplier: 0.7, expected_demand_grams: 7000, recommended_grams: 7700, recommended_crates: 1 });
    expect(f.alert_reasons).toEqual(["fiesta"]);
    expect(f.reasons).toContainEqual({ kind: "fiesta", eventName: "Puente de agosto", daysUntil: 2, shopsClosed: false, trend: "slow" });
    expect(forecastLineFor("es", f)).toBe("Compra 1 caja de Melón en vez de 2 — menos ventas por Puente de agosto en 2 días");
    expect(forecastLineFor("en", f)).toBe("Buy 1 crate of Melón instead of 2 — Puente de agosto slowdown in 2 days");
  });

  it("includes upcoming closures (pre-closure rush)", () => {
    const f = forecastProduct(WED, product(), [event({ event_date: "2026-12-17", event_name: "Cierre", demand_multiplier: 1.4, shops_closed: true })]);
    expect(f.fiesta_multiplier).toBe(1.4);
    expect(f.fiesta).toEqual({ event_name: "Cierre", event_date: "2026-12-17", days_until: 1, shops_closed: true });
    expect(forecastLineFor("es", f)).toContain("cierre por Cierre mañana");
  });
});

describe("recommendation math", () => {
  it("applies the 1.10 buffer exactly (no float ceil artefacts) and rounds up to whole crates", () => {
    // 10 kg/day × 1.00 × 1.00 × 1.10 = 11 000 g exactly (10000 * 1.1 = 11000.000000000002 in floats).
    const f = forecastProduct(WED, product(), []);
    expect(f.avg_daily_grams_7d).toBe(10000);
    expect(f.expected_demand_grams).toBe(10000);
    expect(f.recommended_grams).toBe(11000);
    expect(f.recommended_crates).toBe(2);
    expect(forecastProduct(WED, product({ default_crate_weight_grams: 11000 }), []).recommended_crates).toBe(1);
    expect(forecastProduct(WED, product({ default_crate_weight_grams: 10999 }), []).recommended_crates).toBe(2);
  });

  it("subtracts stock and never goes below zero", () => {
    expect(forecastProduct(WED, product({ current_stock_grams: 4000 }), []).recommended_grams).toBe(7000);
    const surplus = forecastProduct(WED, product({ current_stock_grams: 50000 }), []);
    expect(surplus.recommended_grams).toBe(0);
    expect(surplus.recommended_crates).toBe(0);
  });

  it("multiplies weekday and fiesta factors", () => {
    // 10 kg × 1.30 × 3.50 × 1.10 = 50.05 kg -> 50 050 g -> 6 crates of 10 kg.
    const f = forecastProduct(SAT, product(), [event({ event_date: SAT, demand_multiplier: 3.5 })]);
    expect(f.expected_demand_grams).toBe(45500);
    expect(f.recommended_grams).toBe(50050);
    expect(f.recommended_crates).toBe(6);
  });

  it("averages over open days only (min 1)", () => {
    expect(forecastProduct(WED, product({ grams_sold_7d: 60000, open_days_7d: 6 }), []).avg_daily_grams_7d).toBe(10000);
    expect(forecastProduct(WED, product({ grams_sold_7d: 5000, open_days_7d: 0 }), []).open_days_7d).toBe(1);
  });
});

describe("baseline and alerts", () => {
  it("prefers the configured baseline, then the rounded historical one", () => {
    expect(resolveBaseline({ configured_baseline_crates: 5, historical_baseline_crates: 9.6 })).toEqual({ crates: 5, source: "configured" });
    expect(resolveBaseline({ configured_baseline_crates: null, historical_baseline_crates: 6.5 })).toEqual({ crates: 7, source: "historical" });
    expect(resolveBaseline({ configured_baseline_crates: null, historical_baseline_crates: null })).toEqual({ crates: null, source: null });
  });

  it("alerts when |delta| >= max(2, ceil(15% of baseline))", () => {
    expect(alertThreshold(4)).toBe(2);
    expect(alertThreshold(20)).toBe(3);
    expect(alertThreshold(70)).toBe(11);
    // recommended 2 crates
    expect(forecastProduct(WED, product({ configured_baseline_crates: 3 }), []).alert).toBe(false); // delta 1
    const f = forecastProduct(WED, product({ configured_baseline_crates: 4 }), []); // delta -2
    expect(f).toMatchObject({ delta_crates: -2, alert_threshold_crates: 2, alert: true, alert_level: "action", alert_reasons: ["baseline_delta"] });
  });

  it("flags fiesta spikes even without a large delta, and products without baseline as info", () => {
    const fiesta = forecastProduct(WED, product({ configured_baseline_crates: 3 }), [event({ demand_multiplier: 1.2 })]);
    expect(fiesta.alert_reasons).toEqual(["fiesta"]);
    expect(fiesta.alert_level).toBe("action");
    const info = forecastProduct(WED, product(), []);
    expect(info).toMatchObject({ baseline_crates: null, alert_level: "info", alert_reasons: ["no_baseline"] });
  });
});

describe("computeForecast", () => {
  it("reproduces the spec examples exactly", () => {
    const x = product({
      product_name: "X",
      grams_sold_7d: 4_760_000, // 680 kg/day
      current_stock_grams: 140_000, // 14 crates
      configured_baseline_crates: 70,
    });
    const tuesday = computeForecast(TUE, [x], []);
    expect(tuesday.alerts).toHaveLength(1);
    expect(tuesday.alerts[0].recommended_crates).toBe(50);
    expect(forecastLineFor("en", tuesday.alerts[0])).toBe("Buy 50 crates of X instead of 70 — 14 crates still in stock + slow Tuesday");
    expect(forecastLineFor("es", tuesday.alerts[0])).toBe("Compra 50 cajas de X en vez de 70 — quedan 14 cajas en stock + martes flojo");

    const uva = product({ product_name: "Uva Blanca", default_crate_weight_grams: 5000, grams_sold_7d: 860_000 });
    const nochevieja = event({ event_date: "2025-12-31", event_name: "Nochevieja", demand_multiplier: 3.5, affected_product_ids: [uva.product_id] });
    const sunday = computeForecast("2025-12-28", [uva], [nochevieja]);
    expect(sunday.alerts[0].recommended_crates).toBe(95);
    expect(forecastLineFor("en", sunday.alerts[0])).toBe("Buy 95 crates of Uva Blanca — Nochevieja spike in 3 days");
    expect(forecastLineFor("es", sunday.alerts[0])).toBe("Compra 95 cajas de Uva Blanca — pico de Nochevieja en 3 días");
  });

  it("recommends nothing on a closed day", () => {
    const res = computeForecast(WED, [product()], [event({ event_date: WED, event_name: "Navidad", shops_closed: true, demand_multiplier: 1 })]);
    expect(res.closed).toEqual({ event_name: "Navidad" });
    expect(res.products).toEqual([]);
    expect(res.alerts).toEqual([]);
    expect(formatForecastMessage(res, { locale: "es", style: "plain" })).toBe("Hoy cerrado (Navidad). No hay recomendaciones de compra.");
    expect(formatForecastMessage(res, { locale: "en", style: "telegram-html" })).toBe("<b>Closed today</b> (Navidad). No buying recommendations.");
  });

  it("skips products with no sales and no baseline, keeps no-sales products with a baseline", () => {
    const res = computeForecast(WED, [product({ grams_sold_7d: 0 }), product({ grams_sold_7d: 0, configured_baseline_crates: 5, product_name: "Kiwi" })], []);
    expect(res.skipped).toBe(1);
    expect(res.products.map((p) => p.product_name)).toEqual(["Kiwi"]);
    expect(forecastLineFor("es", res.alerts[0])).toBe("Compra 0 cajas de Kiwi en vez de 5 — sin ventas en 7 días");
  });

  it("sorts alerts by |delta| desc and caps the message at 25 lines + '+N more'", () => {
    const rows = Array.from({ length: 30 }, (_, i) => product({ product_name: `P${String(i).padStart(2, "0")}`, configured_baseline_crates: 2 + 2 * i + 10 }));
    const res = computeForecast(WED, rows, []);
    expect(res.alerts).toHaveLength(30);
    const deltas = res.alerts.map((a) => Math.abs(a.delta_crates ?? 0));
    expect(deltas).toEqual([...deltas].sort((a, b) => b - a));
    expect(res.alerts[0].product_name).toBe("P29");

    const en = formatForecastMessage(res, { locale: "en", style: "plain" });
    expect(en.startsWith("Buying advice 16/12/2026 (Wednesday)")).toBe(true);
    expect(en.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(25);
    expect(en).toContain("\n+5 more\n");
    expect(formatForecastMessage(res, { locale: "es", style: "plain" })).toContain("\n+5 más\n");
  });

  it("says when the usual order is fine", () => {
    const res = computeForecast(WED, [product({ configured_baseline_crates: 2 })], []);
    expect(res.alerts).toEqual([]);
    expect(formatForecastMessage(res, { locale: "es", style: "plain" })).toBe(
      "Compras 16/12/2026 (miércoles)\n\nSin cambios: el pedido habitual cubre la demanda prevista.",
    );
  });
});

describe("upcoming closures (carry the buying ahead)", () => {
  // WED = 2026-12-16. Shops close on Thursday 17 and Friday 18 (1.00, like every production closure).
  const holyWeek = [
    event({ event_date: "2026-12-17", event_name: "Jueves Santo", demand_multiplier: 1, shops_closed: true }),
    event({ event_date: "2026-12-18", event_name: "Viernes Santo", demand_multiplier: 1, shops_closed: true }),
  ];

  it("lists every closed day in (D, D+4], one entry per day, whatever its multiplier", () => {
    const events = [
      ...holyWeek,
      event({ event_date: "2026-12-20", event_name: "Cierre B", demand_multiplier: 1, shops_closed: true }),
      event({ event_date: "2026-12-20", event_name: "Cierre A", demand_multiplier: 1.4, shops_closed: true }),
      event({ event_date: WED, event_name: "Hoy", shops_closed: true }), // today: the "Hoy cerrado" case
      event({ event_date: "2026-12-21", event_name: "Lejos", shops_closed: true }), // D+5
      event({ event_date: "2026-12-19", event_name: "Abierto", shops_closed: false }),
    ];
    expect(upcomingClosures(WED, events)).toEqual([
      { daysUntil: 1, weekday: 4, eventNames: ["Jueves Santo"] },
      { daysUntil: 2, weekday: 5, eventNames: ["Viernes Santo"] },
      { daysUntil: 4, weekday: 0, eventNames: ["Cierre B", "Cierre A"] },
    ]);
  });

  it("tells the owner to buy for the closed days that start tomorrow, even at multiplier 1.00", () => {
    const res = computeForecast(WED, [product({ configured_baseline_crates: 2 })], holyWeek);
    expect(res.products[0]).toMatchObject({ fiesta_multiplier: 1, fiesta: null });
    expect(formatForecastMessage(res, { locale: "es", style: "plain" })).toBe(
      [
        "Compras 16/12/2026 (miércoles)",
        "Cerrado el jueves y viernes (Jueves Santo, Viernes Santo): compra para 2 días más",
        "Sin cambios: el pedido habitual cubre la demanda prevista.",
      ].join("\n\n"),
    );
    expect(formatForecastMessage(res, { locale: "en", style: "telegram-html" })).toBe(
      [
        "<b>Buying advice 16/12/2026 (Wednesday)</b>",
        "<b>Closed Thursday and Friday (Jueves Santo, Viernes Santo): buy for 2 more days</b>",
        "No changes: your usual order covers the expected demand.",
      ].join("\n\n"),
    );
  });

  it("announces a later closure without asking to buy for it yet", () => {
    const res = computeForecast(WED, [product({ configured_baseline_crates: 2 })], [event({ event_date: "2026-12-19", event_name: "San Jorge", demand_multiplier: 1, shops_closed: true })]);
    expect(formatForecastMessage(res, { locale: "es", style: "plain" })).toContain("\n\nCerrado el sábado (San Jorge) en 3 días\n\n");
    expect(formatForecastMessage(res, { locale: "en", style: "plain" })).toContain("\n\nClosed Saturday (San Jorge) in 3 days\n\n");
  });
});

describe("the reads behind the advice", () => {
  it("takes the products from forecast_inputs(D) and the events from v_calendar_events, Zod-parsing both", async () => {
    const fake = createFakeSupabase({
      rpc: { forecast_inputs: () => ({ data: [{ ...product(), grams_sold_7d: "70000", historical_baseline_crates: "6.50" }], error: null }) },
      // View columns are all nullable in the generated types; null arrays read as empty.
      from: { v_calendar_events: () => ({ data: [{ ...event(), demand_multiplier: "3.50", affected_categories: null, affected_product_ids: null }], error: null }) },
    });
    const rows = await loadProducts(fake.client, WED);
    const events = await loadEvents(fake.client, WED, "2026-12-20");
    expect(fake.rpcCalls).toEqual([{ name: "forecast_inputs", args: { p_day: WED } }]);
    // The table itself is never read: only the view resolves affected_product_patterns.
    expect(fake.queries.map((q) => q.table)).toEqual(["v_calendar_events"]);
    expect(opArgs(fake.queries[0], "gte")).toEqual(["event_date", WED]);
    expect(opArgs(fake.queries[0], "lte")).toEqual(["event_date", "2026-12-20"]);
    expect(rows[0]).toMatchObject({ default_crate_weight_grams: 10000, historical_baseline_crates: 6.5 });
    // Its sums are not used: they cannot tell a shop that sold nothing from one whose sales nobody wrote down.
    expect(rows[0]).not.toHaveProperty("grams_sold_7d");
    expect(events[0]).toMatchObject({ demand_multiplier: 3.5, affected_categories: [], affected_product_ids: [] });
  });

  it("throws on database errors and on null required event fields", async () => {
    const fake = createFakeSupabase({
      rpc: { forecast_inputs: () => ({ data: null, error: { message: "boom" } }) },
    });
    await expect(loadProducts(fake.client, WED)).rejects.toThrow(new DbError("rpc:forecast_inputs", { message: "boom" }));

    const viewError = createFakeSupabase({
      from: { v_calendar_events: () => ({ data: null, error: { message: "permission denied" } }) },
    });
    await expect(loadEvents(viewError.client, WED, WED)).rejects.toThrow(new DbError("v_calendar_events", { message: "permission denied" }));

    const nullDate = createFakeSupabase({
      from: { v_calendar_events: () => ({ data: [{ ...event(), event_date: null }], error: null }) },
    });
    await expect(loadEvents(nullDate.client, WED, WED)).rejects.toThrow("v_calendar_events: unexpected shape (0.event_date:invalid_type)");
  });

  it("reads two weeks before today, or before an earlier day that is asked for, and no more than it needs", async () => {
    const ranges = async (day: string) => {
      const fake = createFakeSupabase({
        rpc: {
          forecast_inputs: () => ({ data: [], error: null }),
          stock_history: () => ({ data: { current: [], opening: [], days: [], unpublished: [] }, error: null }),
          stock_currency: () => ({ data: { shops: [], since: [] }, error: null }),
          // No shop has sales here, so the counts are asked for: none.
          buying_inputs: ({ p_day }) => ({ data: { day: p_day, order: { market_day: p_day, budget: null, budget_set: false, last_budget: null, last_budget_day: null, updated_at: null, lines: [] }, opens: {}, detail_days: [], units_days: [], counts: [], shops: [], waiting: [], usual: [], set_by_hand: {}, costs: [], products: [] }, error: null }),
        },
        from: { v_calendar_events: () => ({ data: [], error: null }), shops: () => ({ data: [], error: null }), shop_closed_days: () => ({ data: [], error: null }), scale_bookings: () => ({ data: [], error: null }), // Without his written orders, which read their own four weeks.
        feature_settings: () => ({ data: [{ key: "buy_order", shop_id: null, enabled: false }], error: null }), feature_setting_changes: () => ({ data: null, error: { message: "no such table" } }) },
      });
      const read = await readAdvice(fake.client, day, new Date("2026-12-16T11:00:00+01:00"));
      // A till whose changes cannot be read counts as on all day: the message still goes out.
      expect(read.partDays).toEqual([]);
      const args = (name: string) => fake.rpcCalls.find((c) => c.name === name)?.args;
      return [args("stock_history"), args("stock_currency")];
    };
    const now = { p_day: WED };
    expect(await ranges(WED)).toEqual([{ p_from: "2026-12-02", p_to: WED }, now]);
    expect(await ranges("2026-12-19")).toEqual([{ p_from: "2026-12-02", p_to: WED }, now]);
    expect(await ranges("2026-11-10")).toEqual([{ p_from: "2026-10-27", p_to: "2026-11-09" }, now]);
  });
});

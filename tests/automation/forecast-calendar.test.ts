import { beforeAll, describe, expect, it } from "vitest";
import { computeForecast, type ForecastInputRow } from "@/lib/forecast/advisor";
import { loadForecastInputs } from "@/lib/forecast/data";
import { createProduct, rows, setupTestDb } from "../sql/helpers";
import { createFakeSupabase, opArgs } from "./support/fakes";

/**
 * The production calendar migration (no product ids; 'Nochevieja – uvas' targets
 * {uva%blanca%} by pattern) read the way the morning advisor reads it in production:
 * through public.v_calendar_events. PGlite runs every migration; the Supabase client is
 * faked and answers with the real view rows of the requested window.
 */

const D = "2026-12-30"; // Wednesday (weekday factor 1.00); window [D, D+4] = 30/12 .. 03/01
const COLUMNS = "event_date::text as event_date, event_name, demand_multiplier, affected_categories, affected_product_ids::text[] as affected_product_ids, shops_closed";

const db = setupTestDb();
const ids = { uva: "", naranja: "", lechuga: "" };

beforeAll(async () => {
  ids.uva = await createProduct(db(), { name: "Uva Blanca", category: "Fruta", crateWeightGrams: 5000 });
  ids.naranja = await createProduct(db(), { name: "Naranja", category: "Fruta" });
  ids.lechuga = await createProduct(db(), { name: "Lechuga", category: "Hortaliza" });
});

function input(product_id: string, product_name: string, category_bracket: string): ForecastInputRow {
  return {
    product_id,
    product_name,
    category_bracket,
    default_crate_weight_grams: 10000,
    grams_sold_7d: 70000,
    open_days_7d: 7,
    current_stock_grams: 0,
    configured_baseline_crates: null,
    historical_baseline_crates: null,
  };
}

async function windowRows(relation: "public.v_calendar_events" | "public.calendar_events"): Promise<unknown[]> {
  return rows(db(), `select ${COLUMNS} from ${relation} where event_date between $1::date and $1::date + 4 order by event_date, event_name`, [D]);
}

describe("morning advisor × production calendar (v_calendar_events)", () => {
  it("applies 'Nochevieja – uvas' 3.5x to Uva Blanca only, Nochevieja 1.30 to Fruta, nothing to Hortaliza", async () => {
    const viewRows = await windowRows("public.v_calendar_events");
    const fake = createFakeSupabase({
      rpc: { forecast_inputs: () => ({ data: [], error: null }) },
      from: { v_calendar_events: () => ({ data: viewRows, error: null }) },
    });
    const { events } = await loadForecastInputs(fake.client, D);
    expect(fake.queries.map((q) => q.table)).toEqual(["v_calendar_events"]);
    expect(opArgs(fake.queries[0], "lte")).toEqual(["event_date", "2027-01-03"]);
    expect(events.find((e) => e.event_name === "Nochevieja – uvas")?.affected_product_ids).toEqual([ids.uva]);

    const res = computeForecast(D, [input(ids.uva, "Uva Blanca", "Fruta"), input(ids.naranja, "Naranja", "Fruta"), input(ids.lechuga, "Lechuga", "Hortaliza")], events);
    const by = new Map(res.products.map((p) => [p.product_name, p]));
    expect(by.get("Uva Blanca")).toMatchObject({ fiesta_multiplier: 3.5, fiesta: { event_name: "Nochevieja – uvas", days_until: 1 } });
    expect(by.get("Naranja")).toMatchObject({ fiesta_multiplier: 1.3, fiesta: { event_name: "Nochevieja", days_until: 1 } });
    // Año Nuevo (01/01, closure at 1.00) is neutral; neither Nochevieja row targets Hortaliza.
    expect(by.get("Lechuga")).toMatchObject({ fiesta_multiplier: 1, fiesta: null });
    // ...but the closure itself is announced, so the owner can buy ahead (Friday 01/01, in 2 days).
    expect(res.closures).toEqual([{ daysUntil: 2, weekday: 5, eventNames: ["Año Nuevo"] }]);
  });

  it("(regression) the raw table would read the pattern-only row as 'applies to everything'", async () => {
    const tableRows = await windowRows("public.calendar_events");
    const fake = createFakeSupabase({
      rpc: { forecast_inputs: () => ({ data: [], error: null }) },
      from: { v_calendar_events: () => ({ data: tableRows, error: null }) },
    });
    const { events } = await loadForecastInputs(fake.client, D);
    const res = computeForecast(D, [input(ids.lechuga, "Lechuga", "Hortaliza")], events);
    expect(res.products[0].fiesta_multiplier).toBe(3.5);
  });

  it("omits 'Nochevieja – uvas' entirely while no product matches its pattern", async () => {
    await db().query("update public.products set name = 'Uva Negra' where id = $1", [ids.uva]);
    try {
      const names = (await windowRows("public.v_calendar_events")).map((r) => (r as { event_name: string }).event_name);
      expect(names).not.toContain("Nochevieja – uvas");
      expect(names).toContain("Nochevieja");
    } finally {
      await db().query("update public.products set name = 'Uva Blanca' where id = $1", [ids.uva]);
    }
  });
});

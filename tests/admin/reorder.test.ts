import { describe, expect, it } from "vitest";
import type { BuyingInputs } from "@/lib/buying";
import { packagedNeed } from "@/lib/purchase/reorder";
import { casesPhrase } from "@/lib/purchase/words";

const COLA = "11111111-1111-4111-8111-111111111111";
const SHOPS = [{ id: 1, name: "Tienda 1" }, { id: 3, name: "Tienda 3" }];

type Row = BuyingInputs["shops"][number];
const row = (over: Partial<Row>): Row => ({ shop_id: 1, product_id: COLA, basis: "current", quantity: 5, counted_at: null, counted: null, counted_quarters: null, closing_day: null, counted_day: null, counted_days_ago: null, arrived_since: false, received_lately: true, ...over });

function need(shops: Row[], over: { min?: number | null; perCase?: number } = {}) {
  const { min = 6, perCase = 12 } = over;
  return packagedNeed(
    { day: "2026-12-29", opens: { "1": true, "3": true }, shops, waiting: [], products: [{ id: COLA, name: "Cola", category_bracket: "Envasados", sold_by: "unit", is_active: true, default_crate_weight_grams: null, units_per_case: perCase, min_units: min }] },
    SHOPS,
  );
}
const only = (rows: Row[], over = {}) => need(rows, over).rows[0];

describe("cases to buy by each shop's minimum", () => {
  it("fills up past the minimum, a stock below zero counting as none", () => {
    for (const quantity of [5, 6, -3]) expect(only([row({ quantity })]).cases).toBe(1);
    expect(need([row({ quantity: 7 })]).rows).toEqual([]);
    expect(only([row({ quantity: 0 })], { min: 24 }).cases).toBe(3);
    expect(only([row({ quantity: 5 })]).lines).toEqual(["Tienda 1: quedan 5 uds, mínimo 6"]);
    expect(only([row({ quantity: 0 })]).lines).toEqual(["Tienda 1: no queda, mínimo 6"]);
  });

  it("says 'como mucho' of what was counted, and asks for a count where nothing can be said", () => {
    const counted = (over: Partial<Row>) => row({ shop_id: 3, basis: "count", counted_at: "2026-12-19T19:00:00Z", counted_day: "2026-12-19", counted: 4, quantity: 4, counted_days_ago: 8, ...over });
    expect(only([counted({})])).toMatchObject({ cases: 1, lines: ["Tienda 3: como mucho 4 uds, contadas el sábado 19"] });
    expect(only([counted({ quantity: 30, counted: 30 })])).toMatchObject({ cases: 0, unknown: ["Hace falta contar en Tienda 3"] });
    expect(only([counted({ counted_day: "2026-12-08", counted_at: "2026-12-08T19:00:00Z" })])).toMatchObject({ cases: 0, unknown: ["Tienda 3, sin contar desde el 8/12"] });
    expect(only([row({ shop_id: 3, basis: "none", quantity: 30 })]).unknown).toEqual(["Hace falta contar en Tienda 3"]);
    // Counted yesterday, and more than the minimum: nothing to say.
    expect(need([counted({ quantity: 30, counted: 30, counted_day: "2026-12-28", counted_days_ago: 0 })]).rows).toEqual([]);
  });

  it("counts what has no minimum and came lately, and never forgets a minimum, however long ago the last delivery (decision 99)", () => {
    expect(need([row({})], { min: null })).toEqual({ rows: [], enough: [], noMinimum: 1 });
    expect(need([row({ received_lately: false })], { min: null })).toEqual({ rows: [], enough: [], noMinimum: 0 });
    expect(only([row({ quantity: 0, received_lately: false })])).toMatchObject({ cases: 1, lines: ["Tienda 1: no queda, mínimo 6"] });
    expect(only([row({ shop_id: 3, basis: "none", quantity: 30, received_lately: false })])).toMatchObject({ cases: 0, unknown: ["Hace falta contar en Tienda 3"] });
  });

  it("never adds cases to crates", () => {
    expect(casesPhrase(24, 3)).toBe("24 cajas y 3 de envasados");
    expect(casesPhrase(24, 0)).toBe("24 cajas");
    expect(casesPhrase(0, 1)).toBe("1 caja de envasados");
  });
});

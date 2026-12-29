import { describe, expect, it } from "vitest";
import { answerWords, countList, countPayload, countRows, emptyCountDraft, type CountDraft } from "@/lib/closing/count-draft";
import { splitUnits, unitCountItems, unitQuestionText, unitTotal } from "@/lib/closing/unit-count";
import type { ClosingDay, ClosingInfo } from "@/lib/closing/types";
import type { Product } from "@/lib/contracts";

const COLA = "11111111-1111-4111-8111-111111111111";
const cola: Product = {
  id: COLA,
  name: "Cola",
  category_bracket: "Envasados",
  image_url: null,
  default_crate_weight_grams: 1000,
  current_retail_price_per_kg: 0,
  is_promo: false,
  is_active: true,
  updated_at: "2026-12-29T08:00:00Z",
  sold_by: "unit",
  units_per_case: 12,
  unit_price: 1.5,
};
const NOW = new Date("2026-12-28T20:00:00Z");

describe("cases and loose units", () => {
  it("adds them up, and a row with one figure typed counts as shown", () => {
    expect(unitTotal({ cases: "2", loose: "5" }, 12)).toBe(29);
    expect(unitTotal({ cases: "2", loose: "" }, 12)).toBe(24);
    expect(unitTotal({ cases: "", loose: "7" }, 12)).toBe(7);
    expect(unitTotal({ cases: "0", loose: "0" }, 12)).toBe(0);
    expect(unitTotal({ cases: "", loose: "" }, 12)).toBeNull();
    expect(splitUnits(29, 12)).toEqual({ cases: "2", loose: "5" });
  });

  it("sends only the rows somebody touched", () => {
    const rows = {
      [COLA]: { id: "a", cases: "2", loose: "5", at: NOW.toISOString(), confirmed: true },
      other: { id: "b", cases: "", loose: "", at: NOW.toISOString() },
    };
    expect(unitCountItems(rows, [cola])).toEqual([{ id: "a", product_id: COLA, counted_at: NOW.toISOString(), units: 29, answers: { far_off: "yes" } }]);
  });

  it("asks in the same words whether it looks low or high, and never says the record", () => {
    expect(unitQuestionText("Cola", 0)).toBe("Cola: nada.");
    expect(unitQuestionText("Cola", 29)).toBe("Cola: 29 uds.");
  });
});

describe("a packaged product in 'Qué queda'", () => {
  const day = { count_list: null, counted: [], finished_at: null } as unknown as ClosingDay;
  const info = { count_candidates: [COLA], crate_grams: [], waiting: [], counted_before: [] } as unknown as ClosingInfo;
  const draft: CountDraft = { list: [COLA], extra: [], answers: [{ id: "a", product_id: COLA, grams: null, units: 29, quarters: null, at: NOW.toISOString() }] };

  it("is on the evening's list, answered in units", () => {
    expect(countList(day, info, emptyCountDraft, [cola])).toEqual([COLA]);
    const [row] = countRows({ day, info, draft, products: [cola], now: NOW, wrongBy: 0, tillOn: true, mine: new Set() });
    expect(row.chosen).toEqual({ grams: null, units: 29, quarters: null });
    expect(countPayload(draft, [COLA])?.items).toEqual([{ id: "a", product_id: COLA, counted_at: NOW.toISOString(), units: 29 }]);
    expect(answerWords({ grams: null, units: 29, quarters: null })).toBe("29 uds");
    expect(answerWords({ grams: null, units: 0, quarters: null })).toBe("nada");
  });
});

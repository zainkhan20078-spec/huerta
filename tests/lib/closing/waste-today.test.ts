import { describe, expect, it } from "vitest";
import { asksAboutWaste, wasteQuestion } from "@/lib/closing/questions";
import { wasteLines } from "@/lib/closing/waste";
import type { StockRow } from "@/lib/stock";

/** Decision 72: kilos typed above one crate are asked about once; the day's entries can be read, with those still waiting. */

/** 90 kg there: half a crate above the record is far away. */
const row = { remaining_grams: 90_000 } as unknown as StockRow;
const crate = { row, caseSize: 18_000 };

describe("waste typed in kilos", () => {
  it("asks above one crate, whatever there is: 30 kg typed for 3", () => {
    expect(wasteQuestion(30_000, crate)).toBeNull();
    expect(asksAboutWaste(30_000, "typed", crate)).toBe(true);
    expect(asksAboutWaste(18_000, "typed", crate)).toBe(false);
  });

  it("does not ask about a weight from the scale or crates tapped, and keeps the question about what cannot be there", () => {
    expect(asksAboutWaste(30_000, "scale", crate)).toBe(false);
    expect(asksAboutWaste(27_000, "crates", crate)).toBe(false);
    expect(asksAboutWaste(100_000, "crates", crate)).toBe(true);
  });
});

describe("what was thrown away today", () => {
  const note = (id: string, at: string, voided_at: string | null = null) => ({ event_id: id, product_id: `p-${id}`, grams: 350, units: null, at, entry: "typed" as const, voided_at });
  const entry = (id: string, state: "held" | "pending" | "delivered") => ({ id, state });

  it("is newest first, without what was taken back, and marks what is still waiting", () => {
    const waste = [note("a", "2026-12-29T09:00:00Z"), note("b", "2026-12-29T18:00:00Z"), note("c", "2026-12-29T12:00:00Z", "2026-12-29T13:00:00Z"), note("d", "2026-12-29T19:00:00Z")];
    expect(wasteLines(waste, [entry("d", "held"), entry("b", "pending"), entry("a", "delivered")]).map((l) => [l.id, l.waiting])).toEqual([
      ["d", true],
      ["b", true],
      ["a", false],
    ]);
  });
});

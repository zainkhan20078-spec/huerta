import { describe, expect, it } from "vitest";
import { SAME_WEIGHING_GRAMS, Weighing } from "@/lib/pos/weighing-guard";

function added(grams = 500, product = "tomate") {
  const weighing = new Weighing();
  weighing.observe(grams);
  weighing.add(product, grams);
  return weighing;
}

describe("Weighing: one line per weighing", () => {
  it("knows the product already added while the same weight stays on the pan", () => {
    const w = added();
    expect(w.has("tomate")).toBe(true);
    expect(w.has("pepino")).toBe(false);
  });

  it("lets another product on the same pan in, and then knows both", () => {
    const w = added();
    w.add("pepino", 500);
    expect([w.has("tomate"), w.has("pepino")]).toEqual([true, true]);
  });

  it("starts again once the pan is emptied, even if the same weight comes back", () => {
    const w = added();
    w.observe(0);
    w.observe(500);
    expect(w.has("tomate")).toBe(false);
  });

  it("starts again when the weight changes, not at a scale's flicker", () => {
    const w = added();
    w.observe(500 + SAME_WEIGHING_GRAMS);
    w.observe(500 - SAME_WEIGHING_GRAMS);
    expect(w.has("tomate")).toBe(true);
    w.observe(500 + SAME_WEIGHING_GRAMS + 5);
    expect(w.has("tomate")).toBe(false);
  });

  it("forgets a product whose line was taken off the ticket, and all of them when the ticket is emptied", () => {
    const w = added();
    w.add("pepino", 500);
    w.forget("tomate");
    expect([w.has("tomate"), w.has("pepino")]).toEqual([false, true]);
    w.reset();
    expect(w.has("pepino")).toBe(false);
  });
});

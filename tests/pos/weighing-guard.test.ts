import { describe, expect, it } from "vitest";
import { SAME_WEIGHING_GRAMS, Weighing } from "@/lib/pos/weighing-guard";

/** An open ticket with a line of each product. */
const ticket = (...ids: string[]) => ids.map((product_id) => ({ product_id }));

function added(grams = 500, product = "tomate") {
  const weighing = new Weighing();
  weighing.observe(grams);
  weighing.add(product, grams);
  return weighing;
}

describe("Weighing: one line per weighing", () => {
  it("knows the product already added while the same weight stays on the pan", () => {
    const w = added();
    expect(w.has("tomate", ticket("tomate"))).toBe(true);
    expect(w.has("pepino", ticket("tomate"))).toBe(false);
  });

  it("only counts what is still on the ticket: charged or emptied, the same bag on the pan is a new sale", () => {
    const w = added();
    expect(w.has("tomate", ticket())).toBe(false);
    expect(w.has("tomate", ticket("pepino"))).toBe(false);
  });

  it("lets another product on the same pan in, and then knows both", () => {
    const w = added();
    w.add("pepino", 500);
    const both = ticket("tomate", "pepino");
    expect([w.has("tomate", both), w.has("pepino", both)]).toEqual([true, true]);
  });

  it("starts again once the pan is emptied, even if the same weight comes back", () => {
    const w = added();
    w.observe(0);
    w.observe(500);
    expect(w.has("tomate", ticket("tomate"))).toBe(false);
  });

  it("starts again when the weight changes, not at a scale's flicker", () => {
    const w = added();
    w.observe(500 + SAME_WEIGHING_GRAMS);
    w.observe(500 - SAME_WEIGHING_GRAMS);
    expect(w.has("tomate", ticket("tomate"))).toBe(true);
    w.observe(500 + SAME_WEIGHING_GRAMS + 5);
    expect(w.has("tomate", ticket("tomate"))).toBe(false);
  });

  it("forgets a product whose line was taken off the ticket, and all of them when the ticket is emptied", () => {
    const w = added();
    w.add("pepino", 500);
    w.forget("tomate");
    // Another line of it, from an earlier weighing, may still be there.
    const both = ticket("tomate", "pepino");
    expect([w.has("tomate", both), w.has("pepino", both)]).toEqual([false, true]);
    w.reset();
    expect(w.has("pepino", both)).toBe(false);
  });
});

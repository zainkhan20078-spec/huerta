import { describe, expect, it } from "vitest";
import {
  applyMarkup,
  CRATE_WORDS,
  formatCostPerKg,
  formatCount,
  formatCrates,
  formatEur,
  formatInt,
  formatKg,
  formatKgNumber,
  formatPercent,
  formatPricePerKg,
  gramsToCrates,
  kgToGrams,
  lineTotal,
  markupFromPrice,
  parseDecimalInput,
  pluralWord,
  roundHalfUp,
  sumEur,
} from "@/lib/money";

/** Intl separates "1234,50" from "€" with a no-break space; compare with a plain one. */
const plain = (s: string) => s.replace(/ /g, " ");

describe("es-ES formatting", () => {
  it("groups thousands the same way in every formatter, 4-digit numbers included", () => {
    expect(formatInt(1234)).toBe("1.234");
    expect(formatInt(12_345)).toBe("12.345");
    expect(plain(formatEur(1234.5))).toBe("1.234,50 €");
    expect(plain(formatEur(12_345))).toBe("12.345,00 €");
    expect(plain(formatPricePerKg(2.99))).toBe("2,99 €/kg");
    expect(formatKg(1_234_500)).toBe("1.234,500 kg");
    expect(formatKgNumber(1230)).toBe("1,230");
    expect(formatCrates(1234.25)).toBe("1.234,3");
    expect(formatPercent(17.65)).toBe("17,65 %");
    expect(formatCostPerKg(1.2345)).toBe("1,2345 €/kg");
  });

  it("keeps small values ungrouped and rounds to the formatter's decimals", () => {
    expect(formatInt(999)).toBe("999");
    expect(plain(formatEur(12.5))).toBe("12,50 €");
    expect(formatKg(1230)).toBe("1,230 kg");
    expect(formatPercent(35)).toBe("35 %");
  });

  it("formatCount picks the Spanish singular only for exactly one", () => {
    expect(formatCount(1, CRATE_WORDS)).toBe("1 caja");
    expect(formatCount(0, CRATE_WORDS)).toBe("0 cajas");
    expect(formatCount(2, CRATE_WORDS)).toBe("2 cajas");
    expect(formatCount(1234, CRATE_WORDS)).toBe("1.234 cajas");
    // CLDR "many" (1 000 000) is still the plural form.
    expect(formatCount(1_000_000, CRATE_WORDS)).toBe("1.000.000 cajas");
  });

  it("pluralWord gives the noun alone by the same rule (NumberStepper's unit: «1 caja», «2 cajas»)", () => {
    expect([0, 1, 2, 1234].map((n) => pluralWord(n, CRATE_WORDS))).toEqual(["cajas", "caja", "cajas", "cajas"]);
    expect(pluralWord(1, { one: "línea", other: "líneas" })).toBe("línea");
  });
});

describe("applyMarkup", () => {
  it("applies the default 35% markup with half-up rounding", () => {
    expect(applyMarkup(2, 35)).toBe(2.7);
    expect(applyMarkup(1.2345, 35)).toBe(1.67); // 1.666575
    expect(applyMarkup(0.85, 35)).toBe(1.15); // 1.1475
    expect(applyMarkup(1.1, 35)).toBe(1.49); // 1.485 -> half-up
  });
  it("supports promo/premium presets and zero cost", () => {
    expect(applyMarkup(3, 20)).toBe(3.6);
    expect(applyMarkup(3, 50)).toBe(4.5);
    expect(applyMarkup(0, 35)).toBe(0);
  });
});

describe("markupFromPrice", () => {
  it("is the inverse of applyMarkup (2 decimals)", () => {
    expect(markupFromPrice(2, 2.7)).toBe(35);
    expect(markupFromPrice(2, 2.29)).toBe(14.5);
    expect(markupFromPrice(0, 2)).toBeNull();
  });
});

describe("lineTotal", () => {
  it("matches round((grams/1000) * price, 2) exactly", () => {
    expect(lineTotal(1230, 2.99)).toBe(3.68); // 3.6777
    expect(lineTotal(500, 1.99)).toBe(1); // 0.995 -> 1.00
    expect(lineTotal(1005, 1)).toBe(1.01); // 1.005 -> 1.01 (toFixed would give 1.00)
    expect(lineTotal(0, 5)).toBe(0);
  });
  it("rejects fractional grams", () => {
    expect(() => lineTotal(1.5, 1)).toThrow();
  });
});

describe("helpers", () => {
  it("roundHalfUp handles representation noise", () => {
    expect(roundHalfUp(1.005, 2)).toBe(1.01);
    expect(roundHalfUp(-1.005, 2)).toBe(-1.01);
  });
  it("sumEur avoids float drift", () => {
    expect(sumEur([0.1, 0.2])).toBe(0.3);
  });
  it("kg/crates conversions", () => {
    expect(kgToGrams(1.23)).toBe(1230);
    expect(gramsToCrates(14_500, 10_000)).toBe(1.5);
    expect(gramsToCrates(100, 0)).toBe(0);
  });
  it("parses comma and dot decimals", () => {
    expect(parseDecimalInput("2,99")).toBe(2.99);
    expect(parseDecimalInput("2.99")).toBe(2.99);
    expect(parseDecimalInput("")).toBeNull();
    expect(parseDecimalInput("1.234,5")).toBeNull();
  });
});

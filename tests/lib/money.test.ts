import { describe, expect, it } from "vitest";
import {
  applyMarkup,
  CRATE_WORDS,
  formatCostPerKg,
  formatCount,
  formatCrates,
  formatCratesCount,
  formatEur,
  formatInt,
  formatKg,
  formatKgNumber,
  formatPercent,
  formatPercentWhole,
  formatPriceNumber,
  formatPricePerKg,
  formatStockKg,
  gramsToCrates,
  kgToGrams,
  lineTotal,
  markupFromPrice,
  trueCostPerKg,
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

describe("screen-only forms", () => {
  it("writes a price card figure with two decimals", () => {
    expect(formatPriceNumber(1.79)).toBe("1,79");
    expect(formatPriceNumber(14.9)).toBe("14,90");
    expect(formatPriceNumber(1234.5)).toBe("1.234,50");
  });

  it("rounds stock to one decimal under 10 kg and to whole kilos from there", () => {
    expect(formatStockKg(3762)).toBe("3,8 kg");
    expect(formatStockKg(9960)).toBe("10 kg");
    expect(formatStockKg(38928)).toBe("39 kg");
    expect(formatStockKg(20000)).toBe("20 kg");
    expect(formatStockKg(1234500)).toBe("1.235 kg");
    expect(formatStockKg(0)).toBe("0 kg");
    expect(formatStockKg(-20)).toBe("0 kg");
  });

  it("drops a trailing ,0 from crates and agrees the noun", () => {
    expect(formatCratesCount(2)).toBe("2 cajas");
    expect(formatCratesCount(1)).toBe("1 caja");
    expect(formatCratesCount(0.8)).toBe("0,8 cajas");
    expect(formatCratesCount(4.8)).toBe("4,8 cajas");
    expect(formatCratesCount(0.96)).toBe("1 caja");
    expect(formatCratesCount(0)).toBe("0 cajas");
  });

  it("shows margins as whole percentages with a space", () => {
    expect(formatPercentWhole(41.67)).toBe("42 %");
    expect(formatPercentWhole(25.93)).toBe("26 %");
    expect(formatPercentWhole(-0.2)).toBe("0 %");
  });
});

describe("trueCostPerKg", () => {
  it("adds 4 % IVA + 0,5 % recargo, 4 decimals half-up", () => {
    expect(trueCostPerKg(2)).toBe(2.09);
    expect(trueCostPerKg(1.2345)).toBe(1.2901); // 1.2900525
    expect(trueCostPerKg(0.01)).toBe(0.0105);
    expect(trueCostPerKg(0)).toBe(0);
  });
});

describe("applyMarkup", () => {
  it("applies the default 35% markup with half-up rounding", () => {
    expect(applyMarkup(2, 35)).toBe(2.82); // 2.09 × 1.35 = 2.8215
    expect(applyMarkup(1.2345, 35)).toBe(1.74); // 1.2901 × 1.35 = 1.741635
    expect(applyMarkup(0.85, 35)).toBe(1.2); // 0.8883 × 1.35 = 1.199205
    expect(applyMarkup(1.1, 35)).toBe(1.55); // 1.1495 × 1.35 = 1.551825
    expect(applyMarkup(1, 0)).toBe(1.05); // 1.045 -> half-up
  });
  it("supports promo/premium presets and zero cost", () => {
    expect(applyMarkup(3, 20)).toBe(3.76);
    expect(applyMarkup(3, 50)).toBe(4.7);
    expect(applyMarkup(0, 35)).toBe(0);
  });
});

describe("markupFromPrice", () => {
  it("is the inverse of applyMarkup (2 decimals)", () => {
    expect(markupFromPrice(2, 2.82)).toBe(34.93); // 2,82 is 2.8215 rounded
    expect(markupFromPrice(4, 6.27)).toBe(50); // exact: 4 × 1.045 × 1.5
    expect(markupFromPrice(2, 2.29)).toBe(9.57);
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

import { describe, expect, it } from "vitest";
import { formatLongDayEs } from "@/lib/time";

describe("formatLongDayEs", () => {
  it("writes a business day in Spanish words", () => {
    expect(formatLongDayEs("2026-12-28")).toBe("lunes 28 de diciembre");
    expect(formatLongDayEs("2027-01-02")).toBe("sábado 2 de enero");
  });

  it("refuses anything that is not a YYYY-MM-DD day", () => {
    expect(() => formatLongDayEs("2026-12")).toThrow(RangeError);
  });
});

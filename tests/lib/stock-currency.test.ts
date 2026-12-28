import { describe, expect, it } from "vitest";
import { stockKnownNow, withGapDays } from "@/lib/stock-currency";

/** Rule R2 for the stock on the shelf right now. `gaps` are stock_currency(today)'s. */

const at = (time: string) => new Date(`2027-02-10T${time}:00+01:00`);
const none = { gapBefore: null, gapOnDay: true };

describe("stockKnownNow", () => {
  it.each([
    ["till on: today never counts against the shop", { tillOn: true, opens: true, now: at("15:00") }, true],
    ["till off before 06:00: nothing sold yet", { tillOn: false, opens: true, now: at("05:59") }, true],
    ["till off from 06:00: the scale sells without a record", { tillOn: false, opens: true, now: at("06:00") }, false],
    ["till off on a holiday or day off", { tillOn: false, opens: false, now: at("15:00") }, true],
  ])("%s", (_label, today, known) => {
    expect(stockKnownNow("2027-02-01", none, today)).toBe(known);
  });

  it("is never known after a day without sales since the delivery", () => {
    const gaps = { gapBefore: "2027-02-03", gapOnDay: false };
    for (const tillOn of [true, false]) expect(stockKnownNow("2027-02-01", gaps, { tillOn, opens: false, now: at("15:00") })).toBe(false);
    expect(stockKnownNow("2027-02-04", gaps, { tillOn: true, opens: true, now: at("15:00") })).toBe(true);
  });

  it("knows the stock of something never delivered: none", () => {
    expect(stockKnownNow(undefined, { gapBefore: "2027-02-09", gapOnDay: true }, { tillOn: false, opens: true, now: at("15:00") })).toBe(true);
  });
});

describe("withGapDays", () => {
  it("adds other days without complete sales to the gaps of the asked day", () => {
    expect(withGapDays(undefined, [], "2027-02-10")).toEqual({ gapBefore: null, gapOnDay: false });
    expect(withGapDays({ gapBefore: "2027-02-03", gapOnDay: false }, new Set(["2027-02-01", "2027-02-10", "2027-02-11"]), "2027-02-10")).toEqual({
      gapBefore: "2027-02-03",
      gapOnDay: true,
    });
    expect(withGapDays({ gapBefore: "2027-02-03", gapOnDay: false }, ["2027-02-08"], "2027-02-10").gapBefore).toBe("2027-02-08");
  });
});

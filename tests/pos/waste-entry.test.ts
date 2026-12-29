import { describe, expect, it } from "vitest";
import { wasteOfDay } from "@/lib/closing/waste";
import type { ClosingInfo } from "@/lib/closing/types";
import type { TillEvent } from "@/lib/closing/events";
import { cratePartsOf, wasteText, weightOf } from "@/lib/pos/waste-entry";
import { PRODUCT, uuid } from "../support/till-world";

describe("what the waste sheet writes down", () => {
  it("parts of a crate are quarters of its weight; none above 100 kg, none of a crate that cannot be", () => {
    expect(cratePartsOf(18_000).map((p) => p.grams)).toEqual([4_500, 9_000, 13_500, 18_000]);
    expect(cratePartsOf(625).map((p) => p.grams)).toEqual([156, 313, 469, 625]);
    expect(cratePartsOf(250_000).map((p) => p.label)).toEqual(["¼ caja"]);
    expect([cratePartsOf(500_000), cratePartsOf(20), cratePartsOf(900_000)]).toEqual([[], [], []]);
    expect(wasteText({ from: "crates", quarters: 2 }, 9_000)).toBe("½ caja (9,000 kg)");
    expect(wasteText({ from: "typed", text: "0,35" }, 350)).toBe("0,350 kg");
  });

  it("350 is asked about as 0,350; with a comma there is nothing to suggest", () => {
    const typed = (text: string) => weightOf({ from: "typed", text }, []);
    expect(typed("0,35")).toEqual({ ok: true, grams: 350 });
    expect(typed("100")).toEqual({ ok: true, grams: 100_000 });
    expect(typed("350")).toEqual({ ok: false, problem: "too-much", instead: 350 });
    expect(typed("120,5")).toEqual({ ok: false, problem: "too-much", instead: null });
    for (const nothing of ["", "0", "0,", "0,000"]) expect(typed(nothing), nothing).toEqual({ ok: false, problem: "empty" });
  });
});

describe("the waste of a day", () => {
  const day = "2026-12-28";
  const note = (n: number, more: object = {}) => ({ event_id: uuid(n), product_id: PRODUCT, grams: n, units: null, at: `2026-12-28T1${n}:00:00Z`, entry: "typed", voided_at: null, ...more });
  const closing = { days: [{ day: "2026-12-27", waste: [note(9)] }, { day, waste: [note(3), note(1), note(5, { voided_at: "2026-12-28T20:00:00Z" })] }] } as unknown as ClosingInfo;
  const own = (n: number, on = day): { event: TillEvent } => ({ event: { event_id: uuid(n), shop_id: 1, day: on, occurred_at: `2026-12-28T1${n}:00:00Z`, kind: "waste", payload: { product_id: PRODUCT, grams: n, entry: "crates" } } });

  it("has each entry once, whether it came with the poll or is still here, and none that was taken back", () => {
    const { notes, known } = wasteOfDay(closing, [own(2), own(3), own(5), own(4, "2026-12-27")], day);
    expect([notes.map((n) => n.grams), known]).toEqual([[1, 2, 3], true]);
  });

  it("before the server has said the day, it is this tablet's part only", () => {
    expect(wasteOfDay(null, [own(2)], day)).toMatchObject({ known: false, notes: [{ grams: 2 }] });
    expect(wasteOfDay(closing, [], "2026-12-29")).toEqual({ known: false, notes: [] });
  });
});

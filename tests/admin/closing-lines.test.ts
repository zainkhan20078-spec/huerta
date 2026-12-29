import { describe, expect, it } from "vitest";
import { closingLines, eveningBefore, type ClosingLineOptions } from "@/lib/day-close/closing-lines";
import { ClosingDaySchema, type ClosingOverview } from "@/lib/closing/types";
import { emptyDay } from "@/lib/closing/closing-day";
import { info } from "../closing/world";

/** Decision 73: Resumen says which shops have closed and whether the drawer fits, one line a shop. */

const DAY = "2026-12-29";

type Shop = ClosingOverview["shops"][number];
const counted = (status: "ok" | "short" | "over" | "unknown", difference: number | null, missing: string[] = []) =>
  ({ status, missing, previous_day: null, opening_float: 100, takings: 500, takings_from: "till", card_total: 0, bizum_total: 0, cash_out: 0, cash_in: 0, expected: 600, counted: 600 + (difference ?? 0), difference, float_left: 100, after_count: null, without_bizum: null, unsent_sales: 0, counted_at: "2026-12-29T21:00:00+01:00", count_id: "0".repeat(8) + "-0000-4000-8000-000000000001", versions: 1 }) as Shop["cash"];
const shop = (id: number, more: Partial<Shop> = {}): Shop => ({ ...emptyDay(info(), DAY), shop_id: id, opening: "unset", till_on: true, ...more });
const closed = (id: number, cash = counted("ok", 0)) => shop(id, { finished_at: "2026-12-29T21:40:00+01:00", cash });

const options = (day: string = DAY) => ({
  now: new Date("2026-12-29T22:05:00+01:00"),
  day,
  nameOf: (id: number) => `Tienda ${id}`,
  on: (() => true) as ClosingLineOptions["on"],
  href: true,
});
const text = (shops: Shop[], more: Partial<ReturnType<typeof options>> = {}) => closingLines(shops, { ...options(), ...more })?.lines.map((l) => l.text);

describe("the shops' evenings in Resumen", () => {
  it("says nothing while no shop has closed", () => {
    expect(closingLines([shop(1), shop(2)], options())).toBeNull();
  });

  it("has a line for every shop once the first has closed, with the way to its evening", () => {
    expect(ClosingDaySchema.safeParse(closed(1)).success).toBe(true);
    const all = closingLines([closed(1), closed(2, counted("short", -7.4)), shop(3)], options())!;
    expect(all.lines).toEqual([
      { shopId: 1, text: "Tienda 1 cerró a las 21:40. El dinero cuadra.", warn: false, href: `/admin/cierre?dia=${DAY}&tienda=1` },
      { shopId: 2, text: "Tienda 2 cerró a las 21:40. En el dinero faltan 7,40\u00a0€.", warn: true, href: `/admin/cierre?dia=${DAY}&tienda=2` },
      { shopId: 3, text: "Tienda 3 no ha cerrado.", warn: false, href: `/admin/cierre?dia=${DAY}&tienda=3` },
    ]);
  });

  it("says what it cannot tell of the money, and what was left out", () => {
    expect(text([closed(1, counted("unknown", null, ["card"]))])).toEqual(["Tienda 1 cerró a las 21:40. El dinero está sin comprobar: falta la tarjeta."]);
    // An everyday state, and never amber; the next morning it is still said.
    const bizum = closed(1, counted("unknown", null, ["bizum"]));
    expect(closingLines([bizum], options())?.lines[0]).toMatchObject({ text: "Tienda 1 cerró a las 21:40. Falta el Bizum.", warn: false });
    expect(closingLines([bizum], { ...options(), before: true })?.lines).toHaveLength(1);
    // Where nobody counts the money there is nothing to say of it.
    expect(text([closed(1, { status: "none", cash_in: 0, cash_out: 0 })], { on: ((key: string) => key !== "cash_count") as ClosingLineOptions["on"] })).toEqual(["Tienda 1 cerró a las 21:40."]);
    // A till-off shop finished without its scale's total.
    expect(text([shop(3, { till_on: false, finished_at: "2026-12-29T21:40:00+01:00", cash: { status: "none", cash_in: 0, cash_out: 0 } })])).toEqual([
      "Tienda 3 cerró a las 21:40. Falta el total de la balanza. El dinero está sin contar.",
    ]);
  });

  it("leaves out a shop that did not open, and one without «Cerrar tienda»", () => {
    expect(text([closed(1), shop(2, { state: "closed" })])).toEqual(["Tienda 1 cerró a las 21:40. El dinero cuadra."]);
    expect(text([closed(1), shop(2)], { on: ((_: string, id: number) => id === 1) as ClosingLineOptions["on"] })).toEqual(["Tienda 1 cerró a las 21:40. El dinero cuadra."]);
  });

  it("in the morning shows the evening before, until noon, if something is missing there", () => {
    const morning = new Date("2026-12-30T09:00:00+01:00");
    expect(eveningBefore(morning)).toBe(DAY);
    expect(eveningBefore(new Date("2026-12-30T12:00:00+01:00"))).toBeNull();
    // Before six the evening still runs.
    expect(eveningBefore(new Date("2026-12-30T01:00:00+01:00"))).toBeNull();
    const before = { ...options(), now: morning, before: true };
    expect(closingLines([closed(1), closed(2)], before)).toBeNull();
    expect(closingLines([closed(1), shop(2)], before)?.lines.map((l) => l.text)).toEqual(["Tienda 1 cerró a las 21:40. El dinero cuadra.", "Tienda 2 no ha cerrado."]);
    // Nobody closed: that is missing too.
    expect(closingLines([shop(1)], before)?.title).toBe("Anoche, martes 29");
  });
});

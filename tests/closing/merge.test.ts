import { describe, expect, it } from "vitest";
import { closingDayAt, dayIn } from "@/lib/closing/closing-day";
import { mergedDay } from "@/lib/closing/merge";
import type { Entry } from "@/lib/offline/outbox";
import { uuid } from "../support/till-world";
import { at, counts, DAY, drawer, entry, finish, info, LIST, SATURDAY, total, waste, withDay } from "./world";

describe("the day being closed", () => {
  it("is yesterday until 06:00, also when the clocks change", () => {
    const day = (iso: string) => closingDayAt(new Date(iso));
    expect([day(at("00:40", "2026-12-29")), day(at("05:59", "2026-12-29")), day(at("06:00", "2026-12-29"))]).toEqual([DAY, DAY, "2026-12-29"]);
    // 25 October: 02:30 comes twice. 28 March 2027: it does not come at all.
    expect([day("2026-10-25T00:30:00Z"), day("2026-10-25T01:30:00Z"), day("2026-10-25T05:00:00Z")]).toEqual(["2026-10-24", "2026-10-24", "2026-10-25"]);
    expect([day("2027-03-28T03:59:00Z"), day("2027-03-28T04:00:00Z")]).toEqual(["2027-03-27", "2027-03-28"]);
  });

  it("is empty, with every step open, while the last data are of the day before", () => {
    const yesterday = withDay({ finished_at: at("21:12"), cash: { ...withDay({}).days[1].cash } });
    const day = dayIn(yesterday, "2026-12-29");
    expect(day).toMatchObject({ day: "2026-12-29", finished_at: null, booking: null, count_list: null, to_count: 8, counted: [], waste: [], cash: { status: "none" }, float: { amount: null, day: DAY } });
  });
});

describe("the merged day", () => {
  it("has what waits on the tablet: waste, total and the hour it closed", () => {
    const day = mergedDay(info(), DAY, [waste(1), total(2, 592.4), finish(3)]);
    expect(day.waste).toMatchObject([{ grams: 3000, voided_at: null }]);
    expect(day.booking).toMatchObject({ id: uuid(2), takings: 592.4, day_from: DAY, day_to: DAY });
    expect(day.finished_at).toBe(new Date(at("21:12")).toISOString());
  });

  it("counts nothing twice once the server has it", () => {
    const own = [waste(1), counts(2, LIST.slice(0, 5)), total(3, 592.4), entry(4, "cash_movement", { direction: "out", reason: "supplier", amount: 60 }), drawer(5, 306.85), finish(6)];
    const polled = info({ days: [info().days[0], mergedDay(info(), DAY, own)] });
    expect(mergedDay(polled, DAY, own.map((e) => ({ ...e, state: "delivered" as const })))).toEqual(polled.days[1]);
  });

  it("leaves out what the server asks about or refused, and what is about another day", () => {
    const own = [total(1, 600, { state: "question" }), drawer(2, 290.85, { state: "refused" }), waste(3, { day: SATURDAY }), finish(4, at("21:12"), { state: "refused" })];
    expect(mergedDay(info(), DAY, own)).toEqual(info().days[1]);
  });

  it("the last count of a product stands, and the first list", () => {
    const day = mergedDay(info(), DAY, [counts(1, LIST.slice(0, 2), { at: at("20:50") }), counts(2, LIST.slice(1, 3), { at: at("20:47") }, 0)]);
    expect(day.counted.map((c) => [c.product_id, c.grams])).toEqual([[LIST[2], 0], [LIST[0], 9000], [LIST[1], 9000]]);
    expect([day.count_list, day.to_count]).toEqual([LIST, 8]);
    const packaged = entry(3, "counts", { context: "anytime", items: [{ id: uuid(9), product_id: LIST[0], counted_at: at("12:00"), units: 4 }] });
    expect(mergedDay(info(), DAY, [packaged])).toEqual(info().days[1]);
  });

  it("a total put right later takes the place of the first, whichever of the two is on the server", () => {
    const [first, second] = [total(1, 592.4, { at: at("21:12") }), total(2, 595.6, { at: at("21:31") })];
    const both = mergedDay(info(), DAY, [first, second]);
    expect(both.booking).toMatchObject({ id: uuid(2), takings: 595.6, earlier: [{ takings: 592.4 }] });
    for (const known of [[first], [second], [first, second]]) {
      const polled = info({ days: [info().days[0], mergedDay(info(), DAY, known)] });
      expect(mergedDay(polled, DAY, [first, second]).booking).toMatchObject({ id: uuid(2), takings: 595.6 });
    }
  });

  it("a total over two days stands on both; less what the scale still held; unknown when that is gone", () => {
    expect(mergedDay(info(), SATURDAY, [total(1, 1204.8, { from: SATURDAY })]).booking).toMatchObject({ day_from: SATURDAY, day_to: DAY });
    const held = { day: SATURDAY, day_from: SATURDAY, scale_no: 1, unused: false, printed_total: 400, was_reset: false, takings: 400 };
    const deducts = entry(1, "scale_sales", { day_from: DAY, scales: [{ scale_no: 1, printed_total: 992.4, was_reset: true, deducts: true }] });
    expect(mergedDay(info({ scale_totals: [held] }), DAY, [deducts]).booking).toMatchObject({ takings: 592.4, scales: [{ deducts_day: SATURDAY }] });
    expect(mergedDay(info(), DAY, [deducts]).booking?.takings).toBeNull();
    expect(mergedDay(info(), DAY, [entry(2, "scale_sales", { day_from: DAY, scales: [{ scale_no: 1, unused: true }] })]).booking?.takings).toBe(0);
  });

  it("money taken out and put back leaves both lines and no sum", () => {
    const out = entry(1, "cash_movement", { direction: "out", reason: "supplier", amount: 60 });
    const day = mergedDay(info(), DAY, [out, entry(2, "cash_movement", { direction: "in", reason: "other", amount: 0.1 }), entry(3, "cash_movement", { cancels: uuid(1) })]);
    expect(day.movements.map((m) => [m.id, m.direction, m.amount, m.cancels])).toEqual([[uuid(1), "out", 60, null], [uuid(2), "in", 0.1, null], [uuid(3), "out", 60, uuid(1)]]);
    expect(day.cash).toMatchObject({ cash_in: 0.1, cash_out: 0 });
  });

  it("the latest hour of that evening is when it closed; a later day never moves it", () => {
    const closed = (...e: Entry[]) => mergedDay(info(), DAY, e).finished_at;
    const iso = (s: string) => new Date(s).toISOString();
    expect(closed(finish(1, at("21:40")), finish(2, at("21:55")))).toBe(iso(at("21:55")));
    expect(closed(finish(1, at("21:55")), finish(2, at("21:40")))).toBe(iso(at("21:55")));
    expect(closed(finish(1, at("21:55")), finish(2, at("00:20", "2026-12-29")))).toBe(iso(at("00:20", "2026-12-29")));
    expect(closed(finish(1, at("21:55")), finish(2, at("09:00", "2026-12-29")))).toBe(iso(at("21:55")));
    expect(closed(finish(1, at("09:00", "2026-12-29")))).toBe(iso(at("09:00", "2026-12-29")));
  });

  it("times are the shop's, not those of a tablet whose clock is an hour behind", () => {
    const day = mergedDay(info(), DAY, [counts(1, [LIST[0]], { at: at("19:47") }), finish(2, at("20:12"))], 3_600_000);
    expect([day.finished_at, day.counted[0].counted_at]).toEqual([at("21:12"), at("20:47")].map((t) => new Date(t).toISOString()));
  });

  /** Small, repeatable randomness. */
  const random = (seed: number) => () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);

  it("500 evenings: whatever is polled, on its way, asked, refused or late, the day is what was accepted, once", () => {
    for (let run = 0; run < 500; run++) {
      const next = random(run + 1);
      const pick = <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)];
      let minute = 0;
      const made = Array.from({ length: 1 + Math.floor(next() * 12) }, (_, i) => {
        const n = i + 1;
        minute += 1 + Math.floor(next() * 40);
        const when = new Date(Date.parse(at("20:00")) + minute * 60_000).toISOString();
        switch (Math.floor(next() * 6)) {
          case 0: return waste(n, { at: when }, 100 + n);
          case 1: return counts(n, LIST.filter(() => next() < 0.4).concat(LIST[0]), { at: when }, n * 10);
          case 2: return total(n, 500 + n, { at: when });
          case 3: return drawer(n, 200 + n, { at: when, bizum: next() < 0.3 ? null : 24 });
          case 4: return entry(n, "cash_movement", { direction: pick(["in", "out"] as const), reason: "other", amount: n } as never, { at: when });
          default: return finish(n, when);
        }
      });
      const judged = made.map((e) => ({ ...e, state: pick(["pending", "pending", "delivered", "held", "question", "refused"] as const) }));
      const accepted = judged.filter((e) => e.state !== "question" && e.state !== "refused");
      const expected = mergedDay(info(), DAY, accepted);
      // The poll has some of them, those a slow network brought late too; the tablet may not have forgotten them yet.
      const polled = accepted.filter(() => next() < 0.5);
      const own = judged.filter((e) => !polled.some((p) => p.id === e.id) || next() < 0.5).sort(() => next() - 0.5);
      const server = info({ days: [info().days[0], mergedDay(info(), DAY, polled)] });
      const seen = mergedDay(server, DAY, own);
      const plain = (d: typeof seen) => ({
        ...d,
        booking: d.booking && { id: d.booking.id, takings: d.booking.takings },
        counted: [...d.counted].sort((a, b) => a.product_id.localeCompare(b.product_id)),
        cash: { ...d.cash, versions: 0 },
        movements: [...d.movements].sort((a, b) => a.id.localeCompare(b.id)),
      });
      expect(plain(seen), `run ${run}`).toEqual(plain(expected));
    }
  });
});
